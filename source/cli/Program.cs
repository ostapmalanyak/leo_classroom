using System.ComponentModel;
using System.Diagnostics;
using LeoClassroom.Cli;

// Uploading a starter or collecting a download can take longer than the default 100 seconds.
using var http = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
var cache = new TokenCache(TokenCache.DefaultPath());

Terminal.Setup();
int exitCode = await RunSafelyAsync();
if (DoubleClick.Detected())
{
    DoubleClick.WaitForKey();
}
Terminal.Restore();

return exitCode;

async Task<int> RunSafelyAsync()
{
    try
    {
        await RunAsync();

        return 0;
    }
    catch (CliException ex)
    {
        Ui.Error(ex.Message);
    }
    catch (HttpRequestException ex)
    {
        Ui.Error($"Could not reach the server: {ex.Message}");
    }
    catch (TaskCanceledException)
    {
        Ui.Error("The server took too long to answer.");
    }
    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
    {
        Ui.Error(ex.Message);
    }

    return 1;
}

async Task RunAsync()
{
    if (args.Length == 0 || args[0] is "help" or "--help" or "-h")
    {
        ShowHelp(string.Join(' ', args.Skip(1)));

        return;
    }
    if (args.Contains("--help") || args.Contains("-h"))
    {
        ShowHelp(string.Join(' ', args.TakeWhile(word => !word.StartsWith('-')).Take(2)));

        return;
    }

    switch (args[0])
    {
        case "login":
            string server = new Args("<server>", args.Skip(1)).Next()
                            ?? cache.Read()?.Server
                            ?? Ui.Ask("Address of LEO Classroom, like http://localhost");
            cache.Write(await LoginAsync(server));
            Ui.Done("You are logged in.");

            return;
        case "logout":
            cache.Clear();
            Ui.Done("You are logged out of leoclassroom. Your browser stays logged in.");

            return;
    }

    string name = string.Join(' ', args.Take(2));
    if (Commands.All.FirstOrDefault(command => command.Name == name) is not { } command)
    {
        if (Commands.All.Any(candidate => candidate.Name.StartsWith($"{args[0]} ", StringComparison.Ordinal)))
        {
            ShowHelp(args[0]);
        }

        throw new CliException($"There is no command \"{name}\". Run leoclassroom help to see all of them.");
    }

    // parsed before the login, so a typing mistake does not open a browser first
    var commandArgs = new Args(command.Usage, args.Skip(2));
    Session session = cache.Read()
                      ?? throw new CliException("Log in first: leoclassroom login <address of LEO Classroom>");
    if (!session.IsValid(DateTimeOffset.UtcNow))
    {
        // the implicit flow has no refresh token; with the browser still logged in this takes no typing
        Ui.Note("Your login has expired.");
        session = await LoginAsync(session.Server);
        cache.Write(session);
    }

    await command.RunAsync(new BackendClient(http, session), commandArgs);
}

Task<Session> LoginAsync(string server) => new BrowserLogin(http, OpenBrowser).LoginAsync(server);

static void OpenBrowser(string url)
{
    Ui.Step("Log in in your browser. If it does not open by itself, open this address:");
    Ui.Link(url);
    Ui.Line();
    try
    {
        // picks the desktop's own way to open an address on Windows, macOS and Linux
        using Process? browser = Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
    }
    catch (Exception ex) when (ex is Win32Exception or PlatformNotSupportedException)
    {
        // no desktop here: the address is already on the screen
    }
}

static void ShowHelp(string topic)
{
    Command[] shown =
    [
        .. Commands.All.Where(command => topic.Length == 0 || command.Name == topic
                                         || command.Name.StartsWith($"{topic} ", StringComparison.Ordinal))
    ];
    if (shown.Length == 0)
    {
        throw new CliException($"There is no command \"{topic}\". Run leoclassroom help to see all of them.");
    }
    if (shown.Length == 1)
    {
        Ui.Heading(shown[0].Summary);
        Ui.Line();
        Ui.Entry($"leoclassroom {shown[0].Name}", shown[0].Usage.Length > 0 ? $" {shown[0].Usage}" : "", 0);
        Ui.Line();
        Ui.Note("Leave out a <value> to be asked for it. Dates look like \"2026-12-24 23:59\".");
        Ui.Note("A long text can come from a file: --description @task.md");

        return;
    }

    List<(string Group, string Name, string Summary)> lines =
        [.. shown.Select(command => (GroupOf(command.Name), command.Name, command.Summary))];
    if (topic.Length == 0)
    {
        Ui.Heading("leoclassroom: LEO Classroom for teachers");
        lines.InsertRange(0, [
            ("Getting started", "login <address>", "Log in with your browser"),
            ("Getting started", "logout", "Log out")
        ]);
    }

    int width = lines.Max(line => line.Name.Length) + 3;
    foreach (IGrouping<string, (string Group, string Name, string Summary)> group in lines.GroupBy(line => line.Group))
    {
        Ui.Line();
        Ui.Heading(group.Key);
        foreach ((_, string name, string summary) in group)
        {
            Ui.Entry(name, summary, width);
        }
    }
    Ui.Line();
    Ui.Note("leoclassroom help <command> shows what a command takes.");
}

static string GroupOf(string command) => command.Split(' ')[0] switch
{
    "course" => "Courses",
    "assign" => "Assignments",
    "roster" => "Rosters",
    "lesson" => "Lessons",
    "repo" => "Repositories",
    "me" => "Your account",
    var other => other
};
