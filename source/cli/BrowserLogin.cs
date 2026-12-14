using System.Collections.Specialized;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Web;

namespace LeoClassroom.Cli;

// Logs in through the browser with the school's Keycloak, using the client the web app uses. That client only
// has the implicit flow: Keycloak hands the token to the redirect address in the URL fragment, which a browser
// never sends to a server. So the page served here, on the loopback interface, reads the fragment and posts it.
public sealed class BrowserLogin(HttpClient http, Action<string> showLoginUrl)
{
    private const int MaxAnswerChars = 64 * 1024;

    private const string CallbackPage =
        """
        <!doctype html><meta charset="utf-8"><title>leoclassroom</title>
        <body style="font-family:sans-serif;margin:3rem"><p id="m">Finishing the login...</p>
        <script>
          const answer = location.hash.slice(1);
          const show = text => { document.getElementById('m').textContent = text; };
          history.replaceState(null, '', '/');
          fetch('/', { method: 'POST', body: answer })
            .then(response => response.text())
            .then(show)
            .catch(() => show('leoclassroom is no longer waiting. Run "leoclassroom login" again.'));
        </script>
        """;

    private static readonly TimeSpan Timeout = TimeSpan.FromMinutes(5);

    public async Task<Session> LoginAsync(string address)
    {
        ServerSettings server = await ReadServerAsync(address);
        await CheckApiVersionAsync(server.ApiUrl);
        (string token, long expiresAt) = await RequestTokenAsync(server);
        await RequireTeacherAsync(server.ApiUrl, token);

        return new Session(server.Server, server.ApiUrl, token, expiresAt);
    }

    // The web app's own /config.json names the Keycloak, so the address of the app is all a teacher has to type.
    private async Task<ServerSettings> ReadServerAsync(string address)
    {
        // Without a scheme a server is reached over https, so a token never crosses a network in the clear. Only a
        // stack on this computer gets http: it runs without a certificate, and nothing leaves the machine.
        string typed = address.Contains("://", StringComparison.Ordinal) ? address
            : IsLoopback(address) ? $"http://{address}"
            : $"https://{address}";
        if (!Uri.TryCreate(typed, UriKind.Absolute, out Uri? uri)
            || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
        {
            throw new CliException($"\"{address}\" is not a web address. Example: leoclassroom login http://localhost");
        }

        using HttpResponseMessage response = await http.GetAsync(new Uri(uri, "/config.json"));
        JsonObject? config = response.IsSuccessStatusCode
            ? ParseObject(await response.Content.ReadAsStringAsync())
            : null;
        if (config?["keycloak"] is not JsonObject keycloak
            || keycloak["url"]?.ToString() is not { Length: > 0 } keycloakUrl
            || keycloak["realm"]?.ToString() is not { Length: > 0 } realm
            || keycloak["clientId"]?.ToString() is not { Length: > 0 } clientId)
        {
            throw new CliException($"There is no LEO Classroom at {uri.GetLeftPart(UriPartial.Authority)}.");
        }

        // the address after redirects, so a move from http to https is followed once and not on every request
        string server = (response.RequestMessage?.RequestUri ?? uri).GetLeftPart(UriPartial.Authority);
        string apiUrl = config["backendOrigin"]?.ToString() is { Length: > 0 } origin ? origin.TrimEnd('/') : server;
        string authorizeUrl =
            $"{keycloakUrl.TrimEnd('/')}/realms/{Uri.EscapeDataString(realm)}/protocol/openid-connect/auth";

        return new ServerSettings(server, apiUrl, authorizeUrl, clientId);
    }

    private async Task CheckApiVersionAsync(string apiUrl)
    {
        using HttpResponseMessage response = await http.GetAsync($"{apiUrl}/api/version");
        string? version = response.IsSuccessStatusCode
            ? ParseObject(await response.Content.ReadAsStringAsync())?["apiVersion"]?.ToString()
            : null;
        if (version is null)
        {
            throw new CliException("The LEO Classroom server is not answering. Try again in a moment.");
        }
        if (version != BackendClient.ExpectedApiVersion)
        {
            throw new CliException("This leoclassroom does not match the server. "
                                   + "Download the current one from the Teacher CLI page.");
        }
    }

    private async Task<(string Token, long ExpiresAt)> RequestTokenAsync(ServerSettings server)
    {
        string redirect = $"http://127.0.0.1:{FindFreePort()}/";
        // only the answer to this very login is accepted, so no other page can slip in a token of its own
        string state = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        using var listener = new HttpListener();
        listener.Prefixes.Add(redirect);
        listener.Start();

        showLoginUrl($"{server.AuthorizeUrl}?client_id={Uri.EscapeDataString(server.ClientId)}"
                     + $"&redirect_uri={Uri.EscapeDataString(redirect)}"
                     + $"&response_type=token&scope=openid&state={state}");

        using var timeout = new CancellationTokenSource(Timeout);
        while (true)
        {
            HttpListenerContext context;
            try
            {
                context = await Ui.BusyAsync("Waiting for you to log in in the browser",
                                             () => listener.GetContextAsync().WaitAsync(timeout.Token));
            }
            catch (OperationCanceledException)
            {
                throw new CliException("Nobody logged in within five minutes. Run leoclassroom login again.");
            }

            if (context.Request.Url?.AbsolutePath != "/")
            {
                Respond(context, 404, "text/plain", "Not found");
                continue;
            }
            if (context.Request.HttpMethod != "POST")
            {
                Respond(context, 200, "text/html", CallbackPage);
                continue;
            }

            NameValueCollection answer = HttpUtility.ParseQueryString(await ReadLimitedAsync(context.Request));
            if (!CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(answer["state"] ?? string.Empty),
                                                         Encoding.UTF8.GetBytes(state)))
            {
                Respond(context, 400, "text/plain", "This is not the login leoclassroom is waiting for.");
                continue;
            }
            if (answer["access_token"] is not { Length: > 0 } token
                || !long.TryParse(answer["expires_in"], out long lifetime))
            {
                Respond(context, 200, "text/plain", "The login did not work. The terminal says why.");
                throw new CliException(
                    $"The login did not work: {answer["error_description"] ?? answer["error"] ?? "no token received"}");
            }

            Respond(context, 200, "text/plain", "You can close this tab and go back to the terminal.");

            return (token, DateTimeOffset.UtcNow.ToUnixTimeSeconds() + lifetime);
        }
    }

