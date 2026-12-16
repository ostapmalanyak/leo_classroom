using System.Diagnostics;
using System.IO.Compression;
using System.Net;
using System.Security.Claims;
using System.Web;
using LeoClassroom.Auth;
using LeoClassroom.Cli;
using LeoClassroom.Services.Forgejo;
using LeoClassroom.Shared;

// No external packages or deletion, and no network beyond the loopback interface. Fixtures stay beneath this project's ignored obj directory.
string fixtures = Path.GetFullPath(Path.Combine("obj", "fixtures", Guid.NewGuid().ToString("N")));
Directory.CreateDirectory(fixtures);
int checks = 0;

void Check(bool condition, string message)
{
    if (!condition)
    {
        throw new InvalidOperationException(message);
    }
    checks++;
}

(string Dn, bool Teacher)[] distinguishedNames =
[
    ("CN=IF001,OU=Teachers,DC=school", true),
    ("CN=Last\\, First, ou = teachers ,DC=school", true),
    ("CN=IF001+OU=Teachers,DC=school", true),
    ("CN=IF001,OU=TeachersAlumni,DC=school", false),
    ("CN=OU=Teachers,OU=Students,DC=school", false),
    ("CN=Name\\,OU=Teachers,OU=Students,DC=school", false),
    ("CN=Name\\+OU=Teachers,OU=Students,DC=school", false),
    ("CN=\"Name,OU=Teachers\",OU=Students,DC=school", false),
    ("CN=Name\\", false),
    ("", false)
];
foreach ((string dn, bool teacher) in distinguishedNames)
{
    var principal = new ClaimsPrincipal(new ClaimsIdentity(
        [new Claim("preferred_username", "IF001"), new Claim("ldap_entry_dn", dn)], "test"));
    var roles = AuthClaims.ReadRoles(principal, new HashSet<string>(), new HashSet<string>());
    Check(roles.Contains(Role.Teacher) == teacher, $"Incorrect teacher role for {dn}");
}
var admin = new ClaimsPrincipal(new ClaimsIdentity([new Claim("preferred_username", "admin")], "test"));
Check(AuthClaims.ReadRoles(admin, new HashSet<string> { "admin" }, new HashSet<string>()).Contains(Role.Admin), "Configured admin lost role");
var incoming = new ClaimsPrincipal(new ClaimsIdentity(
    [new Claim("preferred_username", "IF001"), new Claim("ldap_entry_dn", "CN=IF001,OU=Students,DC=school"),
     new Claim(ClaimTypes.Role, "admin")], "test"));
var transformation = new LeoRoleClaimsTransformation(new HashSet<string> { "admin" }, new HashSet<string>(), new HashSet<string>(), new RoleOverrideStore());
ClaimsPrincipal transformed = await transformation.TransformAsync(incoming);
Check(!transformed.IsInRole("admin") && transformed.IsInRole("student"), "Incoming role bypassed LDAP derivation");
Check(incoming.IsInRole("admin"), "Transformation mutated the authentication principal");
ClaimsPrincipal transformedAgain = await transformation.TransformAsync(transformed);
Check(transformedAgain.FindAll(ClaimTypes.Role).Count() == 1, "Repeated transformation duplicated roles");
Check((await transformation.TransformAsync(admin)).IsInRole("admin"), "Configured admin lost policy access");

string project = Path.Combine(fixtures, "project");
Directory.CreateDirectory(Path.Combine(project, "src"));
File.WriteAllText(Path.Combine(project, ".gitignore"), ".env\n");
File.WriteAllText(Path.Combine(project, ".env"), "secret");
File.WriteAllText(Path.Combine(project, "src", "main.c"), "int main;");
using (Process init = Process.Start(new ProcessStartInfo("git", ["init", "--quiet", project]))
                      ?? throw new InvalidOperationException("git is needed for these checks"))
{
    init.WaitForExit();
}
(IReadOnlyList<string> packed, bool usedGit) = StarterZip.Collect(project);
Check(usedGit && packed.SequenceEqual([".gitignore", "src/main.c"]), "Ignored files would be handed out");
using (var zip = new MemoryStream())
{
    StarterZip.Write(project, packed, zip);
    using var archive = new ZipArchive(zip);
    Check(archive.Entries.Select(entry => entry.FullName).SequenceEqual(["starter/.gitignore", "starter/src/main.c"]),
          "ZIP has the wrong entries");
}
// outside this repository, because any folder inside it belongs to git
string plain = Directory.CreateTempSubdirectory("leo-checks-").FullName;
File.WriteAllText(Path.Combine(plain, "task.md"), "task");
if (!OperatingSystem.IsWindows())
{
    File.CreateSymbolicLink(Path.Combine(plain, "passwd"), "/etc/passwd");
    Directory.CreateSymbolicLink(Path.Combine(plain, "linked"), project);
}
(packed, usedGit) = StarterZip.Collect(plain);
Check(!usedGit && packed.SequenceEqual(["task.md"]), "A link was handed out with the folder");
string emptyRepo = Path.Combine(fixtures, "empty");
Directory.CreateDirectory(emptyRepo);

