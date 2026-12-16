using LeoClassroom.Persistence.Repositories;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services.Auth;
using LeoClassroom.Shared;

namespace LeoClassroom.Services;

public sealed record CalendarEntry(
    long AssignmentId,
    long CourseId,
    string CourseTitle,
    string Title,
    Instant Deadline,
    DeadlineKind DeadlineKind);

public interface ICalendarService
{
    public ValueTask<IReadOnlyCollection<CalendarEntry>> GetAsync();
}

internal sealed class CalendarService(
    IUnitOfWork uow,
    ICurrentUser currentUser,
    IClock clock) : ICalendarService
{
    public async ValueTask<IReadOnlyCollection<CalendarEntry>> GetAsync()
    {
        long? userId = await uow.UserRepository.GetIdByStudentIdAsync(currentUser.StudentId);
        if (userId is null)
        {
            return Array.Empty<CalendarEntry>();
        }

        IReadOnlyCollection<CalendarAssignment> rows =
            currentUser.Roles.Contains(Role.Teacher) || currentUser.Roles.Contains(Role.Admin)
                ? await uow.AssignmentRepository.GetCalendarForTeacherAsync(userId.Value, clock.GetCurrentInstant())
                : await uow.AssignmentRepository.GetCalendarForStudentAsync(userId.Value, clock.GetCurrentInstant());

        return rows.Select(row => new CalendarEntry(
                       row.Id, row.CourseId, row.CourseTitle, row.Title, row.Deadline, row.DeadlineKind))
                   .ToArray();
    }
}
