using System.Text.Json.Nodes;

namespace LeoClassroom.Cli;

public static class RosterCommands
{
    public static readonly Command[] All =
    [
        new("roster list", "", "All rosters", ListAsync),
        new("roster show", "<roster>", "The students on a roster", ShowAsync),
        new("roster create", "[--name <text>]", "Create a roster of your own", CreateAsync),
        new("roster rename", "<roster> [--name <text>]", "Rename one of your rosters", RenameAsync),
        new("roster delete", "<roster> [--yes]", "Delete one of your rosters", DeleteAsync),
        new("roster add-student", "<roster> <student>", "Add a student by name or number", AddStudentAsync),
        new("roster remove-student", "<roster> <student> [--yes]", "Remove a student", RemoveStudentAsync)
    ];

    private static async Task ListAsync(BackendClient api, Args args) =>
        Ui.Table(["ID", "Name", "Students", "Yours"],
                 (await api.ListAsync("/api/rosters")).Select(roster => new[]
                 {
                     roster.Id(), roster.Text("name"), roster.Text("memberCount"), roster.YesNo("isOwner")
                 }));

    private static async Task ShowAsync(BackendClient api, Args args)
    {
        JsonNode roster = await Lookup.RosterAsync(api, args.Next());
        Ui.Heading(roster.Text("name"));
        Lookup.ShowPeople(await api.ListAsync($"/api/rosters/{roster.Id()}/members"));
    }

    private static async Task CreateAsync(BackendClient api, Args args)
    {
        string name = args.Option("--name") ?? Ui.Ask("Name");
        JsonNode? roster = await api.SendAsync(HttpMethod.Post, "/api/rosters", new JsonObject { ["name"] = name });
        Ui.Done($"Created roster {roster?.Id()}: {name}");
    }

    private static async Task RenameAsync(BackendClient api, Args args)
    {
        JsonNode roster = await Lookup.RosterAsync(api, args.Next());
        string name = args.Option("--name") ?? Ui.Ask($"New name (now \"{roster.Text("name")}\")");
        await api.SendAsync(HttpMethod.Put, $"/api/rosters/{roster.Id()}", new JsonObject { ["name"] = name });
        Ui.Done("Saved.");
    }

    private static async Task DeleteAsync(BackendClient api, Args args)
    {
        JsonNode roster = await Lookup.RosterAsync(api, args.Next());
        Ui.Confirm($"Delete the roster \"{roster.Text("name")}\"? This cannot be undone.", args);
        await api.SendAsync(HttpMethod.Delete, $"/api/rosters/{roster.Id()}");
        Ui.Done("Deleted.");
    }

    private static async Task AddStudentAsync(BackendClient api, Args args)
    {
        JsonNode roster = await Lookup.RosterAsync(api, args.Next());
        JsonNode student = await Lookup.PersonAsync(api, "student", "/api/users/search?role=Student", args.Next());
        await api.SendAsync(HttpMethod.Post, $"/api/rosters/{roster.Id()}/members/{student.Id()}");
        Ui.Done($"Added {Lookup.DescribePerson(student)} to {roster.Text("name")}.");
    }

    private static async Task RemoveStudentAsync(BackendClient api, Args args)
    {
        JsonNode roster = await Lookup.RosterAsync(api, args.Next());
        JsonNode student = Lookup.Member("student", await api.ListAsync($"/api/rosters/{roster.Id()}/members"),
                                         args.Next());
        Ui.Confirm($"Remove {Lookup.DescribePerson(student)} from {roster.Text("name")}?", args);
        await api.SendAsync(HttpMethod.Delete, $"/api/rosters/{roster.Id()}/members/{student.Id()}");
        Ui.Done("Removed.");
    }
}

public static class LessonCommands
{
    public static readonly Command[] All =
    [
        new("lesson list", "<course>", "The lessons of a course", ListAsync),
        new("lesson show", "<course> <lesson>", "A lesson with everyone's participation", ShowAsync),
        new("lesson create", "<course> [--title <text>] [--date <date>] [--notes <text>]", "Add a lesson",
            CreateAsync),
        new("lesson edit", "<course> <lesson> [--title <text>] [--date <date>] [--notes <text>]", "Change a lesson",
            EditAsync),
        new("lesson rate", "<course> <lesson> <student> [--up <count>] [--down <count>] [--remark <text>]",
            "Set a student's thumbs up, thumbs down and remark", RateAsync),
        new("lesson totals", "<course>", "Participation added up over all lessons", TotalsAsync)
    ];

