namespace LeoClassroom.Cli;

// Everything written to or read from the terminal. The look follows the Forgejo the repositories live on: its
// orange for what leo-cli says and asks, its red for marks, gray for what is secondary.
//
// Text from other people goes through Clean before it is colored, never after: the colors are the only escape
// codes leo-cli writes, and nobody else's text can add one.
public static class Ui
{
    private const string Orange = "38;2;255;102;0";
    private const string Red = "38;2;212;0;0";
    private const string Green = "38;2;46;160;67";
    private const string Gray = "90";
    private const string Bold = "1";

    private static bool busy;

    private static bool Interactive => !Console.IsInputRedirected;

    private static string Check => Terminal.Unicode ? "✓" : "+";
    private static string Cross => Terminal.Unicode ? "✗" : "x";
    private static string Dot => Terminal.Unicode ? "●" : "*";
    private static string Arrow => Terminal.Unicode ? "›" : ">";
    private static string Rule => Terminal.Unicode ? "─" : "-";

    public static void Line(string text = "") => Console.WriteLine(Clean(text));

    // what a command achieved: "Saved.", "Created course 4: Web 5AHIF"
    public static void Done(string text) => Console.WriteLine($"{Paint(Green, Check)} {Clean(text)}");

    // something that takes a moment and is worth naming before it starts
    public static void Step(string text) => Console.WriteLine($"{Paint(Orange, Dot)} {Clean(text)}");

    public static void Heading(string text) => Console.WriteLine(Paint($"{Bold};{Orange}", Clean(text)));

    public static void Note(string text) => Console.WriteLine(Paint(Gray, Clean(text)));

    public static void Error(string text)
    {
        string[] lines = Clean(text).Split('\n');
        string first = $"{Paint(Red, Cross, Terminal.ErrColor)} {Paint(Red, lines[0], Terminal.ErrColor)}";
        Console.Error.WriteLine(string.Join('\n', [first, .. lines.Skip(1).Select(line => $"  {line}")]));
    }

    // Commit messages, file names and remarks come from other people. Without this, an escape sequence in one of
    // them would be carried out by the teacher's terminal.
    public static string Clean(string text) =>
        string.Concat(text.Where(character => !char.IsControl(character) || character is '\n' or '\t'));

    public static string OneLine(string text) => Clean(text.ReplaceLineEndings(" ").Replace('\t', ' '));

    // The box at the top of the help, like the header of a Forgejo page.
    public static void Banner(string title, string subtitle)
    {
        string mark = Terminal.Unicode ? "◆" : "*";
        int width = Math.Max(title.Length + 2, subtitle.Length) + 6;
        (string topLeft, string topRight, string bottomLeft, string bottomRight, string side) = Terminal.Unicode
            ? ("╭", "╮", "╰", "╯", "│")
            : ("+", "+", "+", "+", "|");
        string border = string.Concat(Enumerable.Repeat(Rule, width));

        Console.WriteLine(Paint(Orange, $"{topLeft}{border}{topRight}"));
        Console.WriteLine($"{Paint(Orange, side)}  {Paint(Red, mark)} {Paint($"{Bold};{Orange}", title)}"
                          + $"{new string(' ', width - title.Length - 4)}{Paint(Orange, side)}");
        Console.WriteLine($"{Paint(Orange, side)}    {Paint(Gray, subtitle)}"
                          + $"{new string(' ', width - subtitle.Length - 4)}{Paint(Orange, side)}");
        Console.WriteLine(Paint(Orange, $"{bottomLeft}{border}{bottomRight}"));
    }

    // One line of a list like the help: the name in orange, what it does in gray.
    public static void Entry(string name, string description, int width) =>
        Console.WriteLine($"  {Paint(Orange, Clean(name).PadRight(width))}{Paint(Gray, Clean(description))}");

