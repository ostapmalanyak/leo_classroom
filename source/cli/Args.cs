using System.Text.RegularExpressions;

namespace LeoClassroom.Cli;

// The words after a command's name. The command's usage line is the only description of what it takes: "<x>" is a
// value, "--x <y>" an option with a value, a bare "--x" a switch, and "..." allows any number of values.
public sealed partial class Args
{
    private readonly Dictionary<string, string> _options = [];
    private readonly Queue<string> _values = new();

    public Args(string usage, IEnumerable<string> words)
    {
        Dictionary<string, bool> known = OptionPattern().Matches(usage)
            .ToDictionary(match => match.Groups["name"].Value, match => match.Groups["value"].Success);
        int maxValues = usage.Contains("...", StringComparison.Ordinal)
            ? int.MaxValue
            : OptionPattern().Replace(usage, string.Empty).Count(character => character == '<');

        using IEnumerator<string> word = words.GetEnumerator();
        while (word.MoveNext())
        {
            if (!word.Current.StartsWith("--", StringComparison.Ordinal))
            {
                if (_values.Count == maxValues)
                {
                    throw new CliException($"\"{word.Current}\" is one value too many. "
                                           + "Put quotes around a value that has spaces in it.");
                }
                _values.Enqueue(word.Current);
                continue;
            }

            string[] parts = word.Current.Split('=', 2);
            if (!known.TryGetValue(parts[0], out bool takesValue))
            {
                throw new CliException($"There is no option {parts[0]} here.");
            }
            if (takesValue && parts.Length == 1 && !word.MoveNext())
            {
                throw new CliException($"{parts[0]} needs a value.");
            }
            if (!takesValue && parts.Length == 2)
            {
                throw new CliException($"{parts[0]} does not take a value.");
            }
            _options[parts[0]] = !takesValue ? string.Empty : parts.Length == 2 ? parts[1] : word.Current;
        }
    }

    public bool HasOptions => _options.Count > 0;

    public string? Next() => _values.TryDequeue(out string? value) ? value : null;

    public bool Has(string option) => _options.ContainsKey(option);

    public string? Option(string option) => _options.GetValueOrDefault(option);

    // Long texts can come from a file: --description @task.md
    public string? Text(string option)
    {
        string? value = Option(option);
        if (value is null || !value.StartsWith('@'))
        {
            return value;
        }

        return File.Exists(value[1..])
            ? File.ReadAllText(value[1..])
            : throw new CliException($"There is no file \"{value[1..]}\" for {option}.");
    }

    public bool? YesNo(string option) => Option(option)?.ToLowerInvariant() switch
    {
        null => null,
        "yes" => true,
        "no" => false,
        _ => throw new CliException($"{option} takes yes or no.")
    };

    public int? Number(string option)
    {
        if (Option(option) is not { } value)
        {
            return null;
        }

        return int.TryParse(value, out int number) && number >= 0
            ? number
            : throw new CliException($"{option} takes a number.");
    }

    [GeneratedRegex("(?<name>--[a-z-]+)(?<value> <[^>]+>)?")]
    private static partial Regex OptionPattern();
}
