using LeoClassroom.Persistence.Model;
using LeoClassroom.Shared;
using Microsoft.EntityFrameworkCore;

namespace LeoClassroom.Persistence.Repositories;

public interface IAssignmentRepository
{
    public void Add(Assignment assignment);
    public ValueTask<Assignment?> GetByIdAsync(long id);
    public ValueTask<Assignment?> GetTrackedByIdAsync(long id);
    public ValueTask<Assignment?> GetTrackedWithTeachersAsync(long id);
    public ValueTask<Assignment?> GetWithTeachersAsync(long id);
    public ValueTask<Assignment?> GetWithAcceptancesAsync(long id);
    public ValueTask<IReadOnlyCollection<Assignment>> GetByCourseIdAsync(long courseId);
    public ValueTask<Assignment?> GetReconciliationDataAsync(long id);
    public ValueTask<IReadOnlyCollection<Assignment>> GetWithArchiveStarterAsync();
    public ValueTask<bool> ExistsWithSlugInCourseAsync(string slug, long courseId);
    public ValueTask<bool> DeleteByIdAsync(long id);
    public ValueTask<IReadOnlyCollection<long>> GetIdsWithHardDeadlineAsync();
    public ValueTask<IReadOnlyCollection<UpcomingDeadline>> GetUpcomingHardDeadlinesAsync(Instant now);
    public ValueTask<IReadOnlyCollection<StudentSubmission>?> GetStudentSubmissionsAsync(long id);
    public ValueTask<IReadOnlyCollection<long>> GetDueForAutoDeleteAsync(Instant now);
    public ValueTask<IReadOnlyCollection<long>> GetDueForPublishAsync(Instant now);
    public ValueTask<IReadOnlyCollection<Assignment>> GetTrackedWithStarterUrlContainingAsync(string fragment);
    public ValueTask<IReadOnlyCollection<AssignedAssignment>> GetAssignedToStudentAsync(long studentId, Instant now);
    public ValueTask<bool> IsStudentAssignedAsync(long assignmentId, long studentId, Instant now);
    public ValueTask<IReadOnlyCollection<CalendarAssignment>> GetCalendarForStudentAsync(long studentId, Instant now);
    public ValueTask<IReadOnlyCollection<CalendarAssignment>> GetCalendarForTeacherAsync(long userId, Instant now);
    public ValueTask<IReadOnlyCollection<long>> GetIdsOwnedByAsync(long userId);
    public ValueTask<IReadOnlyCollection<long>> GetIdsByCoursesAsync(IReadOnlyCollection<long> courseIds);
    public ValueTask<IReadOnlyCollection<AssignmentExternalResources>> GetExternalResourcesByIdsAsync(
        IReadOnlyCollection<long> ids);
    public ValueTask<int> DeleteByIdsAsync(IReadOnlyCollection<long> ids);
}

public sealed record AssignmentExternalResources(string? ArchivePath, string? StarterTemplateRepoUrl);

public sealed record UpcomingDeadline(long AssignmentId, Instant Deadline);
public sealed record CalendarAssignment(
    long Id,
    long CourseId,
    string CourseTitle,
    string Title,
    Instant Deadline,
    DeadlineKind DeadlineKind);

internal sealed class AssignmentRepository(DbSet<Assignment> assignments) : IAssignmentRepository
{
    public void Add(Assignment assignment) => assignments.Add(assignment);

    public async ValueTask<Assignment?> GetByIdAsync(long id) =>
        await assignments.AsNoTracking()
                         .Include(a => a.Course)
                         .FirstOrDefaultAsync(a => a.Id == id);

    public async ValueTask<Assignment?> GetTrackedByIdAsync(long id) =>
        await assignments.FirstOrDefaultAsync(a => a.Id == id);

    public async ValueTask<Assignment?> GetTrackedWithTeachersAsync(long id) =>
        await assignments.Include(a => a.Owner)
                         .Include(a => a.CoTeachers)
                         .FirstOrDefaultAsync(a => a.Id == id);

    public async ValueTask<Assignment?> GetWithTeachersAsync(long id) =>
        await assignments.AsNoTracking()
                         .Include(a => a.Owner)
                         .Include(a => a.CoTeachers)
                         .FirstOrDefaultAsync(a => a.Id == id);

    public async ValueTask<Assignment?> GetWithAcceptancesAsync(long id) =>
        await assignments.AsNoTracking()
                         .Include(a => a.Acceptances)
                         .FirstOrDefaultAsync(a => a.Id == id);

    public async ValueTask<IReadOnlyCollection<Assignment>> GetByCourseIdAsync(long courseId)
    {
        List<Assignment> rows = await assignments.AsNoTracking()
                                                  .Where(a => a.CourseId == courseId)
                                                  .OrderBy(a => a.Title)
                                                  .ToListAsync();

        return rows.AsReadOnly();
    }