    // An address on a line of its own, underlined like a link, so it is easy to find and to copy.
    public static void Link(string? url) =>
        Console.WriteLine($"  {Paint($"4;{Orange}", OneLine(string.IsNullOrWhiteSpace(url) ? "-" : url))}");

    // A commit as Forgejo lists it: the short hash in orange, the time in gray, a red label when it came late.
    public static void Commit(string sha, string when, bool late, string message) =>
        Console.WriteLine($"{Paint(Orange, OneLine(sha))}  {Paint(Gray, OneLine(when))}"
                          + $"{(late ? $"  {Paint($"{Bold};{Red}", "late")}" : string.Empty)}  {OneLine(message)}");

    public static void ChangedFile(string status, string path)
    {
        string color = status.ToLowerInvariant() switch
        {
            "added" or "a" => Green,
            "removed" or "deleted" or "d" => Red,
            _ => Gray
        };
        Console.WriteLine($"    {Paint(color, OneLine(status).PadRight(8))} {OneLine(path)}");
    }

    public static void Field(string label, string? value, int width) =>
        Console.WriteLine($"{Paint(Gray, $"{Clean(label)}:".PadRight(width))}{Label(OneLine(value ?? "-"))}");

    public static void Table(string[] header, IEnumerable<string[]> rows)
    {
        List<string[]> lines = [.. rows.Select(row => row.Select(OneLine).ToArray())];
        if (lines.Count == 0)
        {
            Note("Nothing here yet.");

            return;
        }

        int[] widths = [.. header.Select((title, column) =>
                                             Math.Max(title.Length, lines.Max(line => line[column].Length)))];
        Console.WriteLine(Paint($"{Bold};{Orange}", Join(header, widths)));
        Console.WriteLine(Paint(Gray, string.Join("  ", widths.Select(width =>
                                                                     string.Concat(Enumerable.Repeat(Rule, width))))));
        foreach (string[] line in lines)
        {
            // padded before coloring, so the escape codes do not count towards the width
            Console.WriteLine(string.Join("  ", line.Select((cell, column) =>
                                                                Label(cell) + new string(' ', widths[column] - cell.Length)))
                                    .TrimEnd());
        }
    }

    public static string Ask(string label)
    {
        string? value;
        do
        {
            value = AskOptional(label);
        }
        while (value is null);

        return value;
    }

    public static string? AskOptional(string label)
    {
        if (!Interactive)
        {
            throw new CliException($"{label} is missing.");
        }

        string value = Prompt($"{Paint(Orange, Arrow)} {Clean(label)}{Paint(Gray, ":")} ")
                       ?? throw new CliException("Nothing was changed.");

        return string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    }

    // For a value the command can do without: a script is not asked and gets the default.
    public static string? AskIfInteractive(string label) => Interactive ? AskOptional(label) : null;

    public static void Confirm(string question, Args args)
    {
        if (args.Has("--yes"))
        {
            return;
        }
        if (!Interactive)
        {
            throw new CliException($"{question} Add --yes to confirm this without being asked.");
        }

        string? answer = Prompt($"{Paint($"{Bold};{Orange}", "?")} {Clean(question)} {Paint(Gray, "(y/N)")} ");
        if (answer?.Trim().ToLowerInvariant() is not ("y" or "yes"))
        {
            throw new CliException("Nothing was changed.");
        }
    }

    // Finds the one item the teacher means, by id or by a part of its description, and asks when that is not clear.
    public static T Pick<T>(string what, IReadOnlyList<T> items, string? wanted, Func<T, string> id,
                            Func<T, string> describe)
    {
        IReadOnlyList<T> matches = wanted is null ? items : Find(items, wanted, id, describe);
        if (matches.Count == 0)
        {
            throw new CliException(wanted is null
                                       ? $"There is no {what} to choose from."
                                       : $"No {what} matches \"{wanted}\".");
        }
        if (matches.Count == 1 && wanted is not null)
        {
            return matches[0];
        }
        if (!Interactive)
        {
            string ids = string.Join('\n', matches.Select(item => $"  {id(item)}  {OneLine(describe(item))}"));
            throw new CliException($"Say which {what} you mean, by its id:\n{ids}");
        }

        int width = matches.Count.ToString().Length;
        foreach ((T item, int index) in matches.Select((item, index) => (item, index)))
        {
            Console.WriteLine($"  {Paint(Orange, (index + 1).ToString().PadLeft(width))}  {OneLine(describe(item))}");
        }
        while (true)
        {
            if (int.TryParse(Ask($"Which {what}? (1-{matches.Count})"), out int choice)
                && choice >= 1 && choice <= matches.Count)
            {
                return matches[choice - 1];
            }
        }
    }

