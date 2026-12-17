using LeoClassroom.Services.Audit;
using LeoClassroom.Services.Auth;
using LeoClassroom.Services.Forgejo;
using LeoClassroom.Services.Moodle;
using LeoClassroom.Services.Notifications;
using LeoClassroom.Services.Scheduling;
using LeoClassroom.Services.Util;
using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Shared;
using OneOf;
using OneOf.Types;
using ShareResult = OneOf.OneOf<
    OneOf.Types.Success<System.Collections.Generic.IReadOnlyCollection<LeoClassroom.Persistence.Model.Assignment>>,
    OneOf.Types.NotFound,
    LeoClassroom.Shared.Forbidden,
    LeoClassroom.Services.Forgejo.ForgejoError,
    LeoClassroom.Services.DeadlinePassed>;

namespace LeoClassroom.Services;

public sealed record AssignmentSettings(
    string Title,
    string? Description,
    string? HintsInstructions,
    Instant? Deadline,
    DeadlineKind DeadlineKind,
    bool HardDeadlineRevokesRead,
    StarterSourceKind StarterSourceKind,
    string? StarterRepoUrl,
    string? ReadmeMarkdown,
    bool AutoDeleteEnabled,
    Instant? AutoDeleteOn,
    DownloadSnapshotMode DownloadSnapshotMode,
    bool IsPublished = true,
    Instant? PublishAt = null,
    string? ArchivePath = null,
    string? StarterTemplateRepoUrl = null);

/// <summary>
///     The dates one copy gets instead of the source's: when it closes (null keeps the source's deadline) and when
///     students see it
/// </summary>
public sealed record ShareDates(Instant? Deadline, bool IsPublished, Instant? PublishAt);

/// <summary>The assignment cannot be shared, because the copies would be born past their deadline</summary>
public readonly record struct DeadlinePassed;

public interface IAssignmentService
{
    public ValueTask<OneOf<IReadOnlyCollection<Assignment>, NotFound, Forbidden>> GetForCourseAsync(long courseId);
    public ValueTask<OneOf<Success<Assignment>, NotFound, Forbidden, ForgejoError>> CreateAsync(long courseId, AssignmentSettings settings);
    /// <summary>
    ///     Puts an independent copy of the assignment into each of the other courses, with the source's dates
    ///     unless <paramref name="dates" /> names other ones for that course
    /// </summary>
    public ValueTask<ShareResult> ShareAsync(long id, IReadOnlyCollection<long> courseIds,
                                             IReadOnlyDictionary<long, ShareDates>? dates = null);
    public ValueTask<OneOf<Success<Assignment>, NotFound, Forbidden>> EditAsync(long id, AssignmentSettings settings);
    public ValueTask<OneOf<Assignment, NotFound, Forbidden>> GetForEditAsync(long id);
    public ValueTask<OneOf<Success, NotFound, Forbidden>> PublishAsync(long id);
    public ValueTask<OneOf<Success, NotFound, Forbidden>> DeleteAsync(long id);
    public ValueTask<OneOf<Success, NotFound, Forbidden>> AddCoTeacherAsync(long id, long userId);
    public ValueTask<OneOf<Success, NotFound, Forbidden>> RemoveCoTeacherAsync(long id, long userId);
    public ValueTask<OneOf<IReadOnlyCollection<StudentSubmission>, NotFound, Forbidden>> GetStudentListAsync(long id);
}