string cachePath = Path.Combine(fixtures, "tokens", "token.json");
var cache = new TokenCache(cachePath);
Check(cache.Read() is null, "Missing token cache should be empty");
var tokens = new Session("https://leo.invalid", "https://leo.invalid", "access-token",
                         DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeSeconds());
Check(tokens.IsValid(DateTimeOffset.UtcNow) && !tokens.IsValid(DateTimeOffset.UtcNow.AddHours(1)), "Wrong token expiry");
cache.Write(tokens);
Check(cache.Read() == tokens, "Token cache round trip failed");
if (!OperatingSystem.IsWindows())
{
    var ownerOnly = UnixFileMode.UserRead | UnixFileMode.UserWrite;
    Check(File.GetUnixFileMode(cachePath) == ownerOnly, "New token cache is not private");
    File.SetUnixFileMode(cachePath, ownerOnly | UnixFileMode.GroupRead | UnixFileMode.OtherRead);
    cache.Write(tokens with { AccessToken = "r" });
    Check(File.GetUnixFileMode(cachePath) == ownerOnly, "Existing cache permissions were not repaired");
    Check(cache.Read()?.AccessToken == "r", "Cache replacement left trailing bytes");
}
string oldCachePath = Path.Combine(fixtures, "old-token.json");
File.WriteAllText(oldCachePath, """{"accessToken":"a","refreshToken":"b","accessExpiresAtUnix":1}""");
Check(new TokenCache(oldCachePath).Read() is null, "A cache without a server was accepted");

foreach (string path in new[] { "../secret", "/secret", ".git/config", "src/.GIT/config", "C:\\secret", "\\secret", ".", "" })
{
    Check(!RepositoryFilePath.IsSafe(path), $"Unsafe repository path accepted: {path}");
}
Check(RepositoryFilePath.IsSafe("docs/README.md"), "Ordinary path rejected");
Check(!RepositoryFilePath.ContainsLink(fixtures, "missing/README.md"), "New file considered a symlink");
File.WriteAllText(Path.Combine(fixtures, "README.md"), "normal");
Check(!RepositoryFilePath.ContainsLink(fixtures, "README.md"), "Regular file considered a symlink");
if (!OperatingSystem.IsWindows())
{
    string protectedFile = Path.Combine(fixtures, "protected.txt");
    File.WriteAllText(protectedFile, "unchanged");
    File.CreateSymbolicLink(Path.Combine(fixtures, "linked-readme"), protectedFile);
    Directory.CreateSymbolicLink(Path.Combine(fixtures, "linked-dir"), emptyRepo);
    File.CreateSymbolicLink(Path.Combine(fixtures, "broken-link"), Path.Combine(fixtures, "absent"));
    Check(RepositoryFilePath.ContainsLink(fixtures, "linked-readme"), "File symlink accepted");
    Check(RepositoryFilePath.ContainsLink(fixtures, "linked-dir/new.md"), "Parent directory symlink accepted");
    Check(RepositoryFilePath.ContainsLink(fixtures, "broken-link"), "Broken symlink accepted");
    Check(File.ReadAllText(protectedFile) == "unchanged", "Symlink check changed the target");
}

foreach (string role in new[] { "Teacher", "Admin", "Student" })
{
    (Session? session, string? error) = await LoginAsync($$"""{"studentId":"IF001","roles":["{{role}}"]}""");
    Check((session is not null) == (role is "Teacher" or "Admin"), $"Wrong CLI access for {role}");
    Check(session is null || session is { Server: "https://leo.invalid", ApiUrl: "https://leo.invalid", AccessToken: "the-token" },
          "Login returned the wrong session");
    Check(session is not null || error is not null, "A refused login said nothing");
}
foreach (string body in new[] { "<html>upstream failed</html>", "null", "{}", "{\"studentId\":\"IF001\",\"roles\":null}" })
{
    Check((await LoginAsync(body)).Session is null, "Malformed account response granted CLI access");
}
Check((await LoginAsync("{}", HttpStatusCode.Forbidden)).Session is null, "Retired or forbidden account was accepted");