    public static IReadOnlyList<T> Find<T>(IReadOnlyList<T> items, string wanted, Func<T, string> id,
                                           Func<T, string> describe)
    {
        T[] exact = [.. items.Where(item => id(item).Equals(wanted, StringComparison.OrdinalIgnoreCase))];
        // A plain number is always an id. Matching it against titles too could delete course "5AHIF" when there is
        // no course 5.
        if (exact.Length > 0 || wanted.All(char.IsAsciiDigit))
        {
            return exact;
        }

        string[] words = wanted.Split(' ', StringSplitOptions.RemoveEmptyEntries);

        return
        [
            .. items.Where(item => words.All(word => describe(item).Contains(
                                                 word, StringComparison.OrdinalIgnoreCase)))
        ];
    }

    // Shows a spinner on the error stream while the work runs, so a slow server does not look like a hang. Quick
    // answers show nothing, and work inside other work keeps the outer label.
    public static async Task<T> BusyAsync<T>(string label, Func<Task<T>> work)
    {
        if (busy || !Terminal.ErrColor)
        {
            return await work();
        }

        busy = true;
        using var stop = new CancellationTokenSource();
        Task spinner = SpinAsync(label, stop.Token);
        try
        {
            return await work();
        }
        finally
        {
            await stop.CancelAsync();
            await spinner;
            busy = false;
        }
    }

    public static Task BusyAsync(string label, Func<Task> work) =>
        BusyAsync(label, async () =>
        {
            await work();

            return true;
        });

    private static async Task SpinAsync(string label, CancellationToken stop)
    {
        string[] frames = Terminal.Unicode ? ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] : ["|", "/", "-", "\\"];
        bool drawn = false;
        try
        {
            await Task.Delay(TimeSpan.FromMilliseconds(150), stop);
            for (int frame = 0; ; frame++)
            {
                Console.Error.Write($"\r{Paint(Orange, frames[frame % frames.Length], true)} "
                                    + $"{Paint(Gray, $"{label}{(Terminal.Unicode ? "…" : "...")}", true)}");
                drawn = true;
                await Task.Delay(TimeSpan.FromMilliseconds(80), stop);
            }
        }
        catch (OperationCanceledException)
        {
            // the work is done
        }
        if (drawn)
        {
            Console.Error.Write("\r\e[2K");
        }
    }

    private static string? Prompt(string rendered)
    {
        Console.Write(rendered);

        return Console.ReadLine();
    }

    // Values that are a state get a color, as Forgejo shows its labels: yes and done in green, late in red.
    private static string Label(string cell) => cell.ToLowerInvariant() switch
    {
        "yes" or "accepted" or "submitted" or "open" or "visible" => Paint(Green, cell),
        "no" or "-" or "?" or "none" => Paint(Gray, cell),
        "late" or "hard" or "closed" or "deleted" => Paint(Red, cell),
        _ => cell
    };

    private static string Join(string[] cells, int[] widths) =>
        string.Join("  ", cells.Select((cell, column) => cell.PadRight(widths[column]))).TrimEnd();

    private static string Paint(string code, string text) => Paint(code, text, Terminal.OutColor);

    private static string Paint(string code, string text, bool on) =>
        on && text.Length > 0 ? $"\e[{code}m{text}\e[0m" : text;
}
