using LeoClassroom.Shared;

namespace LeoClassroom.Services.Forgejo;

public sealed record AcceptanceInput(string StudentStudentId, string RepoOwner, string RepoName);

public sealed record ReconciliationInput(
    string Org,
    IReadOnlyList<string> TeacherStudentIds,
    IReadOnlyList<AcceptanceInput> Acceptances,
    Instant? Deadline,
    DeadlineKind DeadlineKind,
    bool HardDeadlineRevokesRead,
    LocalRepo? StarterRepo = null);

public sealed record DesiredCollaborator(string RepoOwner, string RepoName, string Username,
                                         CollaboratorPermission Permission);

public sealed record DesiredState(
    string Org,
    string TeamName,
    IReadOnlyList<string> TeamMembers,
    IReadOnlyList<DesiredCollaborator> Collaborators);

public static class DesiredStateComputer
{
    public static DesiredState Compute(ReconciliationInput input, Instant now)
    {
        CollaboratorPermission studentLevel = ComputeStudentLevel(input, now);

        HashSet<(string RepoOwner, string RepoName, string Username)> seen = [];
        List<DesiredCollaborator> collaborators = [];

        foreach (AcceptanceInput acceptance in input.Acceptances)
        {
            // Owners have implicit admin access and cannot be restricted through collaborator permissions.
            if (!string.Equals(acceptance.RepoOwner, acceptance.StudentStudentId, StringComparison.OrdinalIgnoreCase))
            {
                collaborators.Add(new DesiredCollaborator(acceptance.RepoOwner, acceptance.RepoName,
                                                         acceptance.StudentStudentId, studentLevel));
                seen.Add((acceptance.RepoOwner, acceptance.RepoName, acceptance.StudentStudentId));
            }

            foreach (string teacherId in input.TeacherStudentIds)
            {
                var key = (acceptance.RepoOwner, acceptance.RepoName, teacherId);
                if (seen.Contains(key))
                {
                    continue;
                }

                collaborators.Add(new DesiredCollaborator(acceptance.RepoOwner, acceptance.RepoName, teacherId,
                                                         CollaboratorPermission.Write));
                seen.Add(key);
            }
        }

        // a starter made from a ZIP is created in the course organisation, where the teachers team sees no repository
        // of its own accord, so without this no teacher could open it
        if (input.StarterRepo is { } starter)
        {
            foreach (string teacherId in input.TeacherStudentIds)
            {
                if (seen.Add((starter.Owner, starter.Name, teacherId)))
                {
                    collaborators.Add(new DesiredCollaborator(starter.Owner, starter.Name, teacherId,
                                                             CollaboratorPermission.Write));
                }
            }
        }

        return new DesiredState(input.Org, ForgejoNaming.TeachersTeamName, input.TeacherStudentIds, collaborators);
    }

    private static CollaboratorPermission ComputeStudentLevel(ReconciliationInput input, Instant now)
    {
        if (input.DeadlineKind != DeadlineKind.Hard || input.Deadline is null || now < input.Deadline.Value)
        {
            return CollaboratorPermission.Write;
        }

        return input.HardDeadlineRevokesRead ? CollaboratorPermission.None : CollaboratorPermission.Read;
    }
}