    // Only for a clear message right after the login: the backend refuses everyone else on every request anyway.
    public async Task RequireTeacherAsync(string apiUrl, string token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, $"{apiUrl}/api/me");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using HttpResponseMessage response = await http.SendAsync(request);
        string body = await response.Content.ReadAsStringAsync();
        if (!response.IsSuccessStatusCode)
        {
            throw new CliException(BackendClient.DescribeError(response.StatusCode, body));
        }
        if (ParseObject(body)?["roles"] is not JsonArray roles
            || !roles.Any(role => role?.ToString() is "Teacher" or "Admin"))
        {
            throw new CliException("leoclassroom is for teachers, and the account in your browser is not one. "
                                   + "Log out there first to use another account.");
        }
    }

    private static JsonObject? ParseObject(string text)
    {
        try
        {
            return JsonNode.Parse(text) as JsonObject;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    // "localhost", "localhost:8080", "127.0.0.1" or "[::1]:8080", as typed without a scheme
    private static bool IsLoopback(string address) =>
        Uri.TryCreate($"http://{address}", UriKind.Absolute, out Uri? uri) && uri.IsLoopback;

    private static int FindFreePort()
    {
        using var probe = new TcpListener(IPAddress.Loopback, 0);
        probe.Start();

        return ((IPEndPoint) probe.LocalEndpoint).Port;
    }

    private static async Task<string> ReadLimitedAsync(HttpListenerRequest request)
    {
        using var reader = new StreamReader(request.InputStream, Encoding.UTF8);
        char[] buffer = new char[MaxAnswerChars];

        return new string(buffer, 0, await reader.ReadBlockAsync(buffer));
    }

    private static void Respond(HttpListenerContext context, int status, string type, string body)
    {
        context.Response.StatusCode = status;
        context.Response.ContentType = $"{type}; charset=utf-8";
        context.Response.Headers["Cache-Control"] = "no-store";
        context.Response.Close(Encoding.UTF8.GetBytes(body), willBlock: true);
    }

    private sealed record ServerSettings(string Server, string ApiUrl, string AuthorizeUrl, string ClientId);
}
