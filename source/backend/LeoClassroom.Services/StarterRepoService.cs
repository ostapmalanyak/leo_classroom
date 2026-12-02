using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services.Audit;
using LeoClassroom.Services.Auth;
using LeoClassroom.Services.Forgejo;
using LeoClassroom.Services.Util;
using LeoClassroom.Shared;
using Microsoft.Extensions.Options;
using OneOf;
using OneOf.Types;

namespace LeoClassroom.Services;

/// <param name="CourseIconSeed">The seed of the course's icon; null for a course that predates seeds</param>
public sealed record StarterAssignment(long Id, string Title, long CourseId, string CourseTitle, string? CourseIconSeed);

/// <param name="LastUsedAt">When a student last accepted an assignment seeded from it; null while nobody has</param>
/// <param name="IsExtended">Whether a teacher's extension, not the last use, decides the deletion date</param>
/// <param name="Assignments">The caller's assignments that use it</param>
public sealed record StarterRetention(
    Instant? LastUsedAt,
    Instant DeleteOn,
    bool IsExtended,
    IReadOnlyList<StarterAssignment> Assignments);

/// <param name="IsOwnedByMe">Whether it lives in the caller's own Forgejo account rather than a course's</param>
/// <param name="ForkCount">Forgejo's fork count; copies made by provisioning are not forks</param>
/// <param name="Starter">Its deletion clock, for a repository an assignment of the caller seeds from</param>
public sealed record OwnedRepository(
    string Owner,
    string Name,
    string FullName,
    string HtmlUrl,
    bool IsPrivate,
    bool IsOwnedByMe,
    int ForkCount,
    StarterRetention? Starter);

public sealed record StarterRetentionExtended(Instant DeleteOn);

public interface IStarterRepoService
{
    /// <summary>
    ///     The caller's own Forgejo repositories, together with every starter repository of the assignments the
    ///     caller teaches, wherever it lives
    /// </summary>
    public ValueTask<OneOf<IReadOnlyList<OwnedRepository>, ForgejoError>> ListMineAsync();

    /// <summary>
    ///     Pushes the deletion date of a starter the caller teaches with out by a year; NotFound for anything that
    ///     is not such a starter, so the answer does not reveal other teachers' starters
    /// </summary>
    public ValueTask<OneOf<StarterRetentionExtended, NotFound>> ExtendAsync(string owner, string name);

    /// <summary>
    ///     Deletes a repository in the caller's own account, or a starter of an assignment the caller teaches, now
    ///     rather than when its clock runs out; NotFound for anything else, like <see cref="ExtendAsync" />
    /// </summary>
    /// <remarks>
    ///     A deleted starter leaves its assignments in place, exactly as the automatic deletion does: a student who
    ///     accepts one afterwards gets a provisioning failure.
    /// </remarks>
    public ValueTask<OneOf<Success, NotFound, ForgejoError>> DeleteAsync(string owner, string name);
}

