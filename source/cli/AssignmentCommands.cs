using System.Text.Json.Nodes;

namespace LeoClassroom.Cli;

public static class AssignmentCommands
{
    private const int ShownFiles = 20;

    private const string TextOptions =
        "[--title <text>] [--description <text>] [--hints <text>] [--deadline <date|none>] "
        + "[--deadline-kind <soft|hard>] [--publish <now|later|date>]";

    public static readonly Command[] All =
    [
        new("assignment list", "<course>", "The assignments of a course", ListAsync),
        new("assignment show", "<assignment>", "Everything set on an assignment", ShowAsync),
        new("assignment create",
            "[--course <course>] " + TextOptions + " [--folder <path>] [--zip <file>] [--repo <url>] "
            + "[--as <copy|fork|download>] [--readme <text>] [--yes]",
            "Create an assignment, with a folder, ZIP or repository as the starting point", CreateAsync),
        new("assignment edit", "<assignment> " + TextOptions + " [--readme <text>]", "Change an assignment",
            EditAsync),
        new("assignment publish", "<assignment> [--yes]", "Show a hidden assignment to the students", PublishAsync),
        new("assignment share", "<assignment> <course>...", "Copy an assignment into other courses", ShareAsync),
        new("assignment delete", "<assignment> [--yes]", "Delete an assignment and its repositories", DeleteAsync),
        new("assignment link", "<assignment>", "The link students accept the assignment with", LinkAsync),
        new("assignment submissions", "<assignment>", "Who accepted, and what they pushed", SubmissionsAsync),
        new("assignment commits", "<assignment> <student>", "The commits of one student", CommitsAsync),
        new("assignment feedback", "<assignment> <student>", "Open the feedback pull request of one student",
            FeedbackAsync),
        new("assignment download", "<assignment> [--state <deadline|now>] [--output <file>]",
            "Download all submissions as one ZIP", DownloadAsync)
    ];

    private static async Task ListAsync(BackendClient api, Args args)
    {
        JsonNode course = await Lookup.CourseAsync(api, args.Next());
        Ui.Table(["ID", "Title", "Deadline", "Kind", "Visible"],
                 (await api.ListAsync($"/api/assignments/course/{course.Id()}")).Select(assignment => new[]
                 {
                     assignment.Id(), assignment.Text("title"), SchoolTime.Show(assignment.Text("deadline")),
                     assignment.Text("deadlineKind"), DescribeVisibility(assignment)
                 }));
    }

    private static async Task ShowAsync(BackendClient api, Args args)
    {
        JsonNode assignment = await Lookup.AssignmentAsync(api, args.Next());
        Lookup.Show(("ID", assignment.Id()), ("Title", assignment.Text("title")),
                    ("Deadline", SchoolTime.Show(assignment.Text("deadline"))),
                    ("Deadline kind", assignment.Text("deadlineKind")),
                    ("Visible", DescribeVisibility(assignment)),
                    ("Starting point", assignment.Text("starterSourceKind")),
                    ("Repository", assignment.Text("starterRepoUrl").NullIfBlank()
                                   ?? assignment.Text("starterTemplateRepoUrl")));
        foreach ((string label, string key) in new[]
                 {
                     ("Description", "description"), ("Hints", "hintsInstructions"), ("README", "readmeMarkdown")
                 })
        {
            if (assignment.Text(key) is { Length: > 0 } text)
            {
                Ui.Line();
                Ui.Heading(label);
                Ui.Line(text);
            }
        }
    }

