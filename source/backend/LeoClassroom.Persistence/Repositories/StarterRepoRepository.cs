using LeoClassroom.Persistence.Model;
using LeoClassroom.Shared;
using Microsoft.EntityFrameworkCore;

namespace LeoClassroom.Persistence.Repositories;

public interface IStarterRepoRepository
{
    /// <summary>
    ///     Every assignment that copies or forks a repository for its students
    /// </summary>
    /// <remarks>
    ///     All of them, not only the given teacher's: a starter shared by copies in several courses was last used
    ///     when any of them was last accepted. <see cref="StarterUsage.TaughtByTeacher" /> says which ones the
    ///     teacher may see - as the assignment's owner or co-teacher, or as the owner or a co-teacher of its course.
    /// </remarks>
    public ValueTask<IReadOnlyCollection<StarterUsage>> GetUsagesAsync(long? teacherUserId);

    /// <summary>
    ///     The active teachers with a mail address of the given assignments and of their courses
    /// </summary>
    public ValueTask<IReadOnlyCollection<StarterRecipient>> GetTeacherRecipientsAsync(
        IReadOnlyCollection<long> assignmentIds);

    public ValueTask<IReadOnlyCollection<StarterRepoRetention>> GetAllTrackedAsync();
    public ValueTask<IReadOnlyCollection<StarterRepoRetention>> GetByOwnersAsync(IReadOnlyCollection<string> owners);
    public ValueTask<StarterRepoRetention?> GetTrackedAsync(string owner, string name);
    public ValueTask<IReadOnlyCollection<StarterRepoRetention>> GetTrackedByOwnerAsync(string owner);
    public void Add(StarterRepoRetention retention);
    public void Remove(StarterRepoRetention retention);
}

/// <param name="StarterUrl">The repository provisioning seeds from; never null for the assignments returned</param>
public sealed record StarterUsage(
    long AssignmentId,
    string AssignmentTitle,
    long CourseId,
    string CourseTitle,
    string? CourseIconSeed,
    string? StarterUrl,
    Instant? LastAcceptedAt,
    bool TaughtByTeacher);

public sealed record StarterRecipient(long UserId, string Email);

internal sealed class StarterRepoRepository(
    DbSet<StarterRepoRetention> retentions,
    DbSet<Assignment> assignments,
    DbSet<User> users) : IStarterRepoRepository
{
    public async ValueTask<IReadOnlyCollection<StarterUsage>> GetUsagesAsync(long? teacherUserId)
    {
        // mirrors RepoProvisioningService: a fork or copy seeds from the linked repository, an archive from the
        // template repository generated out of its ZIP, and a description-only assignment from nothing
        IQueryable<Assignment> query = assignments
            .AsNoTracking()
            .Where(a => ((a.StarterSourceKind == StarterSourceKind.ForkOwnRepo
                          || a.StarterSourceKind == StarterSourceKind.CopyRepo)
                         && a.StarterRepoUrl != null)
                        || (a.StarterSourceKind == StarterSourceKind.Archive && a.StarterTemplateRepoUrl != null));

        // -1 matches no user, so a call without a teacher marks every row as not taught
        long userId = teacherUserId ?? -1;
        List<StarterUsage> rows = await query
            .Select(a => new StarterUsage(
                a.Id,
                a.Title,
                a.CourseId,
                a.Course.Title,
                a.Course.IconSeed,
                a.StarterSourceKind == StarterSourceKind.Archive ? a.StarterTemplateRepoUrl : a.StarterRepoUrl,
                a.Acceptances.Max(ac => (Instant?) ac.AcceptedAt),
                a.OwnerId == userId
                || a.CoTeachers.Any(t => t.Id == userId)
                || a.Course.OwnerId == userId
                || a.Course.CoTeachers.Any(t => t.Id == userId)))
            .ToListAsync();

        return rows.AsReadOnly();
    }

    public async ValueTask<IReadOnlyCollection<StarterRecipient>> GetTeacherRecipientsAsync(
        IReadOnlyCollection<long> assignmentIds)
    {
        if (assignmentIds.Count == 0)
        {
            return [];
        }

        IQueryable<Assignment> selected = assignments.AsNoTracking().Where(a => assignmentIds.Contains(a.Id));
        IQueryable<long> teacherIds = selected.Select(a => a.OwnerId)
                                              .Union(selected.SelectMany(a => a.CoTeachers.Select(t => t.Id)))
                                              .Union(selected.Select(a => a.Course.OwnerId))
                                              .Union(selected.SelectMany(a => a.Course.CoTeachers.Select(t => t.Id)));

        List<StarterRecipient> recipients = await users
            .AsNoTracking()
            .Where(u => teacherIds.Contains(u.Id) && u.State == UserState.Active && u.Email != null)
            .Select(u => new StarterRecipient(u.Id, u.Email ?? string.Empty))
            .ToListAsync();

        return recipients.AsReadOnly();
    }

    public async ValueTask<IReadOnlyCollection<StarterRepoRetention>> GetAllTrackedAsync()
    {
        List<StarterRepoRetention> rows = await retentions.ToListAsync();

        return rows.AsReadOnly();
    }

    public async ValueTask<IReadOnlyCollection<StarterRepoRetention>> GetTrackedByOwnerAsync(string owner)
    {
        List<StarterRepoRetention> rows = await retentions.Where(r => r.Owner == owner).ToListAsync();

        return rows.AsReadOnly();
    }

    public async ValueTask<IReadOnlyCollection<StarterRepoRetention>> GetByOwnersAsync(
        IReadOnlyCollection<string> owners)
    {
        if (owners.Count == 0)
        {
            return [];
        }

        List<StarterRepoRetention> rows = await retentions.AsNoTracking()
                                                          .Where(r => owners.Contains(r.Owner))
                                                          .ToListAsync();

        return rows.AsReadOnly();
    }

    public async ValueTask<StarterRepoRetention?> GetTrackedAsync(string owner, string name) =>
        await retentions.FirstOrDefaultAsync(r => r.Owner == owner && r.Name == name);

    public void Add(StarterRepoRetention retention) => retentions.Add(retention);

    public void Remove(StarterRepoRetention retention) => retentions.Remove(retention);
}
