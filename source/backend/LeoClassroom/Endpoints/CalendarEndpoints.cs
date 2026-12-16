using LeoClassroom.Services;
using LeoClassroom.Shared;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;

namespace LeoClassroom.Endpoints;

public static class CalendarEndpoints
{
    extension(IEndpointRouteBuilder app)
    {
        public void MapCalendarEndpoints()
        {
            var calendar = app.MapGroup("/api/calendar")
                              .WithTags("Calendar")
                              .RequireAuthorization();

            calendar.MapGet("/", GetCalendarAsync);
        }
    }

    private static async ValueTask<Ok<IReadOnlyCollection<CalendarEntryDto>>> GetCalendarAsync(
        [FromServices] ICalendarService service)
    {
        IReadOnlyCollection<CalendarEntry> entries = await service.GetAsync();

        return TypedResults.Ok<IReadOnlyCollection<CalendarEntryDto>>(
            entries.Select(CalendarEntryDto.FromEntry).ToArray());
    }
}

public sealed record CalendarEntryDto(
    long AssignmentId,
    long CourseId,
    string CourseTitle,
    string Title,
    Instant Deadline,
    DeadlineKind DeadlineKind)
{
    public static CalendarEntryDto FromEntry(CalendarEntry entry) => new(
        entry.AssignmentId, entry.CourseId, entry.CourseTitle, entry.Title, entry.Deadline, entry.DeadlineKind);
}