    private static async Task CreateAsync(BackendClient api, Args args)
    {
        JsonNode course = await Lookup.CourseAsync(api, args.Option("--course"));
        var body = new JsonObject
        {
            ["courseId"] = course["id"]?.DeepClone(),
            ["title"] = args.Option("--title") ?? Ui.Ask("Title"),
            ["description"] = args.Text("--description") ?? Ui.AskIfInteractive("Description (empty for none)"),
            ["hintsInstructions"] = args.Text("--hints"),
            ["deadline"] = null,
            ["deadlineKind"] = "None",
            ["hardDeadlineRevokesRead"] = false,
            ["starterSourceKind"] = "DescriptionOnly",
            ["starterRepoUrl"] = null,
            ["readmeMarkdown"] = args.Text("--readme"),
            ["autoDeleteEnabled"] = false,
            ["autoDeleteOn"] = null,
            ["downloadSnapshotMode"] = "Head",
            ["isPublished"] = true,
            ["publishAt"] = null,
            ["starterArchiveUploadId"] = null
        };
        ApplyDeadline(body, args.Option("--deadline") ?? Ui.AskIfInteractive("Deadline, like 2026-12-24 23:59 (empty for none)"),
                      args.Option("--deadline-kind"));
        ApplyPublish(body, args.Option("--publish"));

        using Starter starter = await ReadStarterAsync(api, args);
        body["starterSourceKind"] = starter.Kind;
        body["starterRepoUrl"] = starter.RepositoryUrl;
        if (body["readmeMarkdown"] is not null && starter.Kind != "CopyRepo")
        {
            throw new CliException("--readme only goes with a starting point that is copied for every student.");
        }

        Ui.Line();
        Lookup.Show(("Course", course.Text("title")), ("Title", body.Text("title")),
                    ("Deadline", DescribeDeadline(body)), ("Visible", DescribeVisibility(body)),
                    ("Starting point", starter.Description));
        Ui.Confirm("Create this assignment?", args);

        if (starter.Zip is { } zip)
        {
            JsonNode upload = await Ui.BusyAsync("Uploading the files", () =>
                api.UploadAsync("/api/assignments/archive-preview", "archive", zip, "starter.zip"));
            body["starterArchiveUploadId"] = upload["uploadId"]?.DeepClone();
        }
        JsonNode created = await Ui.BusyAsync("Creating the assignment", () =>
                               api.SendAsync(HttpMethod.Post, "/api/assignments", body))
                           ?? throw new CliException("The server sent an empty answer.");
        Ui.Done($"Created assignment {created.Id()}.");
        await ShowLinkAsync(api, created);
    }

    private static async Task EditAsync(BackendClient api, Args args)
    {
        JsonNode current = await Lookup.AssignmentAsync(api, args.Next());
        if (!args.HasOptions)
        {
            throw new CliException("Say what to change, for example: "
                                   + $"leo-cli assignment edit {current.Id()} --deadline \"2026-12-24 23:59\"");
        }

        // The update replaces every field, so it starts from what is stored.
        var body = new JsonObject();
        foreach (string key in new[]
                 {
                     "title", "description", "hintsInstructions", "deadline", "deadlineKind", "hardDeadlineRevokesRead",
                     "starterSourceKind", "starterRepoUrl", "readmeMarkdown", "autoDeleteEnabled", "autoDeleteOn",
                     "downloadSnapshotMode", "isPublished", "publishAt"
                 })
        {
            body[key] = current[key]?.DeepClone();
        }

        foreach ((string option, string key) in new[]
                 {
                     ("--title", "title"), ("--description", "description"), ("--hints", "hintsInstructions"),
                     ("--readme", "readmeMarkdown")
                 })
        {
            if (args.Text(option) is { } text)
            {
                body[key] = text.NullIfBlank();
            }
        }
        if (args.Has("--deadline") || args.Has("--deadline-kind"))
        {
            ApplyDeadline(body, args.Option("--deadline"), args.Option("--deadline-kind"));
        }
        if (args.Option("--publish") is { } publish)
        {
            if (IsVisible(current))
            {
                throw new CliException("Students can already see this assignment, so it cannot be hidden again.");
            }
            ApplyPublish(body, publish);
        }
        else if (IsVisible(current))
        {
            // a publish date that has passed counts as published, and the server refuses past dates
            ApplyPublish(body, "now");
        }

        await api.SendAsync(HttpMethod.Put, $"/api/assignments/{current.Id()}", body);
        Ui.Done("Saved.");
    }

    private static async Task PublishAsync(BackendClient api, Args args)
    {
        JsonNode assignment = await Lookup.AssignmentAsync(api, args.Next());
        Ui.Confirm($"Show \"{assignment.Text("title")}\" to the students now? It cannot be hidden again.", args);
        await api.SendAsync(HttpMethod.Post, $"/api/assignments/{assignment.Id()}/publish");
        Ui.Done("Students can see it now.");
        await ShowLinkAsync(api, assignment);
    }

