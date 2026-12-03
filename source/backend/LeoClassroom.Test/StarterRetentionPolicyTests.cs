using LeoClassroom.Services.Util;

namespace LeoClassroom.Test;

public sealed class StarterRetentionPolicyTests
{
    private static readonly Instant Tracked = Instant.FromUtc(2026, 3, 1, 10, 0);

    [Fact]
    public void DeleteOn_NeverUsed_CountsFromWhenTrackingStarted()
    {
        Instant deleteOn = StarterRetentionPolicy.DeleteOn(Tracked, null, null);

        deleteOn.Should().Be(Instant.FromUtc(2028, 3, 1, 10, 0));
    }

    [Fact]
    public void DeleteOn_UsedAfterTracking_CountsFromTheLastUse()
    {
        Instant lastUse = Instant.FromUtc(2027, 1, 15, 8, 0);

        Instant deleteOn = StarterRetentionPolicy.DeleteOn(Tracked, lastUse, null);

        deleteOn.Should().Be(Instant.FromUtc(2029, 1, 15, 8, 0));
    }

    [Fact]
    public void DeleteOn_UsedBeforeTracking_NeverDeletesSoonerThanTwoYearsAfterTracking()
    {
        // an assignment from before this feature existed must not be due the night it is deployed
        Instant lastUse = Instant.FromUtc(2020, 1, 1, 8, 0);

        Instant deleteOn = StarterRetentionPolicy.DeleteOn(Tracked, lastUse, null);

        deleteOn.Should().Be(Instant.FromUtc(2028, 3, 1, 10, 0));
    }

    [Fact]
    public void DeleteOn_LaterExtension_Wins()
    {
        Instant extended = Instant.FromUtc(2029, 6, 1, 10, 0);

        StarterRetentionPolicy.DeleteOn(Tracked, null, extended).Should().Be(extended);
    }

    [Fact]
    public void DeleteOn_ExtensionOvertakenByNewUse_IsIgnored()
    {
        Instant extended = Instant.FromUtc(2028, 6, 1, 10, 0);
        Instant lastUse = Instant.FromUtc(2027, 9, 1, 10, 0);

        StarterRetentionPolicy.DeleteOn(Tracked, lastUse, extended).Should().Be(Instant.FromUtc(2029, 9, 1, 10, 0));
    }

    [Fact]
    public void Extend_AddsOneYearToTheCurrentDate()
    {
        Instant now = Instant.FromUtc(2026, 6, 1, 10, 0);
        Instant current = Instant.FromUtc(2027, 6, 1, 10, 0);

        StarterRetentionPolicy.Extend(current, now).Should().Be(Instant.FromUtc(2028, 6, 1, 10, 0));
    }

    [Fact]
    public void Extend_RepeatedClicks_StopAtThreeYearsFromNow()
    {
        Instant now = Instant.FromUtc(2026, 6, 1, 10, 0);
        Instant current = StarterRetentionPolicy.DeleteOn(now, null, null);

        for (int i = 0; i < 5; i++)
        {
            current = StarterRetentionPolicy.Extend(current, now);
        }

        current.Should().Be(Instant.FromUtc(2029, 6, 1, 10, 0));
    }
}
