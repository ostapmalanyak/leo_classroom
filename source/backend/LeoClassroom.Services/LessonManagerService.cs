using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Repositories;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services.Auth;
using LeoClassroom.Shared;
using OneOf;
using OneOf.Types;

namespace LeoClassroom.Services;

public interface ILessonManagerService
{
    public ValueTask<OneOf<LessonManagerLesson, NotFound, Forbidden>> GetLessonAsync(long courseId, long lessonId);

    public ValueTask<OneOf<IReadOnlyCollection<LessonManagerLesson>, NotFound, Forbidden>>
        GetLessonsAsync(long courseId);

    public ValueTask<OneOf<IReadOnlyCollection<LessonManagerParticipant>, NotFound, Forbidden>>
        GetParticipantTotalsAsync(long courseId);

    public ValueTask<OneOf<IReadOnlyCollection<LessonManagerParticipant>, NotFound, Forbidden>>
        GetLessonParticipantsAsync(long courseId, long lessonId);

    public ValueTask<OneOf<LessonManagerLesson, NotFound, Forbidden>> AddLessonAsync(
        long courseId, string title, Instant heldAt, string? notes);

    public ValueTask<OneOf<LessonManagerLesson, NotFound, Forbidden>> UpdateLessonAsync(
        long courseId, long lessonId, string title, Instant heldAt, string? notes);

    public ValueTask<OneOf<LessonManagerParticipant, NotFound, Forbidden>> SetParticipationAsync(
        long courseId, long lessonId, long studentId, int thumbsUpCount, int thumbsDownCount, string? remark);
}

public sealed record LessonManagerLesson(
    long Id,
    long CourseId,
    string Title,
    Instant HeldAt,
    string? Notes,
    IReadOnlyCollection<LessonManagerParticipant> Participants);

public sealed record LessonManagerParticipant(
    long StudentId,
    string StudentNumber,
    string FirstName,
    string LastName,
    string? Class,
    int ThumbsUpCount,
    int ThumbsDownCount,
    string? Remark);