    private static async Task ListAsync(BackendClient api, Args args)
    {
        JsonNode course = await Lookup.CourseAsync(api, args.Next());
        Ui.Table(["ID", "Date", "Title"],
                 (await api.ListAsync($"/api/courses/{course.Id()}/lessons")).Select(lesson => new[]
                 {
                     lesson.Id(), SchoolTime.Show(lesson.Text("heldAt")), lesson.Text("title")
                 }));
    }

    private static async Task ShowAsync(BackendClient api, Args args)
    {
        (JsonNode lesson, string path) = await LessonAsync(api, args);
        Lookup.Show(("Title", lesson.Text("title")), ("Date", SchoolTime.Show(lesson.Text("heldAt"))),
                    ("Notes", lesson.Text("notes")));
        Ui.Line();
        ShowParticipation(await api.ListAsync($"{path}/participants"));
    }

    private static async Task CreateAsync(BackendClient api, Args args)
    {
        JsonNode course = await Lookup.CourseAsync(api, args.Next());
        JsonNode? lesson = await api.SendAsync(HttpMethod.Post, $"/api/courses/{course.Id()}/lessons", new JsonObject
        {
            ["title"] = args.Option("--title") ?? Ui.Ask("Title"),
            ["heldAt"] = SchoolTime.Parse(args.Option("--date") ?? Ui.Ask("Date, like 2026-12-24 08:00")),
            ["notes"] = args.Text("--notes").NullIfBlank()
        });
        Ui.Done($"Created lesson {lesson?.Id()}.");
    }

    private static async Task EditAsync(BackendClient api, Args args)
    {
        (JsonNode lesson, string path) = await LessonAsync(api, args);
        if (!args.HasOptions)
        {
            throw new CliException("Say what to change with --title, --date or --notes.");
        }

        await api.SendAsync(HttpMethod.Put, path, new JsonObject
        {
            ["title"] = args.Option("--title") ?? lesson.Text("title"),
            ["heldAt"] = args.Option("--date") is { } date ? SchoolTime.Parse(date) : lesson.Text("heldAt"),
            ["notes"] = (args.Text("--notes") ?? lesson.Text("notes")).NullIfBlank()
        });
        Ui.Done("Saved.");
    }

    private static async Task RateAsync(BackendClient api, Args args)
    {
        (_, string path) = await LessonAsync(api, args);
        JsonNode student = Ui.Pick("student", await api.ListAsync($"{path}/participants"), args.Next(),
                                   participant => participant.Text("studentNumber"), Lookup.DescribePerson);
        if (!args.HasOptions)
        {
            throw new CliException("Say what to set with --up, --down or --remark.");
        }

        await api.SendAsync(HttpMethod.Put, $"{path}/students/{student.Text("studentId")}", new JsonObject
        {
            ["thumbsUpCount"] = args.Number("--up") ?? student["thumbsUpCount"]?.GetValue<int>() ?? 0,
            ["thumbsDownCount"] = args.Number("--down") ?? student["thumbsDownCount"]?.GetValue<int>() ?? 0,
            ["remark"] = (args.Text("--remark") ?? student.Text("remark")).NullIfBlank()
        });
        Ui.Done("Saved.");
    }

    private static async Task TotalsAsync(BackendClient api, Args args)
    {
        JsonNode course = await Lookup.CourseAsync(api, args.Next());
        ShowParticipation(await api.ListAsync($"/api/courses/{course.Id()}/lessons/participants"));
    }

