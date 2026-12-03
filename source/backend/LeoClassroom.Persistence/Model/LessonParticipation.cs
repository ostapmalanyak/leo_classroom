namespace LeoClassroom.Persistence.Model;

public class LessonParticipation
{
    public long CourseLessonId { get; set; }
    public CourseLesson Lesson { get; set; } = null!;
    public long StudentId { get; set; }
    public User Student { get; set; } = null!;
    public int ThumbsUpCount { get; set; }
    public int ThumbsDownCount { get; set; }
    public string? Remark { get; set; }
}