    private static async Task ShareAsync(BackendClient api, Args args)
    {
        JsonNode assignment = await Lookup.AssignmentAsync(api, args.Next());
        var courseIds = new JsonArray();
        var titles = new List<string>();
        string? wanted = args.Next();
        do
        {
            JsonNode course = await Lookup.CourseAsync(api, wanted);
            courseIds.Add(course["id"]?.DeepClone());
            titles.Add(course.Text("title"));
            wanted = args.Next();
        }
        while (wanted is not null);

        await api.SendAsync(HttpMethod.Post, $"/api/assignments/{assignment.Id()}/share",
                            new JsonObject { ["courseIds"] = courseIds });
        Ui.Done($"Copied \"{assignment.Text("title")}\" into {string.Join(", ", titles)}.");
    }

    private static async Task DeleteAsync(BackendClient api, Args args)
    {
        JsonNode assignment = await Lookup.AssignmentAsync(api, args.Next());
        Ui.Confirm($"Delete \"{assignment.Text("title")}\" and every student's repository for it? "
                   + "This cannot be undone.", args);
        await api.SendAsync(HttpMethod.Delete, $"/api/assignments/{assignment.Id()}");
        Ui.Done("Deleted.");
    }

    private static async Task LinkAsync(BackendClient api, Args args) =>
        await ShowLinkAsync(api, await Lookup.AssignmentAsync(api, args.Next()));

    private static async Task SubmissionsAsync(BackendClient api, Args args)
    {
        JsonNode assignment = await Lookup.AssignmentAsync(api, args.Next());
        IReadOnlyList<JsonNode> students = await api.ListAsync($"/api/assignments/{assignment.Id()}/students");
        Dictionary<string, JsonNode> commits =
            (await api.ListAsync($"/api/assignments/{assignment.Id()}/commit-summary"))
            .ToDictionary(summary => summary.Text("acceptanceId"));

        Ui.Table(["Student", "Name", "Status", "Commits", "Late", "Last push", "Feedback", "Repository"],
                 students.Select(student =>
                 {
                     JsonNode? summary = commits.GetValueOrDefault(student.Text("acceptanceId"));

                     return new[]
                     {
                         student.Text("studentNumber"), $"{student.Text("lastName")} {student.Text("firstName")}",
                         student.Text("status"), summary?.Text("commitCount").NullIfBlank() ?? "?",
                         summary?.Text("lateCommitCount").NullIfBlank() ?? "?",
                         SchoolTime.Show(student.Text("lastPushAt")), student.Text("feedbackState"),
                         student.Text("repoUrl")
                     };
                 }));
    }

    private static async Task CommitsAsync(BackendClient api, Args args)
    {
        JsonNode student = await SubmissionAsync(api, args);
        JsonNode view = await api.GetAsync($"/api/assignments/acceptances/{student.Text("acceptanceId")}/analytics");
        Lookup.Show(("Commits", view.Text("commitCount")), ("Pushes", view.Text("pushCount")),
                    ("Active days", view.Text("activeDayCount")),
                    ("First push", SchoolTime.Show(view.Text("firstPushAt"))),
                    ("Last push", SchoolTime.Show(view.Text("lastPushAt"))));
        foreach (JsonNode commit in (view["commits"] as JsonArray ?? []).OfType<JsonNode>())
        {
            string sha = commit.Text("sha");
            Ui.Line();
            Ui.Commit(sha[..Math.Min(8, sha.Length)], SchoolTime.Show(commit.Text("at")), commit.Is("late"),
                      commit.Text("message"));
            foreach (JsonNode file in (commit["files"] as JsonArray ?? []).OfType<JsonNode>())
            {
                Ui.ChangedFile(file.Text("status"), file.Text("path"));
            }
        }
    }

