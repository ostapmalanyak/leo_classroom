using LeoClassroom.Persistence.Model;
using Microsoft.EntityFrameworkCore;

namespace LeoClassroom.Persistence.Repositories;

public interface ILessonRepository
{
    public void Add(CourseLesson lesson);
    public void AddParticipation(LessonParticipation participation);
    public ValueTask<CourseLesson?> GetByIdAsync(long courseId, long lessonId);
    public ValueTask<IReadOnlyCollection<CourseLesson>> GetByCourseAsync(long courseId);
    public ValueTask<CourseLesson?> GetTrackedAsync(long courseId, long lessonId);
    public ValueTask<bool> IsCourseStudentAsync(long courseId, long studentId);
    public ValueTask<IReadOnlyCollection<LessonParticipantSummary>> GetParticipantsAsync(long courseId, long? lessonId);
}

public sealed record LessonParticipantSummary(
    long StudentId,
    string StudentNumber,
    string FirstName,
    string LastName,
    string? Class,
    int ThumbsUpCount,
    int ThumbsDownCount,
    string? Remark);

internal sealed class LessonRepository(
    DbSet<CourseLesson> lessons,
    DbSet<LessonParticipation> participations,
    DbSet<Course> courses) : ILessonRepository
{
    public void Add(CourseLesson lesson) => lessons.Add(lesson);

    public void AddParticipation(LessonParticipation participation) => participations.Add(participation);

    public async ValueTask<CourseLesson?> GetByIdAsync(long courseId, long lessonId) =>
        await lessons.AsNoTracking()
                     .Include(lesson => lesson.Participations)
                     .ThenInclude(participation => participation.Student)
                     .FirstOrDefaultAsync(lesson => lesson.CourseId == courseId && lesson.Id == lessonId);

    public async ValueTask<IReadOnlyCollection<CourseLesson>> GetByCourseAsync(long courseId)
    {
        List<CourseLesson> courseLessons = await lessons.AsNoTracking()
                                                        .Include(lesson => lesson.Participations)
                                                        .ThenInclude(participation => participation.Student)
                                                        .Where(lesson => lesson.CourseId == courseId)
                                                        .OrderByDescending(lesson => lesson.HeldAt)
                                                        .ThenByDescending(lesson => lesson.Id)
                                                        .ToListAsync();

        return courseLessons.AsReadOnly();
    }

    public async ValueTask<CourseLesson?> GetTrackedAsync(long courseId, long lessonId) =>
        await lessons.Include(lesson => lesson.Participations)
                     .ThenInclude(participation => participation.Student)
                     .FirstOrDefaultAsync(lesson => lesson.CourseId == courseId && lesson.Id == lessonId);

    public async ValueTask<bool> IsCourseStudentAsync(long courseId, long studentId) =>
        await courses.AsNoTracking()
                     .AnyAsync(course => course.Id == courseId
                                         && course.Members.Any(student => student.Id == studentId));

    public async ValueTask<IReadOnlyCollection<LessonParticipantSummary>> GetParticipantsAsync(
        long courseId, long? lessonId)
    {
        IQueryable<LessonParticipation> courseParticipations = participations.AsNoTracking()
                                                                              .Where(participation =>
                                                                                  participation.Lesson.CourseId
                                                                                  == courseId);
        if (lessonId is not null)
        {
            courseParticipations = courseParticipations.Where(participation =>
                participation.CourseLessonId == lessonId.Value);
        }

        List<LessonParticipantSummary> students = await courses.AsNoTracking()
                                                               .Where(course => course.Id == courseId)
                                                               .SelectMany(course => course.Members)
                                                               .OrderBy(student => student.LastName)
                                                               .ThenBy(student => student.FirstName)
                                                               .Select(student => new LessonParticipantSummary(
                                                                   student.Id,
                                                                   student.StudentId,
                                                                   student.FirstName,
                                                                   student.LastName,
                                                                   student.Class,
                                                                   courseParticipations.Where(participation =>
                                                                       participation.StudentId == student.Id)
                                                                       .Sum(participation =>
                                                                           (int?)participation.ThumbsUpCount) ?? 0,
                                                                   courseParticipations.Where(participation =>
                                                                       participation.StudentId == student.Id)
                                                                       .Sum(participation =>
                                                                           (int?)participation.ThumbsDownCount) ?? 0,
                                                                   lessonId == null
                                                                       ? null
                                                                       : courseParticipations
                                                                           .Where(participation =>
                                                                               participation.CourseLessonId
                                                                               == lessonId.Value
                                                                               && participation.StudentId
                                                                               == student.Id)
                                                                           .Select(participation => participation.Remark)
                                                                           .FirstOrDefault()))
                                                               .ToListAsync();

        return students.AsReadOnly();
    }
}