internal sealed class LessonManagerService(
    IUnitOfWork uow,
    ICurrentUser currentUser,
    IClock clock,
    ILogger<LessonManagerService> logger) : ILessonManagerService
{
    public async ValueTask<OneOf<LessonManagerLesson, NotFound, Forbidden>> GetLessonAsync(
        long courseId, long lessonId)
    {
        var course = await uow.CourseRepository.GetWithTeachersAsync(courseId);
        if (course is null)
        {
            return new NotFound();
        }

        if (!CanManage(course))
        {
            return new Forbidden();
        }

        var lesson = await uow.LessonRepository.GetByIdAsync(courseId, lessonId);
        if (lesson is null)
        {
            return new NotFound();
        }

        return ToLesson(lesson);
    }

    public async ValueTask<OneOf<IReadOnlyCollection<LessonManagerLesson>, NotFound, Forbidden>>
        GetLessonsAsync(long courseId)
    {
        var course = await uow.CourseRepository.GetWithTeachersAsync(courseId);
        if (course is null)
        {
            return new NotFound();
        }

        if (!CanManage(course))
        {
            return new Forbidden();
        }

        IReadOnlyCollection<LessonManagerLesson> lessons = (await uow.LessonRepository.GetByCourseAsync(courseId))
            .Select(ToLesson)
            .ToArray();

        return OneOf<IReadOnlyCollection<LessonManagerLesson>, NotFound, Forbidden>.FromT0(lessons);
    }

    public async ValueTask<OneOf<IReadOnlyCollection<LessonManagerParticipant>, NotFound, Forbidden>>
        GetParticipantTotalsAsync(long courseId)
    {
        var course = await uow.CourseRepository.GetWithTeachersAsync(courseId);
        if (course is null)
        {
            return new NotFound();
        }

        if (!CanManage(course))
        {
            return new Forbidden();
        }

        return OneOf<IReadOnlyCollection<LessonManagerParticipant>, NotFound, Forbidden>.FromT0(
            ToParticipants(await uow.LessonRepository.GetParticipantsAsync(courseId, null)));
    }

    public async ValueTask<OneOf<IReadOnlyCollection<LessonManagerParticipant>, NotFound, Forbidden>>
        GetLessonParticipantsAsync(long courseId, long lessonId)
    {
        var course = await uow.CourseRepository.GetWithTeachersAsync(courseId);
        if (course is null)
        {
            return new NotFound();
        }

        if (!CanManage(course))
        {
            return new Forbidden();
        }

        if (await uow.LessonRepository.GetByIdAsync(courseId, lessonId) is null)
        {
            return new NotFound();
        }

        return OneOf<IReadOnlyCollection<LessonManagerParticipant>, NotFound, Forbidden>.FromT0(
            ToParticipants(await uow.LessonRepository.GetParticipantsAsync(courseId, lessonId)));
    }

    public async ValueTask<OneOf<LessonManagerLesson, NotFound, Forbidden>> AddLessonAsync(
        long courseId, string title, Instant heldAt, string? notes)
    {
        var course = await uow.CourseRepository.GetWithTeachersAsync(courseId);
        if (course is null)
        {
            return new NotFound();
        }

        if (!CanManage(course))
        {
            return new Forbidden();
        }

        var lesson = new CourseLesson
        {
            CourseId = courseId,
            Title = title,
            HeldAt = heldAt,
            Notes = notes,
            CreatedAt = clock.GetCurrentInstant()
        };

        uow.LessonRepository.Add(lesson);
        await uow.SaveChangesAsync();
        logger.LogInformation("Lesson {LessonId} created for course {CourseId}", lesson.Id, courseId);

        return ToLesson(lesson);
    }

    public async ValueTask<OneOf<LessonManagerLesson, NotFound, Forbidden>> UpdateLessonAsync(
        long courseId, long lessonId, string title, Instant heldAt, string? notes)
    {
        var course = await uow.CourseRepository.GetWithTeachersAsync(courseId);
        if (course is null)
        {
            return new NotFound();
        }

        if (!CanManage(course))
        {
            return new Forbidden();
        }

        var lesson = await uow.LessonRepository.GetTrackedAsync(courseId, lessonId);
        if (lesson is null)
        {
            return new NotFound();
        }

        lesson.Title = title;
        lesson.HeldAt = heldAt;
        lesson.Notes = notes;
        await uow.SaveChangesAsync();
        logger.LogInformation("Lesson {LessonId} in course {CourseId} updated", lessonId, courseId);

        return ToLesson(lesson);
    }

    public async ValueTask<OneOf<LessonManagerParticipant, NotFound, Forbidden>> SetParticipationAsync(
        long courseId, long lessonId, long studentId, int thumbsUpCount, int thumbsDownCount, string? remark)
    {
        var course = await uow.CourseRepository.GetWithTeachersAsync(courseId);
        if (course is null)
        {
            return new NotFound();
        }

        if (!CanManage(course))
        {
            return new Forbidden();
        }

        if (!await uow.LessonRepository.IsCourseStudentAsync(courseId, studentId))
        {
            return new NotFound();
        }

        var lesson = await uow.LessonRepository.GetTrackedAsync(courseId, lessonId);
        if (lesson is null)
        {
            return new NotFound();
        }

        var participation = lesson.Participations.SingleOrDefault(item => item.StudentId == studentId);
        if (participation is null)
        {
            participation = new LessonParticipation
            {
                CourseLessonId = lessonId,
                StudentId = studentId
            };
            uow.LessonRepository.AddParticipation(participation);
        }

        participation.ThumbsUpCount = thumbsUpCount;
        participation.ThumbsDownCount = thumbsDownCount;
        participation.Remark = remark;
        await uow.SaveChangesAsync();
        logger.LogInformation("Participation updated for student {StudentId} in lesson {LessonId}",
                              studentId, lessonId);

        LessonParticipantSummary? summary =
            (await uow.LessonRepository.GetParticipantsAsync(courseId, lessonId))
            .SingleOrDefault(item => item.StudentId == studentId);

        if (summary is null)
        {
            return new NotFound();
        }

        return ToParticipant(summary);
    }

    private bool CanManage(Course course) =>
        currentUser.Roles.Contains(Role.Admin)
        || string.Equals(course.Owner.StudentId, currentUser.StudentId, StringComparison.Ordinal)
        || course.CoTeachers.Any(teacher =>
            string.Equals(teacher.StudentId, currentUser.StudentId, StringComparison.Ordinal));

    private static LessonManagerLesson ToLesson(CourseLesson lesson) =>
        new(lesson.Id, lesson.CourseId, lesson.Title, lesson.HeldAt, lesson.Notes,
            lesson.Participations.Select(participation => new LessonManagerParticipant(
                participation.StudentId,
                participation.Student.StudentId,
                participation.Student.FirstName,
                participation.Student.LastName,
                participation.Student.Class,
                participation.ThumbsUpCount,
                participation.ThumbsDownCount,
                participation.Remark)).ToArray());

    private static IReadOnlyCollection<LessonManagerParticipant> ToParticipants(
        IReadOnlyCollection<LessonParticipantSummary> students) =>
        students.Select(ToParticipant).ToArray();

    private static LessonManagerParticipant ToParticipant(LessonParticipantSummary student) =>
        new(student.StudentId, student.StudentNumber, student.FirstName, student.LastName, student.Class,
            student.ThumbsUpCount, student.ThumbsDownCount, student.Remark);
}
