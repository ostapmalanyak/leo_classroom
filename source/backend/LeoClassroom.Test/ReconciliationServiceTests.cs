using LeoClassroom.Services.Forgejo;
using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Repositories;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services.Util;
using LeoClassroom.Shared;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NSubstitute;
using OneOf;
using OneOf.Types;

namespace LeoClassroom.Test;

public sealed class ReconciliationServiceTests
{
    private const long AssignmentId = 1L;
    private const string Org = "algo-5";
    private const string RepoName = "algo-a1-if_s";
    private const string StudentIf = "IF_S";
    private const string TeacherIf = "IF_T";
    private const long TeamId = 7L;

    private readonly IForgejoClient _forgejo = Substitute.For<IForgejoClient>();
    private readonly IAssignmentRepository _assignmentRepo = Substitute.For<IAssignmentRepository>();
    private readonly ReconciliationService _sut;

    public ReconciliationServiceTests()
    {
        var uow = Substitute.For<IUnitOfWork>();
        uow.AssignmentRepository.Returns(_assignmentRepo);
        var clock = Substitute.For<IClock>();
        clock.GetCurrentInstant().Returns(Instant.FromUtc(2026, 3, 1, 12, 0, 0));

        _forgejo.EnsureOrgAsync(Arg.Any<string>())
                .Returns(new ValueTask<OneOf<Success, ForgejoError>>(new Success()));
        _forgejo.EnsureTeamAsync(Arg.Any<string>(), Arg.Any<string>(), Arg.Any<CollaboratorPermission>())
                .Returns(new ValueTask<OneOf<Success<long>, ForgejoError>>(new Success<long>(TeamId)));
        _forgejo.AddTeamMemberAsync(Arg.Any<long>(), Arg.Any<string>())
                .Returns(new ValueTask<OneOf<Success, ForgejoError>>(new Success()));
        _forgejo.RemoveTeamMemberAsync(Arg.Any<long>(), Arg.Any<string>())
                .Returns(new ValueTask<OneOf<Success, ForgejoError>>(new Success()));
        _forgejo.SetCollaboratorAsync(Arg.Any<string>(), Arg.Any<string>(), Arg.Any<string>(),
                                      Arg.Any<CollaboratorPermission>())
                .Returns(new ValueTask<OneOf<Success, ForgejoError>>(new Success()));

        _assignmentRepo.GetReconciliationDataAsync(AssignmentId).Returns(_ => new ValueTask<Assignment?>(BuildAssignment()));

        var forgejoSettings = Options.Create(new ForgejoSettings
        {
            BaseUrl = "http://forgejo.test",
            AdminToken = "token",
            WebhookSecret = "secret",
            WebhookTargetUrl = "http://api.test"
        });
        _sut = new ReconciliationService(uow, _forgejo, clock, forgejoSettings,
                                         Substitute.For<ILogger<ReconciliationService>>());
    }

    private static Assignment BuildAssignment() => new()
    {
        Id = AssignmentId,
        CourseId = 5,
        Slug = "a1",
        Title = "A1",
        DeadlineKind = DeadlineKind.None,
        Owner = new User { StudentId = TeacherIf, FirstName = "T", LastName = "T", Role = Role.Teacher },
        CoTeachers = [],
        Course = new Course
        {
            Id = 5,
            Title = "Algo",
            ForgejoOrg = Org,
            Owner = new User { StudentId = TeacherIf, FirstName = "T", LastName = "T", Role = Role.Teacher }
        },
        Acceptances =
        [
            new Acceptance
            {
                RepoOwner = Org,
                RepoName = RepoName,
                Status = SubmissionStatus.Ready,
                Student = new User { StudentId = StudentIf, FirstName = "S", LastName = "S", Role = Role.Student }
            }
        ]
    };

    private void ArrangeActual(bool teacherIsMember, CollaboratorPermission studentActual,
                              CollaboratorPermission teacherActual = CollaboratorPermission.Write)
    {
        OneOf<IReadOnlyCollection<string>, ForgejoError> members =
            (teacherIsMember ? new List<string> { TeacherIf } : []).AsReadOnly();
        _forgejo.ListTeamMembersAsync(TeamId)
                .Returns(new ValueTask<OneOf<IReadOnlyCollection<string>, ForgejoError>>(members));
        _forgejo.GetCollaboratorPermissionAsync(Org, RepoName, StudentIf)
                .Returns(new ValueTask<OneOf<CollaboratorPermission, NotFound, ForgejoError>>(studentActual));
        _forgejo.GetCollaboratorPermissionAsync(Org, RepoName, TeacherIf)
                .Returns(new ValueTask<OneOf<CollaboratorPermission, NotFound, ForgejoError>>(teacherActual));
    }

    [Fact]
    public async Task AlreadyConverged_PerformsNoWrites()
    {
        ArrangeActual(teacherIsMember: true, studentActual: CollaboratorPermission.Write);

        OneOf<Success, NotFound, ForgejoError> result = await _sut.ReconcileAsync(AssignmentId);

        result.ShouldBe<Success>();
        await _forgejo.DidNotReceive().AddTeamMemberAsync(Arg.Any<long>(), Arg.Any<string>());
        await _forgejo.DidNotReceive().SetCollaboratorAsync(Arg.Any<string>(), Arg.Any<string>(), Arg.Any<string>(),
                                                            Arg.Any<CollaboratorPermission>());
    }

    [Fact]
    public async Task DriftedCollaborator_IsRestoredToDesired()
    {
        ArrangeActual(teacherIsMember: true, studentActual: CollaboratorPermission.Read);

        await _sut.ReconcileAsync(AssignmentId);

        await _forgejo.Received(1).SetCollaboratorAsync(Org, RepoName, StudentIf, CollaboratorPermission.Write);
    }