    public async ValueTask<Assignment?> GetReconciliationDataAsync(long id) =>
        await assignments.AsNoTracking()
                         .AsSplitQuery()
                         .Include(a => a.Owner)
                         .Include(a => a.CoTeachers)
                         .Include(a => a.Course).ThenInclude(c => c.Owner)
                         .Include(a => a.Course).ThenInclude(c => c.CoTeachers)
                         .Include(a => a.Acceptances).ThenInclude(ac => ac.Student)
                         .FirstOrDefaultAsync(a => a.Id == id);

    public async ValueTask<IReadOnlyCollection<Assignment>> GetWithArchiveStarterAsync()
    {
        List<Assignment> found = await assignments.AsNoTracking()
                                                  .AsSplitQuery()
                                                  .Include(a => a.Owner)
                                                  .Include(a => a.CoTeachers)
                                                  .Include(a => a.Course).ThenInclude(c => c.Owner)
                                                  .Include(a => a.Course).ThenInclude(c => c.CoTeachers)
                                                  .Where(a => a.StarterTemplateRepoUrl != null)
                                                  .ToListAsync();

        return found.AsReadOnly();
    }

    public async ValueTask<bool> ExistsWithSlugInCourseAsync(string slug, long courseId) =>
        await assignments.AsNoTracking().AnyAsync(a => a.CourseId == courseId && a.Slug == slug);

    public async ValueTask<IReadOnlyCollection<long>> GetIdsOwnedByAsync(long userId)
    {
        List<long> ids = await assignments.AsNoTracking()
                                          .Where(a => a.OwnerId == userId)
                                          .Select(a => a.Id)
                                          .ToListAsync();

        return ids.AsReadOnly();
    }

    public async ValueTask<IReadOnlyCollection<long>> GetIdsByCoursesAsync(IReadOnlyCollection<long> courseIds)
    {
        List<long> ids = await assignments.AsNoTracking()
                                          .Where(a => courseIds.Contains(a.CourseId))
                                          .Select(a => a.Id)
                                          .ToListAsync();

        return ids.AsReadOnly();
    }

    public async ValueTask<IReadOnlyCollection<AssignmentExternalResources>> GetExternalResourcesByIdsAsync(
        IReadOnlyCollection<long> ids)
    {
        List<AssignmentExternalResources> resources = await assignments.AsNoTracking()
            .Where(a => ids.Contains(a.Id))
            // shared copies point at the same starter material: while a surviving assignment uses it, it stays
            .Select(a => new AssignmentExternalResources(
                assignments.Any(o => !ids.Contains(o.Id) && o.ArchivePath == a.ArchivePath)
                    ? null
                    : a.ArchivePath,
                assignments.Any(o => !ids.Contains(o.Id) && o.StarterTemplateRepoUrl == a.StarterTemplateRepoUrl)
                    ? null
                    : a.StarterTemplateRepoUrl))
            .ToListAsync();

        // two copies deleted together name the same resource, which can only be deleted once
        return resources.Distinct().ToArray();
    }

    public async ValueTask<int> DeleteByIdsAsync(IReadOnlyCollection<long> ids) =>
        ids.Count == 0 ? 0 : await assignments.Where(a => ids.Contains(a.Id)).ExecuteDeleteAsync();

    public async ValueTask<bool> DeleteByIdAsync(long id)
    {
        int affected = await assignments.Where(a => a.Id == id).ExecuteDeleteAsync();

        return affected == 1;
    }

    public async ValueTask<IReadOnlyCollection<long>> GetIdsWithHardDeadlineAsync()
    {
        List<long> ids = await assignments.AsNoTracking()
                                          .Where(a => a.DeadlineKind == DeadlineKind.Hard && a.Deadline != null)
                                          .Select(a => a.Id)
                                          .ToListAsync();

        return ids.AsReadOnly();
    }

    public async ValueTask<IReadOnlyCollection<UpcomingDeadline>> GetUpcomingHardDeadlinesAsync(Instant now)
    {
        List<UpcomingDeadline> rows = await assignments.AsNoTracking()
            .Where(a => a.DeadlineKind == DeadlineKind.Hard && a.Deadline != null && a.Deadline > now)
            .Select(a => new UpcomingDeadline(a.Id, a.Deadline!.Value))
            .ToListAsync();

        return rows.AsReadOnly();
    }

    public async ValueTask<IReadOnlyCollection<StudentSubmission>?> GetStudentSubmissionsAsync(long id)
    {
        if (!await assignments.AsNoTracking().AnyAsync(a => a.Id == id))
        {
            return null;
        }

        List<StudentSubmission> rows = await assignments.AsNoTracking()
            .Where(a => a.Id == id)
            .SelectMany(a => a.Acceptances)
            .OrderBy(ac => ac.Student.LastName).ThenBy(ac => ac.Student.FirstName)
            .Select(ac => new StudentSubmission(ac.Id, ac.StudentId, ac.Student.StudentId, ac.Student.FirstName,
                        ac.Student.LastName, ac.Status, ac.LastCommitAt, ac.LastPushAt, ac.RepoUrl,
                        ac.Assignment.DeadlineKind == DeadlineKind.Soft && ac.Assignment.Deadline != null
                        && ac.LastPushAt != null && ac.LastPushAt >= ac.Assignment.Deadline,
                        ac.FeedbackState, ac.FeedbackReadAt, ac.FeedbackPrNumber))
            .ToListAsync();

        return rows.AsReadOnly();
    }