Check(BackendClient.DescribeError(HttpStatusCode.BadRequest, """{"errors":{"deadline":["Too late."]}}""") == "Too late.",
      "Validation message lost");
Check(BackendClient.DescribeError(HttpStatusCode.BadGateway, "<html>") == "The server answered with an error (502).",
      "HTML error page not handled");

var parsed = new Args("<course> [--title <text>] [--yes]", ["5", "--title", "--odd", "--yes"]);
Check(parsed.Next() == "5" && parsed.Next() is null && parsed.Option("--title") == "--odd" && parsed.Has("--yes"),
      "Arguments read wrongly");
foreach (string[] wrong in new string[][] { ["5", "6"], ["--titel", "x"], ["--title"], ["--yes=no"] })
{
    Check(Fails(() => _ = new Args("<course> [--title <text>] [--yes]", wrong)), $"Accepted: {string.Join(' ', wrong)}");
}

string[] titles = ["Web 5AHIF", "Web 4AHIF"];
Check(Ui.Find(titles, "5", title => "17", title => title).Count == 0, "A missing id matched a title");
Check(Ui.Find(titles, "web 5a", title => "17", title => title).Count == 1, "Title search failed");
Check(Ui.Clean("a\u001b[2Jb\u009bc\n") == "a[2Jbc\n", "Terminal escape sequence got through");

Console.WriteLine($"Passed {checks} offline regression checks.");

static bool Fails(Action action)
{
    try
    {
        action();

        return false;
    }
    catch (CliException)
    {
        return true;
    }
}

// A whole login against stubbed servers. Only the loopback page is real; this plays the browser that opens it.
async Task<(Session? Session, string? Error)> LoginAsync(string account, HttpStatusCode accountStatus = HttpStatusCode.OK)
{
    using var handler = new StubHttpHandler(request =>
    {
        string path = request.RequestUri?.AbsolutePath ?? string.Empty;
        Check(path == "/api/me" == (request.Headers.Authorization?.Parameter == "the-token"), $"Wrong token use on {path}");

        return new HttpResponseMessage(path == "/api/me" ? accountStatus : HttpStatusCode.OK)
        {
            RequestMessage = request,
            Content = new StringContent(path switch
            {
                "/config.json" => """
                                  {"backendOrigin":"","keycloak":{"url":"https://login.invalid","realm":"school","clientId":"web"}}
                                  """,
                "/api/version" => $$"""{"apiVersion":"{{BackendClient.ExpectedApiVersion}}"}""",
                _ => account
            })
        };
    });
    using var stubbed = new HttpClient(handler);
    Task browser = Task.CompletedTask;
    try
    {
        Session session = await new BrowserLogin(stubbed, url => browser = PlayBrowserAsync(url)).LoginAsync("leo.invalid");
        await browser;

        return (session, null);
    }
    catch (CliException ex)
    {
        await browser;

        return (null, ex.Message);
    }
}

async Task PlayBrowserAsync(string url)
{
    Check(url.StartsWith("https://login.invalid/realms/school/protocol/openid-connect/auth?", StringComparison.Ordinal),
          "Login opened the wrong page");
    var query = HttpUtility.ParseQueryString(new Uri(url).Query);
    string callback = query["redirect_uri"] ?? string.Empty;
    Check(new Uri(callback).IsLoopback, "The token would leave this computer");
    using var http = new HttpClient();
    Check((await http.GetStringAsync(callback)).Contains("location.hash", StringComparison.Ordinal), "No callback page");
    using HttpResponseMessage forged = await http.PostAsync(
        callback, new StringContent("state=guess&access_token=forged&expires_in=900"));
    Check(forged.StatusCode == HttpStatusCode.BadRequest, "A token from another login was accepted");
    using HttpResponseMessage accepted = await http.PostAsync(
        callback, new StringContent($"state={query["state"]}&access_token=the-token&expires_in=900"));
    Check(accepted.IsSuccessStatusCode, "The login was not accepted");
}

internal sealed class StubHttpHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        return Task.FromResult(respond(request));
    }
}