    [Fact]
    public async Task MissingTeamMember_IsAdded()
    {
        ArrangeActual(teacherIsMember: false, studentActual: CollaboratorPermission.Write);

        await _sut.ReconcileAsync(AssignmentId);

        await _forgejo.Received(1).AddTeamMemberAsync(TeamId, TeacherIf);
    }

    [Fact]
    public async Task MissingAssignment_ReturnsNotFound()
    {
        _assignmentRepo.GetReconciliationDataAsync(99L).Returns(new ValueTask<Assignment?>((Assignment?)null));

        OneOf<Success, NotFound, ForgejoError> result = await _sut.ReconcileAsync(99L);

        result.ShouldBe<NotFound>();
    }

    [Fact]
    public async Task FailedAcceptance_IsExcludedFromRepositoryReconciliation()
    {
        Assignment assignment = BuildAssignment();
        assignment.Acceptances.Single().Status = SubmissionStatus.Failed;
        _assignmentRepo.GetReconciliationDataAsync(AssignmentId)
                       .Returns(new ValueTask<Assignment?>(assignment));
        OneOf<IReadOnlyCollection<string>, ForgejoError> teamMembers =
            new List<string> { TeacherIf }.AsReadOnly();
        _forgejo.ListTeamMembersAsync(TeamId)
                .Returns(new ValueTask<OneOf<IReadOnlyCollection<string>, ForgejoError>>(teamMembers));

        OneOf<Success, NotFound, ForgejoError> result = await _sut.ReconcileAsync(AssignmentId);

        result.ShouldBe<Success>();
        await _forgejo.DidNotReceive().GetCollaboratorPermissionAsync(
            Arg.Any<string>(), Arg.Any<string>(), Arg.Any<string>());
    }

    private const string StarterName = "starter-a1";
    private const string CoTeacherIf = "IF_C";

    private static Assignment WithArchiveStarter(Assignment assignment)
    {
        assignment.StarterSourceKind = StarterSourceKind.CopyRepo;
        assignment.StarterTemplateRepoUrl = $"http://forgejo.test/{Org}/{StarterName}.git";
        assignment.CoTeachers = [new User { StudentId = CoTeacherIf, FirstName = "C", LastName = "C", Role = Role.Teacher }];

        return assignment;
    }

    private void ArrangeStarterPermission(string teacherIf, OneOf<CollaboratorPermission, NotFound, ForgejoError> actual)
    {
        _forgejo.GetCollaboratorPermissionAsync(Org, StarterName, teacherIf)
                .Returns(new ValueTask<OneOf<CollaboratorPermission, NotFound, ForgejoError>>(actual));
    }

    [Fact]
    public async Task ArchiveStarter_TeachersWithoutAccess_GetWrite()
    {
        _assignmentRepo.GetReconciliationDataAsync(AssignmentId)
                       .Returns(new ValueTask<Assignment?>(WithArchiveStarter(BuildAssignment())));
        ArrangeActual(teacherIsMember: true, studentActual: CollaboratorPermission.Write);
        ArrangeStarterPermission(TeacherIf, new NotFound());
        ArrangeStarterPermission(CoTeacherIf, CollaboratorPermission.None);
        _forgejo.GetCollaboratorPermissionAsync(Org, RepoName, CoTeacherIf)
                .Returns(new ValueTask<OneOf<CollaboratorPermission, NotFound, ForgejoError>>(
                    CollaboratorPermission.Write));

        OneOf<Success, NotFound, ForgejoError> result = await _sut.ReconcileAsync(AssignmentId);

        result.ShouldBe<Success>();
        await _forgejo.Received(1).SetCollaboratorAsync(Org, StarterName, TeacherIf, CollaboratorPermission.Write);
        await _forgejo.Received(1).SetCollaboratorAsync(Org, StarterName, CoTeacherIf, CollaboratorPermission.Write);
    }

    [Fact]
    public async Task GrantArchiveStarterAccess_AddsMissingAccessAndNeverLowersIt()
    {
        _assignmentRepo.GetWithArchiveStarterAsync()
                       .Returns(new ValueTask<IReadOnlyCollection<Assignment>>(
                           [WithArchiveStarter(BuildAssignment())]));
        ArrangeStarterPermission(TeacherIf, CollaboratorPermission.Admin);
        ArrangeStarterPermission(CoTeacherIf, CollaboratorPermission.Read);

        await _sut.GrantArchiveStarterAccessAsync();

        await _forgejo.Received(1).SetCollaboratorAsync(Org, StarterName, CoTeacherIf, CollaboratorPermission.Write);
        await _forgejo.DidNotReceive().SetCollaboratorAsync(Org, StarterName, TeacherIf,
                                                            Arg.Any<CollaboratorPermission>());
        await _forgejo.DidNotReceive().AddTeamMemberAsync(Arg.Any<long>(), Arg.Any<string>());
    }

    [Fact]
    public async Task GrantArchiveStarterAccess_StarterOnAnotherHost_IsLeftAlone()
    {
        Assignment assignment = WithArchiveStarter(BuildAssignment());
        assignment.StarterTemplateRepoUrl = $"https://elsewhere.example/{Org}/{StarterName}.git";
        _assignmentRepo.GetWithArchiveStarterAsync()
                       .Returns(new ValueTask<IReadOnlyCollection<Assignment>>([assignment]));

        await _sut.GrantArchiveStarterAccessAsync();

        await _forgejo.DidNotReceive().GetCollaboratorPermissionAsync(
            Arg.Any<string>(), Arg.Any<string>(), Arg.Any<string>());
    }
}
