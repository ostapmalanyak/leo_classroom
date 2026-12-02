using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Repositories;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services;
using LeoClassroom.Services.Audit;
using LeoClassroom.Services.Auth;
using LeoClassroom.Services.Forgejo;
using LeoClassroom.Services.Util;
using LeoClassroom.Shared;
using Microsoft.Extensions.Options;
using NSubstitute;
using OneOf;
using OneOf.Types;

namespace LeoClassroom.Test;

public sealed class StarterRepoServiceTests
{
    private const string Me = "IF123";
    private const long MyUserId = 5;
    private static readonly Instant Now = Instant.FromUtc(2027, 4, 1, 9, 0);

    private readonly IUnitOfWork _uow = Substitute.For<IUnitOfWork>();
    private readonly IStarterRepoRepository _repo = Substitute.For<IStarterRepoRepository>();
    private readonly IUserRepository _users = Substitute.For<IUserRepository>();
    private readonly IForgejoClient _forgejo = Substitute.For<IForgejoClient>();
    private readonly IAuditLog _audit = Substitute.For<IAuditLog>();
    private readonly StarterRepoService _sut;

    public StarterRepoServiceTests()
    {
        _uow.StarterRepoRepository.Returns(_repo);
        _uow.UserRepository.Returns(_users);
        _users.GetIdByStudentIdAsync(Me).Returns(new ValueTask<long?>(MyUserId));
        var currentUser = Substitute.For<ICurrentUser>();
        currentUser.StudentId.Returns(Me);
        var clock = Substitute.For<IClock>();
        clock.GetCurrentInstant().Returns(Now);
        IOptions<ForgejoSettings> settings = Options.Create(new ForgejoSettings
        {
            BaseUrl = "http://forgejo.test", AdminToken = "t", WebhookSecret = "s", WebhookTargetUrl = "http://h"
        });
        _sut = new StarterRepoService(_uow, currentUser, _forgejo, _audit, clock, settings);

        _repo.GetByOwnersAsync(Arg.Any<IReadOnlyCollection<string>>())
             .Returns(new ValueTask<IReadOnlyCollection<StarterRepoRetention>>([]));
        GivenUsages(
            Usage(1, "http://forgejo.test/IF123/linked", taught: true),
            Usage(2, "http://forgejo.test/course-7/template.git", taught: true),
            Usage(3, "http://forgejo.test/course-9/someone-elses", taught: false));
        GivenOwnRepos(Repo("IF123", "notes"), Repo("IF123", "linked", forks: 2));
        _forgejo.GetRepoAsync("course-7", "template")
                .Returns(new ValueTask<OneOf<ForgejoRepo, NotFound, ForgejoError>>(Repo("course-7", "template")));
    }

    private void GivenUsages(params StarterUsage[] usages) =>
        _repo.GetUsagesAsync(MyUserId).Returns(new ValueTask<IReadOnlyCollection<StarterUsage>>(usages));

    private void GivenOwnRepos(params ForgejoRepo[] repos) =>
        _forgejo.ListUserReposAsync(Me)
                .Returns(new ValueTask<OneOf<IReadOnlyCollection<ForgejoRepo>, NotFound, ForgejoError>>(repos));

    private static StarterUsage Usage(long id, string url, bool taught) =>
        new(id, $"Assignment {id}", 7, "Algorithms", "seed-7", url, null, taught);

    private static ForgejoRepo Repo(string owner, string name, int forks = 0) =>
        new(1, name, $"{owner}/{name}", "clone", $"http://forgejo.test/{owner}/{name}", "main", true, forks);

    [Fact]
    public async Task ListMine_OwnReposAndCourseStarters_StartersFirstWithTheirClock()
    {
        IReadOnlyList<OwnedRepository> repos =
            (await _sut.ListMineAsync()).ShouldBe<IReadOnlyList<OwnedRepository>>();

        repos.Select(r => r.FullName).Should().Equal("course-7/template", "IF123/linked", "IF123/notes");
        OwnedRepository linked = repos[1];
        linked.IsOwnedByMe.Should().BeTrue();
        linked.ForkCount.Should().Be(2);
        linked.Starter.Should().NotBeNull();
        linked.Starter?.DeleteOn.Should().Be(Instant.FromUtc(2029, 4, 1, 9, 0));
        repos[0].IsOwnedByMe.Should().BeFalse();
        repos[0].Starter?.Assignments.Should().ContainSingle(a => a.Id == 2);
        repos[2].Starter.Should().BeNull();
        await _forgejo.DidNotReceive().GetRepoAsync("course-9", Arg.Any<string>());
    }

    [Fact]
    public async Task ListMine_TrackedAndExtended_ShowsTheExtendedDate()
    {
        Instant extended = Instant.FromUtc(2030, 1, 1, 0, 0);
        _repo.GetByOwnersAsync(Arg.Any<IReadOnlyCollection<string>>())
             .Returns(new ValueTask<IReadOnlyCollection<StarterRepoRetention>>(
             [
                 new StarterRepoRetention
                 {
                     Owner = "if123", Name = "linked", TrackedSince = Now, ExtendedUntil = extended
                 }
             ]));

        IReadOnlyList<OwnedRepository> repos =
            (await _sut.ListMineAsync()).ShouldBe<IReadOnlyList<OwnedRepository>>();

        StarterRetention? linked = repos.Single(r => r.Name == "linked").Starter;
        linked?.DeleteOn.Should().Be(extended);
        linked?.IsExtended.Should().BeTrue();
    }

