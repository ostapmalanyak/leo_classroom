using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Repositories;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services;
using LeoClassroom.Services.Auth;
using LeoClassroom.Shared;
using NSubstitute;
using OneOf.Types;

namespace LeoClassroom.Test;

public sealed class TeacherPreferencesServiceTests
{
    private const string TeacherId = "IF123456";

    private readonly IUnitOfWork _uow = Substitute.For<IUnitOfWork>();
    private readonly IUserRepository _users = Substitute.For<IUserRepository>();
    private readonly ICurrentUser _currentUser = Substitute.For<ICurrentUser>();

    public TeacherPreferencesServiceTests()
    {
        _uow.UserRepository.Returns(_users);
        _currentUser.StudentId.Returns(TeacherId);
    }

    private TeacherPreferencesService Build() => new(_uow, _currentUser);

    private User ArrangeUser(string? defaultDeadlineTime = null)
    {
        var user = new User
        {
            Id = 1,
            StudentId = TeacherId,
            FirstName = "Terry",
            LastName = "Teacher",
            Role = Role.Teacher,
            State = UserState.Active,
            DefaultDeadlineTime = defaultDeadlineTime
        };
        _users.GetTrackedByStudentIdAsync(TeacherId).Returns(new ValueTask<User?>(user));

        return user;
    }

    [Fact]
    public async Task SetDefaultDeadlineTimeAsync_UpdatesUserAndSaves()
    {
        User user = ArrangeUser();

        (await Build().SetDefaultDeadlineTimeAsync("23:59")).ShouldBe<Success>();

        user.DefaultDeadlineTime.Should().Be("23:59");
        await _uow.Received(1).SaveChangesAsync();
    }

    [Fact]
    public async Task SetDefaultDeadlineTimeAsync_ClearsExistingPreference()
    {
        User user = ArrangeUser("23:59");

        (await Build().SetDefaultDeadlineTimeAsync(null)).ShouldBe<Success>();

        user.DefaultDeadlineTime.Should().BeNull();
        await _uow.Received(1).SaveChangesAsync();
    }

    [Fact]
    public async Task SetDefaultDeadlineTimeAsync_UnknownUserReturnsNotFoundWithoutSaving()
    {
        _users.GetTrackedByStudentIdAsync(TeacherId).Returns(new ValueTask<User?>((User?) null));

        (await Build().SetDefaultDeadlineTimeAsync("23:59")).ShouldBe<NotFound>();

        await _uow.DidNotReceive().SaveChangesAsync();
    }
}
