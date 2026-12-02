using LeoClassroom.Services.Util;

namespace LeoClassroom.Services.Forgejo;

/// <summary>
///     A repository on this application's own Forgejo, read from a URL an assignment stores
/// </summary>
public sealed record LocalRepo(string Owner, string Name)
{
    /// <summary>
    ///     The same repository in the lower-case spelling <c>StarterRepoRetention</c> is keyed by; Forgejo treats
    ///     owner and repository names case-insensitively
    /// </summary>
    public LocalRepo Normalized() => new(Owner.ToLowerInvariant(), Name.ToLowerInvariant());

    public string FullName => $"{Owner}/{Name}";
}

public static class ForgejoRepoUrl
{
    /// <summary>
    ///     Reads owner and name from a clone or browser URL of the configured Forgejo, or returns null for
    ///     anything else
    /// </summary>
    /// <remarks>
    ///     Generated templates store the URL Forgejo reported, a linked starter the one the teacher pasted from the
    ///     browser, so both the internal and the public base URL count. A URL on any other host is never treated
    ///     as ours: the application must not try to delete something it does not host.
    /// </remarks>
    public static LocalRepo? TryParseLocal(string? url, ForgejoSettings settings)
    {
        if (string.IsNullOrWhiteSpace(url) || !Uri.TryCreate(url, UriKind.Absolute, out Uri? candidate))
        {
            return null;
        }

        foreach (string? baseUrl in new[] { settings.BaseUrl, settings.PublicBaseUrl })
        {
            if (TryReadBelow(candidate, baseUrl) is { } repo)
            {
                return repo;
            }
        }

        return null;
    }

    private static LocalRepo? TryReadBelow(Uri candidate, string? baseUrl)
    {
        if (string.IsNullOrWhiteSpace(baseUrl)
            || !Uri.TryCreate(baseUrl, UriKind.Absolute, out Uri? forgejo)
            || !string.Equals(candidate.Authority, forgejo.Authority, StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        string basePath = forgejo.AbsolutePath.TrimEnd('/');
        string path = candidate.AbsolutePath;
        if (basePath.Length > 0)
        {
            if (!path.StartsWith(basePath + "/", StringComparison.OrdinalIgnoreCase))
            {
                return null;
            }

            path = path[basePath.Length..];
        }

        string[] segments = path.Trim('/').Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length != 2)
        {
            return null;
        }

        string owner = Uri.UnescapeDataString(segments[0]);
        string name = Uri.UnescapeDataString(segments[1]);
        if (name.EndsWith(".git", StringComparison.OrdinalIgnoreCase))
        {
            name = name[..^4];
        }

        return owner.Length > 0 && name.Length > 0 ? new LocalRepo(owner, name) : null;
    }
}