    public async ValueTask<IReadOnlyCollection<long>> GetDueForAutoDeleteAsync(Instant now)
    {
        List<long> ids = await assignments.AsNoTracking()
                                          .Where(a => a.AutoDeleteEnabled && a.AutoDeleteOn != null
                                                      && a.AutoDeleteOn <= now)
                                          .Select(a => a.Id)
                                          .ToListAsync();

        return ids.AsReadOnly();
    }

    public async ValueTask<IReadOnlyCollection<Assignment>> GetTrackedWithStarterUrlContainingAsync(string fragment)
    {
        string lower = fragment.ToLowerInvariant();
        List<Assignment> found = await assignments
                                       .Where(a => (a.StarterRepoUrl != null && a.StarterRepoUrl.ToLower().Contains(lower))
                                                   || (a.StarterTemplateRepoUrl != null
                                                       && a.StarterTemplateRepoUrl.ToLower().Contains(lower)))
                                       .ToListAsync();

        return found.AsReadOnly();
    }

    public async ValueTask<IReadOnlyCollection<long>> GetDueForPublishAsync(Instant now)
    {
        List<long> ids = await assignments.AsNoTracking()
                                          .Where(a => !a.IsPublished && a.PublishAt != null && a.PublishAt <= now)
                                          .Select(a => a.Id)
                                          .ToListAsync();

        return ids.AsReadOnly();
    }

    public async ValueTask<IReadOnlyCollection<AssignedAssignment>> GetAssignedToStudentAsync(long studentId, Instant now)
    {
        List<AssignedAssignment> rows = await assignments.AsNoTracking()
            .Where(a => (a.IsPublished || (a.PublishAt != null && a.PublishAt <= now))
                        && a.Course.Members.Any(m => m.Id == studentId))
            .OrderBy(a => a.Course.Title).ThenBy(a => a.Title)
            .Select(a => new AssignedAssignment(a.Id, a.CourseId, a.Course.Title, a.Title, a.Description, a.Deadline,
                        a.DeadlineKind,
                        a.Acceptances.Any(ac => ac.StudentId == studentId),
                        a.Acceptances.Where(ac => ac.StudentId == studentId)
                                     .Select(ac => (SubmissionStatus?)ac.Status).FirstOrDefault(),
                        a.Acceptances.Where(ac => ac.StudentId == studentId)
                                     .Select(ac => ac.LastPushAt).FirstOrDefault(),
                        a.DeadlineKind == DeadlineKind.Soft && a.Deadline != null
                        && a.Acceptances.Any(ac => ac.StudentId == studentId && ac.LastPushAt >= a.Deadline),
                        a.Acceptances.Where(ac => ac.StudentId == studentId)
                                     .Select(ac => (FeedbackState?)ac.FeedbackState).FirstOrDefault()
                        ?? FeedbackState.None))
            .ToListAsync();

        return rows.AsReadOnly();
    }

    public async ValueTask<bool> IsStudentAssignedAsync(long assignmentId, long studentId, Instant now) =>
        await assignments.AsNoTracking()
                         .AnyAsync(a => a.Id == assignmentId
                                        && (a.IsPublished || (a.PublishAt != null && a.PublishAt <= now))
                                        && a.Course.Members.Any(m => m.Id == studentId));

    public async ValueTask<IReadOnlyCollection<CalendarAssignment>> GetCalendarForStudentAsync(
        long studentId, Instant now)
    {
        List<CalendarAssignment> rows = await assignments.AsNoTracking()
            .Where(a => a.Deadline != null
                        && (a.IsPublished || (a.PublishAt != null && a.PublishAt <= now))
                        && a.Course.Members.Any(member => member.Id == studentId))
            .OrderBy(a => a.Deadline)
            .Select(a => new CalendarAssignment(
                a.Id, a.CourseId, a.Course.Title, a.Title, a.Deadline!.Value, a.DeadlineKind))
            .ToListAsync();

        return rows.AsReadOnly();
    }

    public async ValueTask<IReadOnlyCollection<CalendarAssignment>> GetCalendarForTeacherAsync(
        long userId, Instant now)
    {
        List<CalendarAssignment> rows = await assignments.AsNoTracking()
            .Where(a => a.Deadline != null
                        && (a.IsPublished || (a.PublishAt != null && a.PublishAt <= now))
                        && (a.OwnerId == userId || a.CoTeachers.Any(teacher => teacher.Id == userId)))
            .OrderBy(a => a.Deadline)
            .Select(a => new CalendarAssignment(
                a.Id, a.CourseId, a.Course.Title, a.Title, a.Deadline!.Value, a.DeadlineKind))
            .ToListAsync();

        return rows.AsReadOnly();
    }
}
