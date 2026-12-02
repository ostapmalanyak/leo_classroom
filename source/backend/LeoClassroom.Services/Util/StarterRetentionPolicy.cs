using LeoClassroom.Shared;

namespace LeoClassroom.Services.Util;

/// <summary>
///     When an unused starter repository is deleted. The listing, the extension and the nightly job all ask this,
///     so the date a teacher is shown is the date the job acts on.
/// </summary>
public static class StarterRetentionPolicy
{
    /// <summary>How long a starter is kept after a student last accepted an assignment that uses it</summary>
    public const int UnusedYears = 2;

    /// <summary>How far one extension pushes the deletion date</summary>
    public const int ExtensionYears = 1;

    /// <summary>The teachers are mailed once the deletion date is this close</summary>
    public static readonly Duration WarningWindow = Duration.FromDays(30);

    /// <param name="trackedSince">When the clock started; it stands in for the last use of a starter nobody used</param>
    /// <param name="lastUsedAt">When a student last accepted an assignment seeded from it</param>
    /// <param name="extendedUntil">A date a teacher extended it to</param>
    public static Instant DeleteOn(Instant trackedSince, Instant? lastUsedAt, Instant? extendedUntil)
    {
        Instant start = lastUsedAt is { } used && used > trackedSince ? used : trackedSince;
        Instant computed = PlusYears(start, UnusedYears);

        return extendedUntil is { } extended && extended > computed ? extended : computed;
    }

    /// <summary>
    ///     The date after one more extension. Repeated extensions add up, but never past what a starter used
    ///     today would get plus one extension, so a burst of clicks cannot keep a repository for a decade.
    /// </summary>
    public static Instant Extend(Instant currentDeleteOn, Instant now)
    {
        Instant from = currentDeleteOn > now ? currentDeleteOn : now;
        Instant extended = PlusYears(from, ExtensionYears);
        Instant ceiling = PlusYears(now, UnusedYears + ExtensionYears);

        return extended < ceiling ? extended : ceiling;
    }

    /// <summary>Calendar years in the school's zone, so the date shown keeps its day of the month</summary>
    private static Instant PlusYears(Instant instant, int years) =>
        instant.InZone(Const.TimeZone).LocalDateTime.PlusYears(years).InZoneLeniently(Const.TimeZone).ToInstant();
}
