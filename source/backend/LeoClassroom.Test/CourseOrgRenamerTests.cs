using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Repositories;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services.Forgejo;
using LeoClassroom.Services.Util;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NSubstitute;
using OneOf;
using OneOf.Types;

namespace LeoClassroom.Test;

public sealed class CourseOrgRenamerTests
{
    private const long CourseId = 5;
    private const string OldOrg = "algo-5";
    private const string NewOrg = "data-structures-5";

    private readonly IForgejoClient _forgejo = Substitute.For<IForgejoClient>();
    private readonly IUnitOfWork _uow = Substitute.For<IUnitOfWork>();
    private readonly ICourseRepository _courses = Substitute.For<ICourseRepository>();
    private readonly IAcceptanceRepository _acceptances = Substitute.For<IAcceptanceRepository>();
    private readonly IAssignmentRepository _assignments = Substitute.For<IAssignmentRepository>();
    private readonly IStarterRepoRepository _starters = Substitute.For<IStarterRepoRepository>();
    private readonly Course _course = new() { Id = CourseId, Title = "Data Structures", ForgejoOrg = OldOrg };
    private readonly CourseOrgRenamer _sut;

    public CourseOrgRenamerTests()
    {
        _uow.CourseRepository.Returns(_courses);
        _uow.AcceptanceRepository.Returns(_acceptances);
        _uow.AssignmentRepository.Returns(_assignments);
        _uow.StarterRepoRepository.Returns(_starters);
        _courses.GetTrackedByIdAsync(CourseId).Returns(new ValueTask<Course?>(_course));
        _acceptances.GetTrackedByRepoOwnerAsync(Arg.Any<string>())
                    .Returns(new ValueTask<IReadOnlyCollection<Acceptance>>([]));
        _assignments.GetTrackedWithStarterUrlContainingAsync(Arg.Any<string>())
                    .Returns(new ValueTask<IReadOnlyCollection<Assignment>>([]));
        _starters.GetTrackedByOwnerAsync(Arg.Any<string>())
                 .Returns(new ValueTask<IReadOnlyCollection<StarterRepoRetention>>([]));
        RenameAnswers(new Success());

        var settings = Options.Create(new ForgejoSettings
        {
            BaseUrl = "http://forgejo:3000",
            PublicBaseUrl = "https://git.example.test",
            AdminToken = "t",
            WebhookSecret = "s",
            WebhookTargetUrl = "http://backend/hooks"
        });
        _sut = new CourseOrgRenamer(_uow, _forgejo, settings, Substitute.For<ILogger<CourseOrgRenamer>>());
    }

    private void RenameAnswers(OneOf<Success, ForgejoError> answer) =>
        _forgejo.RenameOrgAsync(Arg.Any<string>(), Arg.Any<string>())
                .Returns(new ValueTask<OneOf<Success, ForgejoError>>(answer));

    [Fact]
    public async Task Sync_RenamedCourse_RenamesTheOrganisationAndEveryStoredReference()
    {
        var acceptance = new Acceptance
        {
            RepoOwner = OldOrg,
            RepoName = "algo-a1-if_s",
            RepoUrl = "https://git.example.test/algo-5/algo-a1-if_s"
        };
        var assignment = new Assignment
        {
            Title = "A1",
            Slug = "a1",
            StarterRepoUrl = "http://forgejo:3000/algo-5/starter-a1-5-1234abcd.git",
            StarterTemplateRepoUrl = "https://git.example.test/algo-5/starter-a1-5-1234abcd"
        };
        var retention = new StarterRepoRetention { Owner = OldOrg, Name = "starter-a1-5-1234abcd" };
        _acceptances.GetTrackedByRepoOwnerAsync(OldOrg)
                    .Returns(new ValueTask<IReadOnlyCollection<Acceptance>>([acceptance]));
        _assignments.GetTrackedWithStarterUrlContainingAsync($"/{OldOrg}/")
                    .Returns(new ValueTask<IReadOnlyCollection<Assignment>>([assignment]));
        _starters.GetTrackedByOwnerAsync(OldOrg)
                 .Returns(new ValueTask<IReadOnlyCollection<StarterRepoRetention>>([retention]));

        await _sut.SyncAsync(CourseId);

        await _forgejo.Received(1).RenameOrgAsync(OldOrg, NewOrg);
        _course.ForgejoOrg.Should().Be(NewOrg);
        acceptance.RepoOwner.Should().Be(NewOrg);
        acceptance.RepoUrl.Should().Be("https://git.example.test/data-structures-5/algo-a1-if_s");
        assignment.StarterRepoUrl.Should().Be("http://forgejo:3000/data-structures-5/starter-a1-5-1234abcd.git");
        assignment.StarterTemplateRepoUrl.Should().Be("https://git.example.test/data-structures-5/starter-a1-5-1234abcd");
        retention.Owner.Should().Be(NewOrg);
        await _uow.Received(1).SaveChangesAsync();
    }