    private static async Task FeedbackAsync(BackendClient api, Args args)
    {
        JsonNode student = await SubmissionAsync(api, args);
        JsonNode? pull = await api.SendAsync(
            HttpMethod.Post, $"/api/assignments/acceptances/{student.Text("acceptanceId")}/feedback-pr");
        Ui.Done($"Write the feedback for {Lookup.DescribePerson(student)} here:");
        Ui.Link(pull?.Text("htmlUrl"));
    }

    private static async Task DownloadAsync(BackendClient api, Args args)
    {
        JsonNode assignment = await Lookup.AssignmentAsync(api, args.Next());
        string? mode = args.Option("--state") switch
        {
            null => null,
            "deadline" => "Deadline",
            "now" => "Head",
            _ => throw new CliException("--state takes deadline or now.")
        };
        RefuseExisting(args.Option("--output"));
        string downloads = $"/api/assignments/{assignment.Id()}/download";
        JsonNode? started = await api.SendAsync(HttpMethod.Post, downloads, new JsonObject { ["mode"] = mode });

        JsonNode job = await Ui.BusyAsync("Collecting the repositories", async () =>
        {
            JsonNode state = await api.GetAsync($"{downloads}/{started?.Id()}");
            while (state.Text("status") is "Pending" or "Running")
            {
                await Task.Delay(TimeSpan.FromSeconds(2));
                state = await api.GetAsync($"{downloads}/{started?.Id()}");
            }

            return state;
        });
        if (job.Text("status") != "Ready")
        {
            throw new CliException(job.Text("error").NullIfBlank() ?? "The server could not collect the repositories.");
        }

        // the server's name for the file is only a suggestion and must not lead out of the current folder
        string output = args.Option("--output")
                        ?? Path.GetFileName(Ui.OneLine(job.Text("fileName"))).NullIfBlank()
                        ?? $"assignment-{assignment.Id()}.zip";
        RefuseExisting(output);

        string unfinished = $"{output}.part";
        await using (FileStream file = File.Create(unfinished))
        {
            await Ui.BusyAsync("Downloading", () => api.DownloadAsync($"{downloads}/{started?.Id()}/artifact", file));
        }
        File.Move(unfinished, output);
        Ui.Done($"Saved {Path.GetFullPath(output)}");
        if (job.Text("notes") is { Length: > 0 } notes)
        {
            Ui.Note(notes);
        }
    }

    private static void RefuseExisting(string? output)
    {
        if (Path.Exists(output))
        {
            throw new CliException($"{output} already exists. Choose another name with --output.");
        }
    }

    private static async Task<JsonNode> SubmissionAsync(BackendClient api, Args args)
    {
        JsonNode assignment = await Lookup.AssignmentAsync(api, args.Next());

        return Ui.Pick("student", await api.ListAsync($"/api/assignments/{assignment.Id()}/students"), args.Next(),
                       student => student.Text("studentNumber"), Lookup.DescribePerson);
    }

    private static async Task ShowLinkAsync(BackendClient api, JsonNode assignment)
    {
        JsonNode link = await api.GetAsync($"/api/assignments/{assignment.Id()}/accept-link");
        Ui.Field("Link for the students", link.Text("acceptLink"), 23);
    }

    private static async Task<Starter> ReadStarterAsync(BackendClient api, Args args)
    {
        string? folder = args.Option("--folder");
        string? zip = args.Option("--zip");
        string? repository = args.Option("--repo");
        if (new[] { folder, zip, repository }.Count(source => source is not null) > 1)
        {
            throw new CliException("Choose one of --folder, --zip and --repo.");
        }
        if (folder is null && zip is null && repository is null)
        {
            folder = Ui.AskIfInteractive("Folder with the starting files, \".\" for this one (empty for none)");
        }

        string kind = args.Option("--as") switch
        {
            null or "copy" => "CopyRepo",
            "fork" => "ForkOwnRepo",
            "download" when repository is null => "Archive",
            "download" => throw new CliException("--as download needs --folder or --zip."),
            _ => throw new CliException("--as takes copy, fork or download.")
        };

        if (repository is not null)
        {
            JsonNode? preview = await Ui.BusyAsync("Looking at the repository", () =>
                api.SendAsync(HttpMethod.Post, "/api/assignments/repo-preview", new JsonObject { ["url"] = repository }));

            return new Starter(kind, $"{preview?.Text("fullName")} ({preview?.Text("files")} files)", repository);
        }
        if (zip is not null)
        {
            FileStream file = File.Exists(zip)
                ? File.OpenRead(zip)
                : throw new CliException($"There is no file \"{zip}\".");

            return CheckSize(new Starter(kind, Path.GetFileName(zip), Zip: file));
        }
        if (folder is null)
        {
            return args.Has("--as")
                ? throw new CliException("--as needs --folder, --zip or --repo.")
                : new Starter("DescriptionOnly", "none");
        }

        return PackFolder(kind, folder);
    }

