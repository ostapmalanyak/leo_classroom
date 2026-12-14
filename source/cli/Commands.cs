using System.Text.Json.Nodes;

namespace LeoClassroom.Cli;

public sealed record Command(string Name, string Usage, string Summary, Func<BackendClient, Args, Task> RunAsync);

public static class Commands
{
    public static readonly IReadOnlyList<Command> All =
    [
        .. CourseCommands.All, .. AssignmentCommands.All, .. RosterCommands.All, .. LessonCommands.All,
        .. RepositoryCommands.All, .. AccountCommands.All
    ];
}

// What several commands need: reading the answers and finding the thing a teacher named.
public static class Lookup
{
    public static string Text(this JsonNode node, string key) => node[key]?.ToString() ?? string.Empty;

    public static bool Is(this JsonNode node, string key) => node[key]?.GetValue<bool>() ?? false;

    public static string Id(this JsonNode node) => node.Text("id");

    public static string YesNo(this JsonNode node, string key) => node.Is(key) ? "yes" : "no";

    public static string? NullIfBlank(this string? text) => string.IsNullOrWhiteSpace(text) ? null : text;

    public static async Task<JsonNode> CourseAsync(BackendClient api, string? wanted) =>
        Ui.Pick("course", await api.ListAsync("/api/courses"), wanted, Id,
                course => $"{course.Text("title")} ({course.Text("rosterName")})");

    public static async Task<JsonNode> RosterAsync(BackendClient api, string? wanted) =>
        Ui.Pick("roster", await api.ListAsync("/api/rosters"), wanted, Id, roster => roster.Text("name"));

    // An assignment is named by its id. Without one, the teacher picks a course and then one of its assignments.
    public static async Task<JsonNode> AssignmentAsync(BackendClient api, string? wanted)
    {
        if (wanted is null)
        {
            JsonNode course = await CourseAsync(api, null);
            JsonNode picked = Ui.Pick("assignment", await api.ListAsync($"/api/assignments/course/{course.Id()}"),
                                      null, Id, assignment => assignment.Text("title"));
            wanted = picked.Id();
        }

        return long.TryParse(wanted, out long id)
            ? await api.GetAsync($"/api/assignments/{id}/edit")
            : throw new CliException("Name an assignment by its id. \"leo-cli assignment list\" shows the ids.");
    }

    // Looks for a person on the server. It matches a first name, a last name or a student number, but not two of
    // them at once, so it gets the longest word and the others are matched here.
    public static async Task<JsonNode> PersonAsync(BackendClient api, string what, string searchPath, string? wanted)
    {
        string search = wanted ?? Ui.Ask($"Name or number of the {what}");
        string[] words = search.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        string term = words.MaxBy(word => word.Length) ?? string.Empty;
        char separator = searchPath.Contains('?', StringComparison.Ordinal) ? '&' : '?';
        IReadOnlyList<JsonNode> found =
            await api.ListAsync($"{searchPath}{separator}q={Uri.EscapeDataString(term)}");
        if (words.Length > 1)
        {
            found = Ui.Find(found, search, Id, DescribePerson);
        }

        return found.Count switch
        {
            0 => throw new CliException($"No {what} matches \"{search}\"."),
            1 => found[0],
            _ => Ui.Pick(what, found, null, Id, DescribePerson)
        };
    }

    public static JsonNode Member(string what, IReadOnlyList<JsonNode> people, string? wanted) =>
        Ui.Pick(what, people, wanted, Id, DescribePerson);

    public static string DescribePerson(JsonNode person)
    {
        // where both exist, studentId is the database id
        string number = person.Text("studentNumber").NullIfBlank() ?? person.Text("studentId");
        string schoolClass = person.Text("class");

        return $"{number} {person.Text("lastName")} {person.Text("firstName")}".Trim()
               + (schoolClass.Length > 0 ? $" ({schoolClass})" : string.Empty);
    }

    public static void ShowPeople(IEnumerable<JsonNode> people) =>
        Ui.Table(["ID", "Name", "Class"],
                 people.Select(person => new[]
                 {
                     person.Id(), $"{person.Text("lastName")} {person.Text("firstName")}", person.Text("class")
                 }));

    public static void Show(params (string Label, string? Value)[] lines)
    {
        int width = lines.Max(line => line.Label.Length) + 2;
        foreach ((string label, string? value) in lines)
        {
            Ui.Field(label, value.NullIfBlank(), width);
        }
    }
}
