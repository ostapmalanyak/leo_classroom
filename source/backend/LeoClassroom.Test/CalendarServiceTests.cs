using LeoClassroom.Persistence.Repositories;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services;
using LeoClassroom.Services.Auth;
using LeoClassroom.Shared;
using NSubstitute;

namespace LeoClassroom.Test;

public sealed class CalendarServiceTests
{
    private const long UserId = 50L;
    private const string StudentId = "IF000050";

    [Fact]
    public async Task GetAsync_ForStudent_GetsStudentCalendar()
    {
        IUnitOfWork uow = Substitute.For<IUnitOfWork>();
        IUserRepository users = Substitute.For<IUserRepository>();
        IAssignmentRepository assignments = Substitute.For<IAssignmentRepository>();
        ICurrentUser currentUser = Substitute.For<ICurrentUser>();
        IClock clock = Substitute.For<IClock>();
        Instant now = Instant.FromUtc(2026, 12, 15, 10, 0);

        uow.UserRepository.Returns(users);
        uow.AssignmentRepository.Returns(assignments);
        users.GetIdByStudentIdAsync(StudentId).Returns(new ValueTask<long?>(UserId));
        currentUser.StudentId.Returns(StudentId);
        currentUser.Roles.Returns(new HashSet<Role> { Role.Student });
        clock.GetCurrentInstant().Returns(now);
        assignments.GetCalendarForStudentAsync(UserId, now).Returns(
            new[] { new CalendarAssignment(11L, 7L, "4AHIT", "Homework", now, DeadlineKind.Soft) });

        var sut = new CalendarService(uow, currentUser, clock);

        IReadOnlyCollection<CalendarEntry> entries = await sut.GetAsync();

        entries.Should().ContainSingle();
        entries.Single().AssignmentId.Should().Be(11L);
        await assignments.Received(1).GetCalendarForStudentAsync(UserId, now);
        await assignments.DidNotReceive().GetCalendarForTeacherAsync(Arg.Any<long>(), Arg.Any<Instant>());
    }

    [Fact]
    public async Task GetAsync_ForTeacher_GetsTeacherCalendar()
    {
        IUnitOfWork uow = Substitute.For<IUnitOfWork>();
        IUserRepository users = Substitute.For<IUserRepository>();
        IAssignmentRepository assignments = Substitute.For<IAssignmentRepository>();
        ICurrentUser currentUser = Substitute.For<ICurrentUser>();
        IClock clock = Substitute.For<IClock>();
        Instant now = Instant.FromUtc(2026, 12, 15, 10, 0);

        uow.UserRepository.Returns(users);
        uow.AssignmentRepository.Returns(assignments);
        users.GetIdByStudentIdAsync(StudentId).Returns(new ValueTask<long?>(UserId));
        currentUser.StudentId.Returns(StudentId);
        currentUser.Roles.Returns(new HashSet<Role> { Role.Teacher });
        clock.GetCurrentInstant().Returns(now);
        assignments.GetCalendarForTeacherAsync(UserId, now).Returns(
            new[] { new CalendarAssignment(12L, 8L, "4BHIT", "Project", now, DeadlineKind.Hard) });

        var sut = new CalendarService(uow, currentUser, clock);

        IReadOnlyCollection<CalendarEntry> entries = await sut.GetAsync();

        entries.Should().ContainSingle();
        entries.Single().AssignmentId.Should().Be(12L);
        await assignments.Received(1).GetCalendarForTeacherAsync(UserId, now);
        await assignments.DidNotReceive().GetCalendarForStudentAsync(Arg.Any<long>(), Arg.Any<Instant>());
    }
}