internal sealed class StarterRepoService(
    IUnitOfWork uow,
    ICurrentUser currentUser,
    IForgejoClient forgejo,
    IAuditLog audit,
    IClock clock,
    IOptions<ForgejoSettings> settings) : IStarterRepoService
{
    public async ValueTask<OneOf<IReadOnlyList<OwnedRepository>, ForgejoError>> ListMineAsync()
    {
        IReadOnlyList<StarterGroup> starters = await GetTaughtStartersAsync();
        string[] owners = [.. starters.Select(s => s.Repo.Owner).Distinct()];
        Dictionary<LocalRepo, StarterRepoRetention> retentions =
            (await uow.StarterRepoRepository.GetByOwnersAsync(owners))
            .ToDictionary(r => new LocalRepo(r.Owner, r.Name));

        OneOf<IReadOnlyCollection<ForgejoRepo>, NotFound, ForgejoError> own =
            await forgejo.ListUserReposAsync(currentUser.StudentId);

        return await own.Match(
            repos => ComposeAsync(repos, starters, retentions),
            // a teacher who never used git has no Forgejo account yet, but may still teach with starters
            notFound => ComposeAsync([], starters, retentions),
            error => ValueTask.FromResult<OneOf<IReadOnlyList<OwnedRepository>, ForgejoError>>(error));
    }

    public async ValueTask<OneOf<StarterRetentionExtended, NotFound>> ExtendAsync(string owner, string name)
    {
        var repo = new LocalRepo(owner, name).Normalized();
        StarterGroup? group = (await GetTaughtStartersAsync()).FirstOrDefault(g => g.Repo == repo);
        if (group is null)
        {
            return new NotFound();
        }

        Instant now = clock.GetCurrentInstant();
        StarterRepoRetention? retention = await uow.StarterRepoRepository.GetTrackedAsync(repo.Owner, repo.Name);
        if (retention is null)
        {
            retention = new StarterRepoRetention { Owner = repo.Owner, Name = repo.Name, TrackedSince = now };
            uow.StarterRepoRepository.Add(retention);
        }

        Instant current =
            StarterRetentionPolicy.DeleteOn(retention.TrackedSince, group.LastUsedAt, retention.ExtendedUntil);
        Instant extended = StarterRetentionPolicy.Extend(current, now);
        retention.ExtendedUntil = extended;
        await uow.SaveChangesAsync();
        await audit.RecordAsync(AuditAction.StarterRepoRetentionExtended, "StarterRepo", repo.FullName,
                                new Dictionary<string, string>
                                {
                                    ["from"] = current.ToString(),
                                    ["to"] = extended.ToString()
                                });

        return new StarterRetentionExtended(extended);
    }

    public async ValueTask<OneOf<Success, NotFound, ForgejoError>> DeleteAsync(string owner, string name)
    {
        var repo = new LocalRepo(owner, name).Normalized();
        bool isMine = string.Equals(repo.Owner, currentUser.StudentId, StringComparison.OrdinalIgnoreCase);
        StarterGroup? starter = (await GetTaughtStartersAsync()).FirstOrDefault(g => g.Repo == repo);
        if (!isMine && starter is null)
        {
            return new NotFound();
        }

        OneOf<Success, ForgejoError> deleted = await forgejo.DeleteRepoAsync(repo.Owner, repo.Name);
        if (deleted.Failure is { } failed)
        {
            return failed;
        }

        var metadata = new Dictionary<string, string> { ["reason"] = "deleted by hand" };
        if (starter is not null)
        {
            metadata["assignments"] = string.Join(',', starter.Usages.Select(u => u.AssignmentId));
        }

        await audit.RecordAsync(AuditAction.RepositoryDeleted, "Repository", repo.FullName, metadata);

        return new Success();
    }

    private async ValueTask<IReadOnlyList<StarterGroup>> GetTaughtStartersAsync()
    {
        long? userId = await uow.UserRepository.GetIdByStudentIdAsync(currentUser.StudentId);
        if (userId is null)
        {
            return [];
        }

        IReadOnlyList<StarterGroup> groups =
            StarterGroups.Build(await uow.StarterRepoRepository.GetUsagesAsync(userId), settings.Value);

        return [.. groups.Where(g => g.IsTaughtByTeacher)];
    }

    private async ValueTask<OneOf<IReadOnlyList<OwnedRepository>, ForgejoError>> ComposeAsync(
        IReadOnlyCollection<ForgejoRepo> own, IReadOnlyList<StarterGroup> starters,
        Dictionary<LocalRepo, StarterRepoRetention> retentions)
    {
        var repos = new Dictionary<LocalRepo, ForgejoRepo>();
        foreach (ForgejoRepo repo in own)
        {
            repos[KeyOf(repo)] = repo;
        }

        // starters in course organisations, or in a co-teacher's account, are not among the caller's own
        foreach (StarterGroup starter in starters.Where(s => !repos.ContainsKey(s.Repo)))
        {
            ForgejoError? failure = null;
            OneOf<ForgejoRepo, NotFound, ForgejoError> fetched =
                await forgejo.GetRepoAsync(starter.Repo.Owner, starter.Repo.Name);
            fetched.Switch(
                repo => repos[starter.Repo] = repo,
                // already deleted, by the nightly job or by hand: there is nothing left to show or to keep
                notFound => { },
                error => failure = error);
            if (failure is { } failed)
            {
                return failed;
            }
        }

        Instant now = clock.GetCurrentInstant();
        Dictionary<LocalRepo, StarterGroup> starterByRepo = starters.ToDictionary(s => s.Repo);
        List<OwnedRepository> entries = [];
        foreach ((LocalRepo key, ForgejoRepo repo) in repos)
        {
            StarterRetention? retention = starterByRepo.TryGetValue(key, out StarterGroup? group)
                ? Retention(group, retentions.GetValueOrDefault(key), now)
                : null;
            string owner = repo.FullName.Split('/')[0];
            entries.Add(new OwnedRepository(owner, repo.Name, repo.FullName, repo.HtmlUrl, repo.Private,
                                            string.Equals(owner, currentUser.StudentId,
                                                          StringComparison.OrdinalIgnoreCase),
                                            repo.ForksCount, retention));
        }

        // the ones about to go first, then everything without a clock
        return entries.OrderBy(e => e.Starter is null)
                      .ThenBy(e => e.Starter?.DeleteOn)
                      .ThenBy(e => e.FullName, StringComparer.OrdinalIgnoreCase)
                      .ToList();
    }

    private static StarterRetention Retention(StarterGroup group, StarterRepoRetention? tracked, Instant now)
    {
        // the nightly job starts the clock; until it has, the starter counts as first seen today
        Instant trackedSince = tracked?.TrackedSince ?? now;
        Instant computed = StarterRetentionPolicy.DeleteOn(trackedSince, group.LastUsedAt, null);
        Instant deleteOn = StarterRetentionPolicy.DeleteOn(trackedSince, group.LastUsedAt, tracked?.ExtendedUntil);
        StarterAssignment[] assignments =
        [
            .. group.Usages.Where(u => u.TaughtByTeacher)
                    .OrderBy(u => u.CourseTitle)
                    .ThenBy(u => u.AssignmentTitle)
                    .Select(u => new StarterAssignment(u.AssignmentId, u.AssignmentTitle, u.CourseId,
                                                       u.CourseTitle, u.CourseIconSeed))
        ];

        return new StarterRetention(group.LastUsedAt, deleteOn, deleteOn > computed, assignments);
    }

    private static LocalRepo KeyOf(ForgejoRepo repo)
    {
        string[] parts = repo.FullName.Split('/', 2);

        return new LocalRepo(parts[0], parts.Length == 2 ? parts[1] : repo.Name).Normalized();
    }
}
