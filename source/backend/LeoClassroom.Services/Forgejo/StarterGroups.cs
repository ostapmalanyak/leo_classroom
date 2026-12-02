using LeoClassroom.Persistence.Repositories;
using LeoClassroom.Services.Util;

namespace LeoClassroom.Services.Forgejo;

/// <summary>
///     The assignments that seed from one starter repository
/// </summary>
/// <param name="Repo">The repository, in its normalized spelling</param>
public sealed record StarterGroup(LocalRepo Repo, IReadOnlyList<StarterUsage> Usages)
{
    public Instant? LastUsedAt => Usages.Max(u => u.LastAcceptedAt);

    public int StudentCount => Usages.Sum(u => u.AcceptanceCount);

    public bool IsTaughtByTeacher => Usages.Any(u => u.TaughtByTeacher);
}

public static class StarterGroups
{
    /// <summary>
    ///     Groups the usages by the repository they seed from. A starter outside this Forgejo has no group: the
    ///     application cannot delete it and does not track it.
    /// </summary>
    public static IReadOnlyList<StarterGroup> Build(IEnumerable<StarterUsage> usages, ForgejoSettings settings)
    {
        var groups = new Dictionary<LocalRepo, List<StarterUsage>>();
        foreach (StarterUsage usage in usages)
        {
            if (ForgejoRepoUrl.TryParseLocal(usage.StarterUrl, settings) is not { } repo)
            {
                continue;
            }

            LocalRepo key = repo.Normalized();
            if (!groups.TryGetValue(key, out List<StarterUsage>? members))
            {
                members = [];
                groups[key] = members;
            }

            members.Add(usage);
        }

        return [.. groups.Select(g => new StarterGroup(g.Key, g.Value.AsReadOnly()))];
    }
}