    private static async Task<(JsonNode Lesson, string Path)> LessonAsync(BackendClient api, Args args)
    {
        JsonNode course = await Lookup.CourseAsync(api, args.Next());
        string lessons = $"/api/courses/{course.Id()}/lessons";
        JsonNode lesson = Ui.Pick("lesson", await api.ListAsync(lessons), args.Next(), Lookup.Id,
                                  item => $"{SchoolTime.Show(item.Text("heldAt"))} {item.Text("title")}");

        return (lesson, $"{lessons}/{lesson.Id()}");
    }

    private static void ShowParticipation(IEnumerable<JsonNode> participants) =>
        Ui.Table(["Student", "Name", "Up", "Down", "Remark"],
                 participants.Select(participant => new[]
                 {
                     participant.Text("studentNumber"),
                     $"{participant.Text("lastName")} {participant.Text("firstName")}",
                     participant.Text("thumbsUpCount"), participant.Text("thumbsDownCount"),
                     participant.Text("remark")
                 }));
}

public static class RepositoryCommands
{
    public static readonly Command[] All =
    [
        new("repo list", "", "Your repositories and the starting points of your assignments", ListAsync),
        new("repo keep", "<repository>", "Keep a starting point for another year", KeepAsync),
        new("repo delete", "<repository> [--yes]", "Delete a repository", DeleteAsync)
    ];

    private static async Task ListAsync(BackendClient api, Args args) =>
        Ui.Table(["Repository", "Private", "Deleted on", "Address"],
                 (await api.ListAsync("/api/my-repos")).Select(repository => new[]
                 {
                     repository.Text("fullName"), repository.YesNo("isPrivate"),
                     SchoolTime.Show(repository["starter"]?.Text("deleteOn")), repository.Text("htmlUrl")
                 }));

    private static async Task KeepAsync(BackendClient api, Args args)
    {
        (_, string path) = await RepositoryAsync(api, args);
        JsonNode? kept = await api.SendAsync(HttpMethod.Post, $"{path}/extend");
        Ui.Done($"It is now kept until {SchoolTime.Show(kept?.Text("deleteOn"))}.");
    }

    private static async Task DeleteAsync(BackendClient api, Args args)
    {
        (JsonNode repository, string path) = await RepositoryAsync(api, args);
        Ui.Confirm($"Delete {repository.Text("fullName")} with its whole history? This cannot be undone.", args);
        await api.SendAsync(HttpMethod.Delete, path);
        Ui.Done("Deleted.");
    }

    private static async Task<(JsonNode Repository, string Path)> RepositoryAsync(BackendClient api, Args args)
    {
        JsonNode repository = Ui.Pick("repository", await api.ListAsync("/api/my-repos"), args.Next(),
                                      item => item.Text("fullName"), item => item.Text("fullName"));

        return (repository, $"/api/my-repos/{Uri.EscapeDataString(repository.Text("owner"))}"
                            + $"/{Uri.EscapeDataString(repository.Text("name"))}");
    }
}

public static class AccountCommands
{
    public static readonly Command[] All =
    [
        new("account show", "", "Who you are logged in as, and where", ShowAsync),
        new("account git-password", "[--yes]", "Create a new git password. The old one stops working",
            GitPasswordAsync)
    ];

    private static async Task ShowAsync(BackendClient api, Args args)
    {
        JsonNode me = await api.GetAsync("/api/me");
        JsonNode git = await api.GetAsync("/api/me/git-setup");
        Lookup.Show(("Server", api.Server), ("Account", me.Text("studentId")),
                    ("Roles", string.Join(", ", (me["roles"] as JsonArray ?? []).Select(role => role?.ToString()))),
                    ("git set up", git.Is("configured") || git.Is("authorized") ? "yes" : "no"));
    }

    private static async Task GitPasswordAsync(BackendClient api, Args args)
    {
        JsonNode me = await api.GetAsync("/api/me");
        if (!me.Is("gitCredentialManaged"))
        {
            throw new CliException("git uses your school password here, so there is no separate one to create.");
        }

        Ui.Confirm("Create a new git password? The current one stops working.", args);
        JsonNode? issued = await api.SendAsync(HttpMethod.Post, "/api/me/git-credential/reset");
        Lookup.Show(("User name", issued?.Text("username")), ("Password", issued?.Text("password")));
        Ui.Note("This is the only time it is shown.");
    }
}
