using System.Text.Json;
using System.Text.Json.Serialization;

namespace LeoClassroom.Cli;

// The server the teacher logged in to and the access token it accepts. The token is only ever sent to ApiUrl.
public sealed record Session(string Server, string ApiUrl, string AccessToken, long ExpiresAtUnix)
{
    public bool IsValid(DateTimeOffset now) => ExpiresAtUnix - 30 > now.ToUnixTimeSeconds();
}

[JsonSerializable(typeof(Session))]
public sealed partial class SessionJsonContext : JsonSerializerContext;

// Keeps the session in the per-user config directory with owner-only permissions. Never logged.
public sealed class TokenCache(string path)
{
    public static string DefaultPath()
    {
        string baseDir = Environment.GetEnvironmentVariable("XDG_CONFIG_HOME")
                         ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".config");

        return Path.Combine(baseDir, "leo", "token.json");
    }

    public Session? Read()
    {
        if (!File.Exists(path))
        {
            return null;
        }

        try
        {
            Session? session = JsonSerializer.Deserialize(File.ReadAllText(path), SessionJsonContext.Default.Session);

            // a file written by an older version parses, but has no server in it
            return string.IsNullOrEmpty(session?.Server) || string.IsNullOrEmpty(session.ApiUrl) ? null : session;
        }
        catch (Exception ex) when (ex is IOException or JsonException)
        {
            return null;
        }
    }

    public void Write(Session session)
    {
        string fullPath = Path.GetFullPath(path);
        Directory.CreateDirectory(Path.GetDirectoryName(fullPath)
                                  ?? throw new InvalidOperationException("The token cache needs a parent directory."));
        string json = JsonSerializer.Serialize(session, SessionJsonContext.Default.Session);
        var options = new FileStreamOptions { Mode = FileMode.OpenOrCreate, Access = FileAccess.Write };
        if (!OperatingSystem.IsWindows())
        {
            // Apply permissions at creation, before any token bytes are written.
            options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        }
        using var stream = new FileStream(fullPath, options);
        if (!OperatingSystem.IsWindows())
        {
            // Also repair permissions on an existing cache before replacing its contents.
            File.SetUnixFileMode(stream.SafeFileHandle, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        }
        stream.SetLength(0);
        using var writer = new StreamWriter(stream);
        writer.Write(json);
    }

    public void Clear()
    {
        if (File.Exists(path))
        {
            File.Delete(path);
        }
    }
}
