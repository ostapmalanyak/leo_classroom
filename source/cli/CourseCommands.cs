using System.Text.Json.Nodes;

namespace LeoClassroom.Cli;

public static class CourseCommands
{
    public static readonly Command[] All =
    [
        new("course list", "", "Your courses", ListAsync),
        new("course show", "<course>", "A course with its teachers and students", ShowAsync),
        new("course create", "[--title <text>] [--roster <roster>]", "Create a course for a roster", CreateAsync),
        new("course edit", "<course> [--title <text>] [--read-only <yes|no>] [--students-keep-access <yes|no>]",
            "Rename a course, or make it read-only", EditAsync),
        new("course delete", "<course> [--yes]", "Delete a course with its assignments and repositories",
            DeleteAsync),
        new("course add-student", "<course> <student>", "Add a student by name or number", AddStudentAsync),
        new("course remove-student", "<course> <student> [--yes]", "Remove a student", RemoveStudentAsync),
        new("course add-teacher", "<course> <teacher>", "Let another teacher work in the course", AddTeacherAsync),
        new("course remove-teacher", "<course> <teacher> [--yes]", "Remove another teacher", RemoveTeacherAsync)
    ];

    private static async Task ListAsync(BackendClient api, Args args) =>
        Ui.Table(["ID", "Title", "Roster", "Students", "Read-only"],
                 (await api.ListAsync("/api/courses")).Select(course => new[]
                 {
                     course.Id(), course.Text("title"), course.Text("rosterName"), course.Text("memberCount"),
                     course.YesNo("isReadOnly")
                 }));

    private static async Task ShowAsync(BackendClient api, Args args)
    {
        JsonNode course = await Lookup.CourseAsync(api, args.Next());
        JsonNode teachers = await api.GetAsync($"/api/courses/{course.Id()}/teachers");
        IReadOnlyList<JsonNode> students = await StudentsAsync(api, course);

        Lookup.Show(("ID", course.Id()), ("Title", course.Text("title")), ("Roster", course.Text("rosterName")),
                    ("Read-only", course.YesNo("isReadOnly")),
                    ("Students keep access", course.YesNo("studentsRetainAccess")),
                    ("Owner", teachers["owner"] is { } owner ? Lookup.DescribePerson(owner) : null),
                    ("Other teachers", string.Join(", ", CoTeachers(teachers).Select(Lookup.DescribePerson))));
        Ui.Line();
        Ui.Heading($"Students ({students.Count})");
        Lookup.ShowPeople(students);
    }

    private static async Task CreateAsync(BackendClient api, Args args)
    {
        string title = args.Option("--title") ?? Ui.Ask("Title");
        JsonNode roster = await Lookup.RosterAsync(api, args.Option("--roster"));
        JsonNode? course = await api.SendAsync(HttpMethod.Post, "/api/courses", new JsonObject
        {
            ["title"] = title,
            ["rosterId"] = roster["id"]?.DeepClone()
        });
        Ui.Done($"Created course {course?.Id()}: {title}");
    }

    private static async Task EditAsync(BackendClient api, Args args)
    {
        JsonNode picked = await Lookup.CourseAsync(api, args.Next());
        string? title = args.Option("--title");
        if (!args.HasOptions)
        {
            title = Ui.Ask($"New title (now \"{picked.Text("title")}\")");
        }

        await api.SendAsync(HttpMethod.Put, $"/api/courses/{picked.Id()}", new JsonObject
        {
            ["title"] = title ?? picked.Text("title"),
            ["isReadOnly"] = args.YesNo("--read-only") ?? picked.Is("isReadOnly"),
            ["studentsRetainAccess"] = args.YesNo("--students-keep-access") ?? picked.Is("studentsRetainAccess")
        });
        Ui.Done("Saved.");
    }

    private static async Task DeleteAsync(BackendClient api, Args args)
    {
        JsonNode course = await Lookup.CourseAsync(api, args.Next());
        Ui.Confirm($"Delete \"{course.Text("title")}\" with all its assignments and student repositories? "
                   + "This cannot be undone.", args);
        await api.SendAsync(HttpMethod.Delete, $"/api/courses/{course.Id()}");
        Ui.Done("Deleted.");
    }

    private static async Task AddStudentAsync(BackendClient api, Args args)
    {
        JsonNode course = await Lookup.CourseAsync(api, args.Next());
        JsonNode student = await Lookup.PersonAsync(api, "student", $"/api/courses/{course.Id()}/available-students",
                                                    args.Next());
        await api.SendAsync(HttpMethod.Post, $"/api/courses/{course.Id()}/participants", UserBody(student));
        Ui.Done($"Added {Lookup.DescribePerson(student)} to {course.Text("title")}.");
    }

    private static async Task RemoveStudentAsync(BackendClient api, Args args)
    {
        JsonNode course = await Lookup.CourseAsync(api, args.Next());
        JsonNode student = Lookup.Member("student", await StudentsAsync(api, course), args.Next());
        Ui.Confirm($"Remove {Lookup.DescribePerson(student)} from {course.Text("title")}?", args);
        await api.SendAsync(HttpMethod.Delete, $"/api/courses/{course.Id()}/participants/{student.Id()}");
        Ui.Done("Removed.");
    }

    private static async Task AddTeacherAsync(BackendClient api, Args args)
    {
        JsonNode course = await Lookup.CourseAsync(api, args.Next());
        JsonNode teacher = await Lookup.PersonAsync(api, "teacher", "/api/users/search?role=Teacher", args.Next());
        await api.SendAsync(HttpMethod.Post, $"/api/courses/{course.Id()}/teachers", UserBody(teacher));
        Ui.Done($"{Lookup.DescribePerson(teacher)} can now work in {course.Text("title")}.");
    }

    private static async Task RemoveTeacherAsync(BackendClient api, Args args)
    {
        JsonNode course = await Lookup.CourseAsync(api, args.Next());
        JsonNode teachers = await api.GetAsync($"/api/courses/{course.Id()}/teachers");
        JsonNode teacher = Lookup.Member("teacher", CoTeachers(teachers), args.Next());
        Ui.Confirm($"Remove {Lookup.DescribePerson(teacher)} from {course.Text("title")}?", args);
        await api.SendAsync(HttpMethod.Delete, $"/api/courses/{course.Id()}/teachers/{teacher.Id()}");
        Ui.Done("Removed.");
    }

    private static async Task<IReadOnlyList<JsonNode>> StudentsAsync(BackendClient api, JsonNode course)
    {
        JsonNode answer = await api.GetAsync($"/api/courses/{course.Id()}/participants");

        return [.. (answer["participants"] as JsonArray ?? []).OfType<JsonNode>()];
    }

    private static JsonNode[] CoTeachers(JsonNode teachers) =>
        [.. (teachers["coTeachers"] as JsonArray ?? []).OfType<JsonNode>()];

    private static JsonObject UserBody(JsonNode user) => new() { ["userId"] = user["id"]?.DeepClone() };
}
