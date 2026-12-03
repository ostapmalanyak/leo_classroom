namespace LeoClassroom.Persistence.Model;

public class CourseLesson
{
    public long Id { get; set; }
    public long CourseId { get; set; }
    public Course Course { get; set; } = null!;
    public required string Title { get; set; }
    public Instant HeldAt { get; set; }
    public string? Notes { get; set; }
    public Instant CreatedAt { get; set; }
    public ICollection<LessonParticipation> Participations { get; set; } = [];
}