    [Fact]
    public async Task Sync_StarterOnAnotherHostOrOwner_IsLeftAlone()
    {
        var assignment = new Assignment
        {
            Title = "A1",
            Slug = "a1",
            StarterRepoUrl = "https://github.com/algo-5/template",
            StarterTemplateRepoUrl = "https://git.example.test/other/algo-5"
        };
        _assignments.GetTrackedWithStarterUrlContainingAsync($"/{OldOrg}/")
                    .Returns(new ValueTask<IReadOnlyCollection<Assignment>>([assignment]));

        await _sut.SyncAsync(CourseId);

        assignment.StarterRepoUrl.Should().Be("https://github.com/algo-5/template");
        assignment.StarterTemplateRepoUrl.Should().Be("https://git.example.test/other/algo-5");
    }

    [Fact]
    public async Task Sync_NameAlreadyMatches_DoesNothing()
    {
        _course.Title = "Algo";

        await _sut.SyncAsync(CourseId);

        await _forgejo.DidNotReceiveWithAnyArgs().RenameOrgAsync(default!, default!);
        await _uow.DidNotReceive().SaveChangesAsync();
    }

    [Fact]
    public async Task Sync_CourseWithoutOrganisation_DoesNothing()
    {
        _course.ForgejoOrg = null;

        await _sut.SyncAsync(CourseId);

        await _forgejo.DidNotReceiveWithAnyArgs().RenameOrgAsync(default!, default!);
    }

    [Fact]
    public async Task Sync_RenameRefused_ChangesNothing()
    {
        RenameAnswers(new ForgejoError(422, "name taken"));
        _forgejo.GetOrgAsync(OldOrg)
                .Returns(new ValueTask<OneOf<ForgejoOrg, NotFound, ForgejoError>>(new ForgejoOrg(1, OldOrg)));

        await _sut.SyncAsync(CourseId);

        _course.ForgejoOrg.Should().Be(OldOrg);
        await _uow.DidNotReceive().SaveChangesAsync();
    }

    [Fact]
    public async Task Sync_ForgejoAlreadyRenamed_CompletesTheStoredNames()
    {
        RenameAnswers(new ForgejoError(404, "not found"));
        _forgejo.GetOrgAsync(OldOrg)
                .Returns(new ValueTask<OneOf<ForgejoOrg, NotFound, ForgejoError>>(new ForgejoOrg(1, NewOrg)));

        await _sut.SyncAsync(CourseId);

        _course.ForgejoOrg.Should().Be(NewOrg);
        await _uow.Received(1).SaveChangesAsync();
    }

    [Fact]
    public async Task SyncAll_RenamesOnlyOrganisationsThatNoLongerMatch()
    {
        _courses.GetCourseOrgsAsync().Returns(new ValueTask<IReadOnlyCollection<CourseOrg>>(
        [
            new CourseOrg(CourseId, "Data Structures", OldOrg),
            new CourseOrg(6, "Networks", "networks-6")
        ]));

        await _sut.SyncAllAsync();

        await _forgejo.Received(1).RenameOrgAsync(OldOrg, NewOrg);
        await _forgejo.DidNotReceive().RenameOrgAsync("networks-6", Arg.Any<string>());
    }
}
