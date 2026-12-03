using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Repositories;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services.Audit;
using LeoClassroom.Services.Forgejo;
using LeoClassroom.Services.Notifications;
using LeoClassroom.Services.Util;
using LeoClassroom.Shared;
using Microsoft.Extensions.Options;
using OneOf;
using OneOf.Types;

namespace LeoClassroom.Services;

public interface IStarterRepoRetentionService
{
    /// <summary>
    ///     Starts the clock of every new starter, warns the teachers of the ones about to expire and deletes the
    ///     expired ones; returns how many were deleted
    /// </summary>
    public ValueTask<int> RunAsync();
}

internal sealed class StarterRepoRetentionService(
    IUnitOfWork uow,
    IForgejoClient forgejo,
    INotificationService notifications,
    IAuditLog audit,
    IClock clock,
    IOptions<ForgejoSettings> settings,
    ILogger<StarterRepoRetentionService> logger) : IStarterRepoRetentionService
{
    public async ValueTask<int> RunAsync()
    {
        Instant now = clock.GetCurrentInstant();
        IReadOnlyList<StarterGroup> groups =
            StarterGroups.Build(await uow.StarterRepoRepository.GetUsagesAsync(null), settings.Value);
        Dictionary<LocalRepo, StarterRepoRetention> tracked = await SyncTrackedAsync(groups, now);

        int deleted = 0;
        foreach (StarterGroup group in groups)
        {
            try
            {
                StarterRepoRetention retention = tracked[group.Repo];
                Instant deleteOn =
                    StarterRetentionPolicy.DeleteOn(retention.TrackedSince, group.LastUsedAt, retention.ExtendedUntil);
                if (deleteOn <= now)
                {
                    if (await DeleteAsync(group, retention, now))
                    {
                        deleted++;
                    }
                }
                else if (deleteOn - now <= StarterRetentionPolicy.WarningWindow)
                {
                    await WarnAsync(group, deleteOn);
                }
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Retention of starter repository {Repo} failed", group.Repo.FullName);
            }
        }

        return deleted;
    }

    /// <summary>
    ///     Gives every starter a row and drops the rows of repositories no assignment seeds from any more: those
    ///     are ordinary repositories again, and only starters are deleted automatically
    /// </summary>
    private async ValueTask<Dictionary<LocalRepo, StarterRepoRetention>> SyncTrackedAsync(
        IReadOnlyList<StarterGroup> groups, Instant now)
    {
        Dictionary<LocalRepo, StarterRepoRetention> tracked =
            (await uow.StarterRepoRepository.GetAllTrackedAsync()).ToDictionary(r => new LocalRepo(r.Owner, r.Name));
        HashSet<LocalRepo> current = [.. groups.Select(g => g.Repo)];

        foreach ((LocalRepo repo, StarterRepoRetention retention) in
                 tracked.Where(t => !current.Contains(t.Key)).ToList())
        {
            uow.StarterRepoRepository.Remove(retention);
            tracked.Remove(repo);
        }

        foreach (LocalRepo repo in current.Where(r => !tracked.ContainsKey(r)))
        {
            var retention = new StarterRepoRetention { Owner = repo.Owner, Name = repo.Name, TrackedSince = now };
            uow.StarterRepoRepository.Add(retention);
            tracked[repo] = retention;
        }

        await uow.SaveChangesAsync();

        return tracked;
    }

    private async ValueTask<bool> DeleteAsync(StarterGroup group, StarterRepoRetention retention, Instant now)
    {
        OneOf<ForgejoRepo, NotFound, ForgejoError> found =
            await forgejo.GetRepoAsync(group.Repo.Owner, group.Repo.Name);

        return await found.Match<ValueTask<bool>>(
            repo => DeleteExistingAsync(group, retention, now),
            notFound => AlreadyGoneAsync(retention, now),
            error =>
            {
                logger.LogWarning("Looking up expired starter repository {Repo} failed: {Reason}",
                                  group.Repo.FullName, error.Reason);

                return ValueTask.FromResult(false);
            });
    }

    private async ValueTask<bool> DeleteExistingAsync(StarterGroup group, StarterRepoRetention retention, Instant now)
    {
        OneOf<Success, ForgejoError> deleted = await forgejo.DeleteRepoAsync(group.Repo.Owner, group.Repo.Name);
        if (deleted.Failure is { } failed)
        {
            logger.LogWarning("Deleting expired starter repository {Repo} failed: {Reason}",
                              group.Repo.FullName, failed.Reason);

            return false;
        }

        await RestartClockAsync(retention, now);
        await audit.RecordAsync(AuditAction.StarterRepoAutoDeleted, "StarterRepo", group.Repo.FullName,
                                new Dictionary<string, string>
                                {
                                    ["assignments"] = string.Join(',', group.Usages.Select(u => u.AssignmentId)),
                                    ["lastUsedAt"] = group.LastUsedAt?.ToString() ?? "never"
                                });
        logger.LogInformation("Deleted starter repository {Repo}, unused since {LastUsedAt}",
                              group.Repo.FullName, group.LastUsedAt);

        return true;
    }

    /// <summary>
    ///     Nothing to delete or audit; should the repository come back under the same name, it starts afresh
    /// </summary>
    private async ValueTask<bool> AlreadyGoneAsync(StarterRepoRetention retention, Instant now)
    {
        await RestartClockAsync(retention, now);

        return false;
    }

    private async ValueTask RestartClockAsync(StarterRepoRetention retention, Instant now)
    {
        retention.TrackedSince = now;
        retention.ExtendedUntil = null;
        await uow.SaveChangesAsync();
    }

    private async ValueTask WarnAsync(StarterGroup group, Instant deleteOn)
    {
        long[] assignmentIds = [.. group.Usages.Select(u => u.AssignmentId)];
        IReadOnlyCollection<StarterRecipient> recipients =
            await uow.StarterRepoRepository.GetTeacherRecipientsAsync(assignmentIds);
        if (recipients.Count == 0)
        {
            return;
        }

        await notifications.EnqueueStarterDeletionWarningAsync(group.Repo.FullName, deleteOn, assignmentIds[0],
                                                               recipients);
    }
}
