using NodaTime;
using NodaTime.Text;

namespace LeoClassroom.Cli;

// Dates are typed and shown in the school's time zone, like in the web app, and sent as UTC instants.
public static class SchoolTime
{
    private static readonly DateTimeZone Zone = DateTimeZoneProviders.Tzdb["Europe/Vienna"];

    private static readonly LocalDateTimePattern Pattern =
        LocalDateTimePattern.CreateWithInvariantCulture("yyyy-MM-dd HH:mm");

    public static string Parse(string text)
    {
        ParseResult<LocalDateTime> parsed = Pattern.Parse(text.Trim());

        return parsed.Success
            ? InstantPattern.ExtendedIso.Format(parsed.Value.InZoneLeniently(Zone).ToInstant())
            : throw new CliException($"\"{text}\" is not a date. Write it like \"2026-12-24 23:59\".");
    }

    public static string Show(string? instant)
    {
        if (string.IsNullOrEmpty(instant))
        {
            return "-";
        }

        ParseResult<Instant> parsed = InstantPattern.ExtendedIso.Parse(instant);

        return parsed.Success ? Pattern.Format(parsed.Value.InZone(Zone).LocalDateTime) : instant;
    }

    public static bool IsPast(string instant)
    {
        ParseResult<Instant> parsed = InstantPattern.ExtendedIso.Parse(instant);

        return parsed.Success && parsed.Value <= SystemClock.Instance.GetCurrentInstant();
    }
}