    [Fact]
    public async Task ListMine_NoForgejoAccountYet_StillListsTheStarters()
    {
        _forgejo.ListUserReposAsync(Me)
                .Returns(new ValueTask<OneOf<IReadOnlyCollection<ForgejoRepo>, NotFound, ForgejoError>>(
                    new NotFound()));
        _forgejo.GetRepoAsync("if123", "linked")
                .Returns(new ValueTask<OneOf<ForgejoRepo, NotFound, ForgejoError>>(new NotFound()));

        IReadOnlyList<OwnedRepository> repos =
            (await _sut.ListMineAsync()).ShouldBe<IReadOnlyList<OwnedRepository>>();

        repos.Select(r => r.FullName).Should().Equal("course-7/template");
    }

    [Fact]
    public async Task ListMine_ForgejoDown_ReturnsTheError()
    {
        _forgejo.ListUserReposAsync(Me)
                .Returns(new ValueTask<OneOf<IReadOnlyCollection<ForgejoRepo>, NotFound, ForgejoError>>(
                    new ForgejoError(502, "down")));

        (await _sut.ListMineAsync()).ShouldBe<ForgejoError>();
    }

    [Fact]
    public async Task Extend_StarterOfAnotherTeacher_IsNotFound()
    {
        (await _sut.ExtendAsync("course-9", "someone-elses")).ShouldBe<NotFound>();

        _repo.DidNotReceive().Add(Arg.Any<StarterRepoRetention>());
        await _uow.DidNotReceive().SaveChangesAsync();
    }

    [Fact]
    public async Task Extend_UntrackedStarter_StartsTrackingAndAddsAYear()
    {
        StarterRetentionExtended extended =
            (await _sut.ExtendAsync("Course-7", "Template")).ShouldBe<StarterRetentionExtended>();

        extended.DeleteOn.Should().Be(Instant.FromUtc(2030, 4, 1, 9, 0));
        _repo.Received(1).Add(Arg.Is<StarterRepoRetention>(r => r.Owner == "course-7" && r.Name == "template"
                                                                && r.ExtendedUntil == extended.DeleteOn));
        await _uow.Received(1).SaveChangesAsync();
        await _audit.Received(1).RecordAsync(AuditAction.StarterRepoRetentionExtended, "StarterRepo",
                                             "course-7/template", Arg.Any<IReadOnlyDictionary<string, string>?>());
    }

    [Fact]
    public async Task Extend_TrackedStarter_CountsFromItsCurrentDate()
    {
        var row = new StarterRepoRetention
        {
            Owner = "course-7", Name = "template", TrackedSince = Instant.FromUtc(2026, 1, 1, 9, 0)
        };
        _repo.GetTrackedAsync("course-7", "template").Returns(new ValueTask<StarterRepoRetention?>(row));

        StarterRetentionExtended extended =
            (await _sut.ExtendAsync("course-7", "template")).ShouldBe<StarterRetentionExtended>();

        extended.DeleteOn.Should().Be(Instant.FromUtc(2029, 1, 1, 9, 0));
        row.ExtendedUntil.Should().Be(extended.DeleteOn);
        _repo.DidNotReceive().Add(Arg.Any<StarterRepoRetention>());
    }

    private void GivenDeleteAnswers(OneOf<Success, ForgejoError> answer) =>
        _forgejo.DeleteRepoAsync(Arg.Any<string>(), Arg.Any<string>())
                .Returns(new ValueTask<OneOf<Success, ForgejoError>>(answer));

    [Fact]
    public async Task Delete_RepoInMyOwnAccount_DeletesAndAudits()
    {
        GivenDeleteAnswers(new Success());

        (await _sut.DeleteAsync("IF123", "Notes")).ShouldBe<Success>();

        await _forgejo.Received(1).DeleteRepoAsync("if123", "notes");
        await _audit.Received(1).RecordAsync(AuditAction.RepositoryDeleted, "Repository", "if123/notes",
                                             Arg.Any<IReadOnlyDictionary<string, string>?>());
    }

    [Fact]
    public async Task Delete_StarterOfMyCourse_Deletes()
    {
        GivenDeleteAnswers(new Success());

        (await _sut.DeleteAsync("course-7", "template")).ShouldBe<Success>();

        await _forgejo.Received(1).DeleteRepoAsync("course-7", "template");
    }

    [Fact]
    public async Task Delete_StarterOfAnotherTeacher_IsNotFoundAndTouchesNothing()
    {
        (await _sut.DeleteAsync("course-9", "someone-elses")).ShouldBe<NotFound>();

        await _forgejo.DidNotReceive().DeleteRepoAsync(Arg.Any<string>(), Arg.Any<string>());
        await _audit.DidNotReceive().RecordAsync(Arg.Any<AuditAction>(), Arg.Any<string>(), Arg.Any<string?>(),
                                                 Arg.Any<IReadOnlyDictionary<string, string>?>());
    }

    [Fact]
    public async Task Delete_ForgejoFails_ReturnsTheErrorWithoutAuditing()
    {
        GivenDeleteAnswers(new ForgejoError(500, "boom"));

        (await _sut.DeleteAsync("course-7", "template")).ShouldBe<ForgejoError>();

        await _audit.DidNotReceive().RecordAsync(Arg.Any<AuditAction>(), Arg.Any<string>(), Arg.Any<string?>(),
                                                 Arg.Any<IReadOnlyDictionary<string, string>?>());
    }
}
