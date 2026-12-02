using System.Net;
using System.Text;

namespace LeoClassroom.TestInt.Util;

/// <summary>
///     Stands in for Forgejo, which is never reachable in a test. It answers only the calls the endpoints under
///     test depend on - every user has an account owning one repository called <c>notes</c>, every repository
///     exists, has no commits yet and can be deleted - and every other call fails the same way the unreachable
///     test host does.
/// </summary>
internal sealed class FakeForgejoHandler : HttpMessageHandler
{
    private const string UsersPrefix = "/api/v1/users/";
    private const string ReposPrefix = "/api/v1/repos/";

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,
                                                           CancellationToken cancellationToken)
    {
        string path = request.RequestUri?.AbsolutePath ?? string.Empty;
        if (request.Method == HttpMethod.Get && path.StartsWith(UsersPrefix, StringComparison.Ordinal))
        {
            string login = Uri.UnescapeDataString(path[UsersPrefix.Length..]);
            if (!login.Contains('/', StringComparison.Ordinal))
            {
                return Json($$"""{"id":1,"login":"{{login}}"}""");
            }
            if (login.EndsWith("/repos", StringComparison.Ordinal))
            {
                return Json($"[{Repo(login[..^"/repos".Length], "notes")}]");
            }
        }
        if (request.Method == HttpMethod.Get && path.StartsWith(ReposPrefix, StringComparison.Ordinal))
        {
            if (path.EndsWith("/commits", StringComparison.Ordinal))
            {
                return Json("[]");
            }

            string[] segments = path[ReposPrefix.Length..].Split('/');
            if (segments.Length == 2)
            {
                return Json(Repo(segments[0], segments[1]));
            }
        }
        if (request.Method == HttpMethod.Delete && path.StartsWith(ReposPrefix, StringComparison.Ordinal)
                                                && path[ReposPrefix.Length..].Split('/').Length == 2)
        {
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NoContent));
        }

        throw new HttpRequestException($"Forgejo is not available in tests ({request.Method} {path})");
    }

    private static string Repo(string owner, string name) =>
        $$"""
          {"id":1,"name":"{{name}}","full_name":"{{owner}}/{{name}}","clone_url":"http://forgejo.test/{{owner}}/{{name}}.git","html_url":"http://forgejo.test/{{owner}}/{{name}}","default_branch":"main","private":true,"forks_count":0}
          """;

    private static Task<HttpResponseMessage> Json(string body) =>
        Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json")
        });
}
