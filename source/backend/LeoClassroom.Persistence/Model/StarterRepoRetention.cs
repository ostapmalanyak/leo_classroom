namespace LeoClassroom.Persistence.Model;

/// <summary>
///     The deletion clock of one Forgejo repository that assignments use as their starter
/// </summary>
/// <remarks>
///     Keyed by owner and name rather than by assignment, because copies of an assignment share one starter and
///     the clock belongs to the repository. Both are stored lower-case: Forgejo names are case-insensitive, and
///     assignments may spell the same URL differently.
/// </remarks>
public class StarterRepoRetention
{
    public long Id { get; set; }
    public required string Owner { get; set; }
    public required string Name { get; set; }

    /// <summary>
    ///     When the clock started: when the repository was first seen as a starter, or when it was last deleted
    ///     for being unused, so that a repository re-created under the same name gets its full period again
    /// </summary>
    public Instant TrackedSince { get; set; }

    /// <summary>
    ///     A deletion date a teacher pushed out by hand; it only ever counts when it is later than the computed one
    /// </summary>
    public Instant? ExtendedUntil { get; set; }
}
