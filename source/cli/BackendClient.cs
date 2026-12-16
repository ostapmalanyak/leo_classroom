using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace LeoClassroom.Cli;

// Calls the same API the web app uses. Every rule about who may do what is enforced there, not here.
public sealed class BackendClient(HttpClient http, Session session)
{
    public const string ExpectedApiVersion = "2";

    public string Server => session.Server;

    public async Task<JsonNode> GetAsync(string path) =>
        await SendAsync(HttpMethod.Get, path) ?? throw new CliException("The server sent an empty answer.");

    public async Task<IReadOnlyList<JsonNode>> ListAsync(string path) =>
        [.. (await GetAsync(path)).AsArray().OfType<JsonNode>()];

    public async Task<JsonNode?> SendAsync(HttpMethod method, string path, JsonNode? body = null)
    {
        using var request = new HttpRequestMessage(method, session.ApiUrl + path);
        if (body is not null)
        {
            request.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        }
        using HttpResponseMessage response = await SendAsync(request, HttpCompletionOption.ResponseContentRead);

        return Parse(await response.Content.ReadAsStringAsync());
    }

    public async Task<JsonNode> UploadAsync(string path, string field, Stream file, string fileName)
    {
        using var content = new StreamContent(file);
        using var form = new MultipartFormDataContent { { content, field, fileName } };
        using var request = new HttpRequestMessage(HttpMethod.Post, session.ApiUrl + path) { Content = form };
        using HttpResponseMessage response = await SendAsync(request, HttpCompletionOption.ResponseContentRead);

        return Parse(await response.Content.ReadAsStringAsync())
               ?? throw new CliException("The server sent an empty answer.");
    }

    public async Task DownloadAsync(string path, Stream destination)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, session.ApiUrl + path);
        using HttpResponseMessage response = await SendAsync(request, HttpCompletionOption.ResponseHeadersRead);
        await response.Content.CopyToAsync(destination);
    }

    // The backend answers with RFC 9457 problem details; validation problems list their messages in "errors".
    public static string DescribeError(HttpStatusCode status, string body)
    {
        JsonObject? problem = null;
        try
        {
            problem = JsonNode.Parse(body) as JsonObject;
        }
        catch (JsonException)
        {
            // empty, or a proxy's HTML error page: the status code says enough
        }

        if (problem?["errors"] is JsonObject errors)
        {
            string messages = string.Join('\n', errors.SelectMany(error => error.Value as JsonArray ?? [])
                                                      .Select(message => message?.ToString()));
            if (messages.Length > 0)
            {
                return messages;
            }
        }
        if (problem?["detail"]?.ToString() is { Length: > 0 } detail)
        {
            return detail;
        }

        return status switch
        {
            HttpStatusCode.Unauthorized => "The server no longer accepts this login. Run: leoclassroom login",
            HttpStatusCode.Forbidden => "You are not allowed to do that.",
            HttpStatusCode.NotFound => "The server could not find that. It may have been deleted.",
            HttpStatusCode.Conflict when problem?["courseCount"] is { } count =>
                $"This roster is still used by {count} course(s).",
            HttpStatusCode.Conflict => "That conflicts with something that already exists.",
            HttpStatusCode.RequestEntityTooLarge => "The upload is too large.",
            HttpStatusCode.TooManyRequests => "Too many requests. Wait a moment and try again.",
            _ => $"The server answered with an error ({(int) status})."
        };
    }

    private async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, HttpCompletionOption completion)
    {
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", session.AccessToken);
        HttpResponseMessage response =
            await Ui.BusyAsync("Waiting for LEO Classroom", () => http.SendAsync(request, completion));
        if (response.IsSuccessStatusCode)
        {
            return response;
        }

        using (response)
        {
            throw new CliException(DescribeError(response.StatusCode, await response.Content.ReadAsStringAsync()));
        }
    }

    private static JsonNode? Parse(string text)
    {
        if (text.Length == 0)
        {
            return null;
        }

        try
        {
            return JsonNode.Parse(text);
        }
        catch (JsonException)
        {
            throw new CliException("The server sent an answer this version of leoclassroom does not understand.");
        }
    }
}