    private static Starter PackFolder(string kind, string folder)
    {
        if (!Directory.Exists(folder))
        {
            throw new CliException($"There is no folder \"{folder}\".");
        }

        (IReadOnlyList<string> files, bool usedGit) = StarterZip.Collect(folder);
        string count = files.Count == 1 ? "1 file" : $"{files.Count} files";
        Ui.Line();
        Ui.Heading($"Students get {count}");
        Ui.Line(string.Join('\n', files.Take(ShownFiles).Select(file => $"  {Ui.OneLine(file)}")));
        if (files.Count > ShownFiles)
        {
            Ui.Note($"  ... and {files.Count - ShownFiles} more");
        }
        Ui.Note(usedGit
                    ? "Files listed in .gitignore are left out."
                    : "This is not a git folder, so .gitignore is not used: every file in it is handed out.");

        string temporary = Path.Combine(Path.GetTempPath(), $"leo-{Guid.NewGuid():N}.zip");
        var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 81920,
                                    FileOptions.DeleteOnClose);
        StarterZip.Write(folder, files, stream);
        stream.Position = 0;

        return CheckSize(new Starter(kind, $"{count} from {Path.GetFullPath(folder)}", Zip: stream));
    }

    private static Starter CheckSize(Starter starter)
    {
        if (starter.Zip?.Length > StarterZip.MaxUploadBytes)
        {
            starter.Dispose();
            throw new CliException("The starting files are larger than 50 MB as a ZIP. "
                                   + "Leave the big ones out, or use --repo.");
        }

        return starter;
    }

    // A null date keeps the stored one, so the kind can be changed on its own.
    private static void ApplyDeadline(JsonObject body, string? date, string? kind)
    {
        if (date is not null)
        {
            bool hadDeadline = body["deadline"] is not null;
            body["deadline"] = date == "none" ? null : SchoolTime.Parse(date);
            if (!hadDeadline || date == "none")
            {
                body["deadlineKind"] = date == "none" ? "None" : "Soft";
                body["downloadSnapshotMode"] = date == "none" ? "Head" : "Deadline";
            }
        }
        if (kind is null)
        {
            return;
        }

        if (body["deadline"] is null)
        {
            throw new CliException("--deadline-kind needs a deadline.");
        }
        body["deadlineKind"] = kind switch
        {
            "soft" => "Soft",
            "hard" => "Hard",
            _ => throw new CliException("--deadline-kind takes soft or hard.")
        };
    }

    private static void ApplyPublish(JsonObject body, string? when)
    {
        body["isPublished"] = when is null or "now";
        body["publishAt"] = when is null or "now" or "later" ? null : SchoolTime.Parse(when);
    }

    private static bool IsVisible(JsonNode assignment) =>
        assignment.Is("isPublished") || SchoolTime.IsPast(assignment.Text("publishAt"));

    private static string DescribeVisibility(JsonNode assignment) =>
        IsVisible(assignment) ? "yes"
        : assignment.Text("publishAt") is { Length: > 0 } date ? $"from {SchoolTime.Show(date)}"
        : "no";

    private static string DescribeDeadline(JsonNode assignment) =>
        assignment["deadline"] is null
            ? "none"
            : $"{SchoolTime.Show(assignment.Text("deadline"))} ({assignment.Text("deadlineKind").ToLowerInvariant()})";

    private sealed record Starter(string Kind, string Description, string? RepositoryUrl = null, FileStream? Zip = null)
        : IDisposable
    {
        public void Dispose() => Zip?.Dispose();
    }
}
