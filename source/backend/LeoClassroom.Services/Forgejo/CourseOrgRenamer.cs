using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Repositories;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services.Util;
using Microsoft.Extensions.Options;
using OneOf;
using OneOf.Types;

namespace LeoClassroom.Services.Forgejo;

/// <summary>
///     Keeps a course's Forgejo organisation named after the course: renaming the course renames the organisation
/// </summary>
public interface ICourseOrgRenamer
{
    public ValueTask SyncAsync(long courseId);

    /// <summary>Renames every organisation whose name no longer matches its course</summary>
    public ValueTask SyncAllAsync();
}

/// <remarks>
///     Forgejo is renamed first and the stored names follow, so a failed rename changes nothing and is tried again by
///     <see cref="Scheduling.CourseOrgNameJob" />. Forgejo keeps a redirect from the old name, which is what keeps
///     students' existing clones and links working.
/// </remarks>
internal sealed class CourseOrgRenamer(
    IUnitOfWork uow,
    IForgejoClient forgejo,
    IOptions<ForgejoSettings> settings,
    ILogger<CourseOrgRenamer> logger) : ICourseOrgRenamer
{
    public async ValueTask SyncAsync(long courseId)
    {
        Course? course = await uow.CourseRepository.GetTrackedByIdAsync(courseId);
        if (course?.ForgejoOrg is not { } current || IsNamedAfter(current, course.Title, course.Id))
        {
            return;
        }

        string wanted = ForgejoNaming.OrgName(course.Title, course.Id);
        if (await RenameAsync(current, wanted) is { } failed)
        {
            logger.LogWarning("Renaming organisation {From} to {To} failed: {Reason}", current, wanted, failed.Reason);

            return;
        }

        await PointReferencesAtAsync(course, current, wanted);
        await uow.SaveChangesAsync();
        logger.LogInformation("Renamed organisation {From} to {To} for course {CourseId}", current, wanted, course.Id);
    }

    public async ValueTask SyncAllAsync()
    {
        foreach (CourseOrg course in await uow.CourseRepository.GetCourseOrgsAsync())
        {
            if (!IsNamedAfter(course.ForgejoOrg, course.Title, course.Id))
            {
                await SyncAsync(course.Id);
            }
        }
    }

    private static bool IsNamedAfter(string org, string title, long courseId) =>
        string.Equals(org, ForgejoNaming.OrgName(title, courseId), StringComparison.OrdinalIgnoreCase);

    /// <summary>
    ///     A rename whose stored names were never saved leaves Forgejo already on the new name; the old name then
    ///     redirects there, which is how such a rename is recognised and completed here
    /// </summary>
    /// <returns>Null once Forgejo has the new name</returns>
    private async ValueTask<ForgejoError?> RenameAsync(string current, string wanted)
    {
        OneOf<Success, ForgejoError> renamed = await forgejo.RenameOrgAsync(current, wanted);
        if (renamed.Failure is not { } failed)
        {
            return null;
        }

        OneOf<ForgejoOrg, NotFound, ForgejoError> existing = await forgejo.GetOrgAsync(current);

        return existing.Match<ForgejoError?>(
            org => string.Equals(org.Username, wanted, StringComparison.OrdinalIgnoreCase) ? null : failed,
            notFound => failed,
            error => failed);
    }
    private async ValueTask PointReferencesAtAsync(Course course, string from, string to)
    {
        course.ForgejoOrg = to;

        foreach (Acceptance acceptance in await uow.AcceptanceRepository.GetTrackedByRepoOwnerAsync(from))
        {
            acceptance.RepoOwner = to;
            acceptance.RepoUrl = Moved(acceptance.RepoUrl, from, to);
        }

        // copies shared into other courses keep pointing at the starter in this organisation
        foreach (Assignment assignment in
                 await uow.AssignmentRepository.GetTrackedWithStarterUrlContainingAsync($"/{from}/"))
        {
            assignment.StarterRepoUrl = Moved(assignment.StarterRepoUrl, from, to);
            assignment.StarterTemplateRepoUrl = Moved(assignment.StarterTemplateRepoUrl, from, to);
        }

        foreach (StarterRepoRetention retention in
                 await uow.StarterRepoRepository.GetTrackedByOwnerAsync(from.ToLowerInvariant()))
        {
            retention.Owner = to.ToLowerInvariant();
        }
    }

    /// <summary>The same URL under the new owner, for a repository of this Forgejo that the old owner holds</summary>
    private string? Moved(string? url, string from, string to)
    {
        if (url is null || ForgejoRepoUrl.TryParseLocal(url, settings.Value) is not { } repo
            || !string.Equals(repo.Owner, from, StringComparison.OrdinalIgnoreCase))
        {
            return url;
        }

        int at = url.LastIndexOf($"/{repo.Owner}/", StringComparison.OrdinalIgnoreCase);

        return at < 0 ? url : string.Concat(url.AsSpan(0, at + 1), to, url.AsSpan(at + 1 + repo.Owner.Length));
    }
}
