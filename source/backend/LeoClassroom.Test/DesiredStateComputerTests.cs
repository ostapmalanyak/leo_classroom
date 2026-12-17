using LeoClassroom.Services.Forgejo;
using LeoClassroom.Shared;

namespace LeoClassroom.Test;

public sealed class DesiredStateComputerTests
{
    private static readonly Instant Deadline = Instant.FromUtc(2026, 3, 1, 12, 0, 0);
    private const string Org = "algo-5";

    private static ReconciliationInput Input(DeadlineKind kind, bool revokesRead) => new(
        Org,
        ["IF_T"],
        [new AcceptanceInput("IF_S", Org, "algo-a1-if_s")],
        kind == DeadlineKind.None ? null : Deadline,
        kind,
        revokesRead);

    [Fact]
    public void ArchiveStarter_GivesEveryTeacherWrite_EvenAfterAHardDeadline()
    {
        ReconciliationInput input = Input(DeadlineKind.Hard, revokesRead: true) with
        {
            TeacherStudentIds = ["IF_T", "IF_C"],
            StarterRepo = new LocalRepo(Org, "starter-a1")
        };

        DesiredState state = DesiredStateComputer.Compute(input, Deadline.Plus(Duration.FromDays(1)));

        state.Collaborators.Where(c => c.RepoName == "starter-a1").Should().BeEquivalentTo(
        [
            new DesiredCollaborator(Org, "starter-a1", "IF_T", CollaboratorPermission.Write),
            new DesiredCollaborator(Org, "starter-a1", "IF_C", CollaboratorPermission.Write)
        ]);
    }

    [Fact]
    public void NoDeadline_GrantsWrite()
    {
        DesiredState state = DesiredStateComputer.Compute(Input(DeadlineKind.None, false), Deadline.Plus(Duration.FromDays(1)));

        state.Collaborators.Should().Contain(c => c.Username == "IF_S" && c.Permission == CollaboratorPermission.Write);
        state.Collaborators.Should().Contain(c => c.Username == "IF_T" && c.Permission == CollaboratorPermission.Write);
        state.Org.Should().Be(Org);
        state.TeamMembers.Should().ContainSingle().Which.Should().Be("IF_T");
        state.TeamName.Should().Be(ForgejoNaming.TeachersTeamName);
    }

    [Fact]
    public void HardDeadline_BeforeDeadline_GrantsWrite()
    {
        DesiredState state = DesiredStateComputer.Compute(Input(DeadlineKind.Hard, true), Deadline.Minus(Duration.FromMinutes(1)));

        state.Collaborators.Should().Contain(c => c.Username == "IF_S" && c.Permission == CollaboratorPermission.Write);
        state.Collaborators.Should().Contain(c => c.Username == "IF_T" && c.Permission == CollaboratorPermission.Write);
    }

    [Fact]
    public void HardDeadline_AtDeadline_RevokesWriteToNone_WhenRevokeReadSet()
    {
        DesiredState state = DesiredStateComputer.Compute(Input(DeadlineKind.Hard, true), Deadline);

        state.Collaborators.Should().Contain(c => c.Username == "IF_S" && c.Permission == CollaboratorPermission.None);
        state.Collaborators.Should().Contain(c => c.Username == "IF_T" && c.Permission == CollaboratorPermission.Write);
    }

    [Fact]
    public void HardDeadline_AfterDeadline_LeavesReadWhenRevokeReadNotSet()
    {
        DesiredState state = DesiredStateComputer.Compute(Input(DeadlineKind.Hard, false), Deadline.Plus(Duration.FromHours(1)));

        state.Collaborators.Should().Contain(c => c.Username == "IF_S" && c.Permission == CollaboratorPermission.Read);
        state.Collaborators.Should().Contain(c => c.Username == "IF_T" && c.Permission == CollaboratorPermission.Write);
    }

    [Fact]
    public void SoftDeadline_AfterDeadline_LeavesWriteUnchanged()
    {
        DesiredState state = DesiredStateComputer.Compute(Input(DeadlineKind.Soft, true), Deadline.Plus(Duration.FromHours(1)));

        state.Collaborators.Should().Contain(c => c.Username == "IF_S" && c.Permission == CollaboratorPermission.Write);
        state.Collaborators.Should().Contain(c => c.Username == "IF_T" && c.Permission == CollaboratorPermission.Write);
    }

    [Fact]
    public void StudentOwnedFork_DoesNotTryToManageTheOwnerAsACollaborator()
    {
        ReconciliationInput input = Input(DeadlineKind.None, false) with
        {
            Acceptances = [new AcceptanceInput("IF_S", "IF_S", "algo-a1-if_s")]
        };

        DesiredState state = DesiredStateComputer.Compute(input, Deadline);

        state.Collaborators.Should().NotContain(c => c.Username == "IF_S");
        state.Collaborators.Should().Contain(c => c.Username == "IF_T" && c.Permission == CollaboratorPermission.Write);
    }

    [Fact]
    public void Computation_IsDeterministic_ForFixedInputs()
    {
        ReconciliationInput input = Input(DeadlineKind.Hard, true);
        Instant now = Deadline.Plus(Duration.FromHours(2));

        DesiredStateComputer.Compute(input, now).Should().BeEquivalentTo(DesiredStateComputer.Compute(input, now));
    }
}