internal sealed class AssignmentService(
    IUnitOfWork uow,
    ICurrentUser currentUser,
    IReconciliationService reconciliation,
    IDeletionCascade deletion,
    IForgejoClient forgejo,
    IAuditLog audit,
    INotificationService notifications,
    IMoodleSyncService moodle,
    IClock clock,
    IDeadlineScheduler deadlines,
    ILogger<AssignmentService> logger) : IAssignmentService
{
    private const int AutoDeleteDefaultYears = 2;

    public async ValueTask<OneOf<IReadOnlyCollection<Assignment>, NotFound, Forbidden>> GetForCourseAsync(long courseId)
    {
        Course? course = await uow.CourseRepository.GetWithTeachersAsync(courseId);
        if (course is null)
        {
            return new NotFound();
        }
        if (!IsCourseTeacher(course))
        {
            return new Forbidden();
        }

        IReadOnlyCollection<Assignment> assignments = await uow.AssignmentRepository.GetByCourseIdAsync(courseId);

        return OneOf<IReadOnlyCollection<Assignment>, NotFound, Forbidden>.FromT0(assignments);
    }

    public async ValueTask<OneOf<Success<Assignment>, NotFound, Forbidden, ForgejoError>> CreateAsync(
        long courseId, AssignmentSettings settings)
    {
        Course? course = await uow.CourseRepository.GetWithTeachersAsync(courseId);
        if (course is null)
        {
            return new NotFound();
        }
        if (!IsCourseTeacher(course))
        {
            return new Forbidden();
        }

        // reconciliation adds the owner to the course's Forgejo team by username; without an account there
        // it fails far away from here, the first time a student accepts
        OneOf<ForgejoUser, NotFound, ForgejoError> forgejoAccount = await forgejo.GetUserAsync(currentUser.StudentId);
        ForgejoError? accountProblem = forgejoAccount.Match<ForgejoError?>(
            found => null,
            notFound => new ForgejoError(409, "Your Forgejo account does not exist yet. Reset your git "
                                              + "credential under My Account before creating an assignment."),
            error => error);
        if (accountProblem is { } failed)
        {
            return failed;
        }

        long? ownerId = await uow.UserRepository.GetIdByStudentIdAsync(currentUser.StudentId);
        if (ownerId is null)
        {
            return new NotFound();
        }

        string slug = await UniqueSlugAsync(settings.Title, courseId);
        var assignment = new Assignment { CourseId = courseId, Title = settings.Title, Slug = slug, OwnerId = ownerId.Value };
        Apply(assignment, settings);
        ApplyVisibility(assignment, settings);
        uow.AssignmentRepository.Add(assignment);
        await uow.SaveChangesAsync();
        await ScheduleDeadlineAsync(assignment);
        await audit.RecordAsync(AuditAction.AssignmentCreated, "Assignment", assignment.Id.ToString(),
                                new Dictionary<string, string> { ["courseId"] = courseId.ToString() });
        if (assignment.IsPublished)
        {
            // a hidden assignment stays silent until it is published
            await notifications.EnqueueAssignmentCreatedAsync(assignment);
            await moodle.EnqueueCreateAsync(assignment);
        }

        return new Success<Assignment>(assignment);
    }

    public async ValueTask<ShareResult> ShareAsync(long id, IReadOnlyCollection<long> courseIds,
                                                   IReadOnlyDictionary<long, ShareDates>? dates = null)
    {
        Assignment? source = await uow.AssignmentRepository.GetWithTeachersAsync(id);
        if (source is null)
        {
            return new NotFound();
        }
        if (!IsOwnerOrCoTeacherOrAdmin(source))
        {
            return new Forbidden();
        }

        Instant now = clock.GetCurrentInstant();
        if (source.DeadlineKind != DeadlineKind.None && source.Deadline <= now)
        {
            return new DeadlinePassed();
        }

        bool visible = source.IsVisibleAt(now);
        var settings = new AssignmentSettings(
            source.Title, source.Description, source.HintsInstructions, source.Deadline, source.DeadlineKind,
            source.HardDeadlineRevokesRead, source.StarterSourceKind, source.StarterRepoUrl, source.ReadmeMarkdown,
            source.AutoDeleteEnabled, source.AutoDeleteOn, source.DownloadSnapshotMode,
            visible, visible ? null : source.PublishAt, source.ArchivePath, source.StarterTemplateRepoUrl);

        var copies = new List<Assignment>();
        foreach (long courseId in courseIds.Distinct().Where(courseId => courseId != source.CourseId))
        {
            // the first failure ends it: the caller's transaction rolls back the copies made before it
            var created = await CreateAsync(courseId, WithDates(settings, dates?.GetValueOrDefault(courseId)));
            ShareResult? failure = created.Match<ShareResult?>(
                success =>
                {
                    copies.Add(success.Value);

                    return null;
                },
                notFound => (ShareResult) notFound,
                forbidden => (ShareResult) forbidden,
                error => (ShareResult) error);
            if (failure is { } failed)
            {
                return failed;
            }
        }

        return new Success<IReadOnlyCollection<Assignment>>(copies);
    }

    // an assignment without a deadline has nothing to move, so only its visibility can differ per course
    private static AssignmentSettings WithDates(AssignmentSettings settings, ShareDates? dates) =>
        dates is null
            ? settings
            : settings with
            {
                Deadline = settings.DeadlineKind == DeadlineKind.None ? null : dates.Deadline ?? settings.Deadline,
                IsPublished = dates.IsPublished,
                PublishAt = dates.IsPublished ? null : dates.PublishAt
            };

    public async ValueTask<OneOf<Success<Assignment>, NotFound, Forbidden>> EditAsync(long id, AssignmentSettings settings)
    {
        Assignment? assignment = await uow.AssignmentRepository.GetTrackedWithTeachersAsync(id);
        if (assignment is null)
        {
            return new NotFound();
        }
        if (!IsOwnerOrCoTeacherOrAdmin(assignment))
        {
            return new Forbidden();
        }

        bool deadlineChanged = assignment.Deadline != settings.Deadline
                               || assignment.DeadlineKind != settings.DeadlineKind;
        bool titleChanged = !string.Equals(assignment.Title, settings.Title, StringComparison.Ordinal);
        bool wasPublished = assignment.IsPublished;
        Apply(assignment, settings);
        // students may already have accepted a published assignment, so it cannot be hidden again
        if (!wasPublished)
        {
            ApplyVisibility(assignment, settings);
        }
        bool publishing = !wasPublished && assignment.IsPublished;
        await uow.SaveChangesAsync();

        if (deadlineChanged)
        {
            await ScheduleDeadlineAsync(assignment);
            OneOf<Success, NotFound, ForgejoError> reconcile = await reconciliation.ReconcileAsync(id);
            reconcile.Switch(
                success => { },
                notFound => { },
                error => logger.LogWarning("Deadline edit for assignment {Id} reconcile failed: {Reason}",
                                           id, error.Reason));

            if (assignment.IsPublished && !publishing)
            {
                await notifications.EnqueueDeadlineChangedAsync(assignment);
            }
        }

        if (publishing)
        {
            await AnnouncePublishedAsync(assignment);
        }
        else if (assignment.IsPublished && (titleChanged || deadlineChanged))
        {
            await moodle.EnqueueUpdateAsync(assignment);
        }

        return new Success<Assignment>(assignment);
    }

    public async ValueTask<OneOf<Assignment, NotFound, Forbidden>> GetForEditAsync(long id)
    {
        Assignment? assignment = await uow.AssignmentRepository.GetWithTeachersAsync(id);
        if (assignment is null)
        {
            return new NotFound();
        }

        return IsOwnerOrCoTeacherOrAdmin(assignment) ? assignment : new Forbidden();
    }

    public async ValueTask<OneOf<Success, NotFound, Forbidden>> PublishAsync(long id)
    {
        Assignment? assignment = await uow.AssignmentRepository.GetTrackedWithTeachersAsync(id);
        if (assignment is null)
        {
            return new NotFound();
        }
        if (!IsOwnerOrCoTeacherOrAdmin(assignment))
        {
            return new Forbidden();
        }

        if (!assignment.IsPublished)
        {
            assignment.IsPublished = true;
            assignment.PublishAt = null;
            await uow.SaveChangesAsync();
            await AnnouncePublishedAsync(assignment);
        }

        return new Success();
    }

    public async ValueTask<OneOf<Success, NotFound, Forbidden>> DeleteAsync(long id)
    {
        Assignment? assignment = await uow.AssignmentRepository.GetWithAcceptancesAsync(id);
        if (assignment is null)
        {
            return new NotFound();
        }

        Assignment? teachers = await uow.AssignmentRepository.GetWithTeachersAsync(id);
        if (teachers is null || !IsOwnerOrAdmin(teachers))
        {
            return new Forbidden();
        }

        CascadeResult cascade = await deletion.DeleteAssignmentsAsync([id]);
        await uow.SaveChangesAsync();
        await audit.RecordAsync(AuditAction.AssignmentDeleted, "Assignment", id.ToString(), cascade.ToMetadata());
        await moodle.EnqueueDeleteAsync(id, assignment.CourseId);

        return new Success();
    }

    public async ValueTask<OneOf<Success, NotFound, Forbidden>> AddCoTeacherAsync(long id, long userId)
    {
        Assignment? assignment = await uow.AssignmentRepository.GetTrackedWithTeachersAsync(id);
        if (assignment is null)
        {
            return new NotFound();
        }
        if (!IsOwnerOrAdmin(assignment))
        {
            return new Forbidden();
        }

        User? user = await uow.UserRepository.GetTrackedByIdAsync(userId);
        if (user is null || user.State == UserState.SoftDeleted || user.Role != Role.Teacher)
        {
            return new NotFound();
        }

        if (assignment.CoTeachers.All(t => t.Id != userId) && assignment.OwnerId != userId)
        {
            assignment.CoTeachers.Add(user);
            await uow.SaveChangesAsync();
            await audit.RecordAsync(AuditAction.AssignmentTeacherAdded, "Assignment", id.ToString(),
                                    new Dictionary<string, string> { ["userId"] = userId.ToString() });
        }

        return new Success();
    }

    public async ValueTask<OneOf<Success, NotFound, Forbidden>> RemoveCoTeacherAsync(long id, long userId)
    {
        Assignment? assignment = await uow.AssignmentRepository.GetTrackedWithTeachersAsync(id);
        if (assignment is null)
        {
            return new NotFound();
        }
        if (!IsOwnerOrAdmin(assignment))
        {
            return new Forbidden();
        }
        if (userId == assignment.OwnerId)
        {
            return new Forbidden();
        }

        User? member = assignment.CoTeachers.FirstOrDefault(t => t.Id == userId);
        if (member is not null)
        {
            assignment.CoTeachers.Remove(member);
            await uow.SaveChangesAsync();
            await audit.RecordAsync(AuditAction.AssignmentTeacherRemoved, "Assignment", id.ToString(),
                                    new Dictionary<string, string> { ["userId"] = userId.ToString() });
        }

        return new Success();
    }

    public async ValueTask<OneOf<IReadOnlyCollection<StudentSubmission>, NotFound, Forbidden>> GetStudentListAsync(long id)
    {
        Assignment? assignment = await uow.AssignmentRepository.GetWithTeachersAsync(id);
        if (assignment is null)
        {
            return new NotFound();
        }
        if (!IsOwnerOrCoTeacherOrAdmin(assignment))
        {
            return new Forbidden();
        }

        IReadOnlyCollection<StudentSubmission>? rows = await uow.AssignmentRepository.GetStudentSubmissionsAsync(id);

        return rows is null
            ? new NotFound()
            : OneOf<IReadOnlyCollection<StudentSubmission>, NotFound, Forbidden>.FromT0(rows);
    }

    private void Apply(Assignment assignment, AssignmentSettings settings)
    {
        assignment.Title = settings.Title;
        assignment.Description = settings.Description;
        assignment.HintsInstructions = settings.HintsInstructions;
        assignment.Deadline = settings.Deadline;
        assignment.DeadlineKind = settings.DeadlineKind;
        assignment.HardDeadlineRevokesRead = settings.HardDeadlineRevokesRead;
        assignment.StarterSourceKind = settings.StarterSourceKind;
        assignment.StarterRepoUrl = settings.StarterRepoUrl;
        if (settings.ArchivePath is not null)
        {
            assignment.ArchivePath = settings.ArchivePath;
        }
        if (settings.StarterTemplateRepoUrl is not null)
        {
            assignment.StarterTemplateRepoUrl = settings.StarterTemplateRepoUrl;
        }
        assignment.ReadmeMarkdown = settings.ReadmeMarkdown;
        assignment.DownloadSnapshotMode = settings.DownloadSnapshotMode;
        assignment.AutoDeleteEnabled = settings.AutoDeleteEnabled;
        assignment.AutoDeleteOn = settings.AutoDeleteEnabled
            ? settings.AutoDeleteOn ?? DefaultAutoDeleteInstant()
            : null;
    }

    private async ValueTask ScheduleDeadlineAsync(Assignment assignment)
    {
        if (assignment.DeadlineKind == DeadlineKind.Hard && assignment.Deadline is { } deadline
            && deadline > clock.GetCurrentInstant())
        {
            await deadlines.ScheduleAsync(assignment.Id, deadline);
        }
    }

    private static void ApplyVisibility(Assignment assignment, AssignmentSettings settings)
    {
        assignment.IsPublished = settings.IsPublished;
        assignment.PublishAt = settings.IsPublished ? null : settings.PublishAt;
    }

    /// <summary>The moment students first get to know about the assignment</summary>
    private async ValueTask AnnouncePublishedAsync(Assignment assignment)
    {
        await notifications.EnqueueAssignmentCreatedAsync(assignment);
        await moodle.EnqueueCreateAsync(assignment);
    }

    private Instant DefaultAutoDeleteInstant() =>
        clock.GetCurrentInstant().InZone(Const.TimeZone).LocalDateTime
             .PlusYears(AutoDeleteDefaultYears).InZoneLeniently(Const.TimeZone).ToInstant();

    private async ValueTask<string> UniqueSlugAsync(string title, long courseId)
    {
        string baseSlug = Slugifier.Slugify(title);
        string slug = baseSlug;
        int suffix = 2;
        while (await uow.AssignmentRepository.ExistsWithSlugInCourseAsync(slug, courseId))
        {
            slug = $"{baseSlug}-{suffix}";
            suffix++;
        }

        return slug;
    }

    private bool IsCourseTeacher(Course course) =>
        currentUser.Roles.Contains(Role.Admin)
        || string.Equals(course.Owner.StudentId, currentUser.StudentId, StringComparison.Ordinal)
        || course.CoTeachers.Any(t => string.Equals(t.StudentId, currentUser.StudentId, StringComparison.Ordinal));

    private bool IsOwnerOrCoTeacherOrAdmin(Assignment assignment) =>
        currentUser.Roles.Contains(Role.Admin)
        || string.Equals(assignment.Owner.StudentId, currentUser.StudentId, StringComparison.Ordinal)
        || assignment.CoTeachers.Any(t => string.Equals(t.StudentId, currentUser.StudentId, StringComparison.Ordinal));

    private bool IsOwnerOrAdmin(Assignment assignment) =>
        currentUser.Roles.Contains(Role.Admin)
        || string.Equals(assignment.Owner.StudentId, currentUser.StudentId, StringComparison.Ordinal);
}
