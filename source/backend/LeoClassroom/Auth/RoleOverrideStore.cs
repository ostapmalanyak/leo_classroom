using System.Collections.Concurrent;
using LeoClassroom.Shared;

namespace LeoClassroom.Auth;

/// <summary>
///     In-memory per-user role override for live testing of student vs teacher views without rebuilding.
///     Restricted exclusively to <c>if230066</c>.
/// </summary>
public interface IRoleOverrideStore
{
    public bool CanOverride(string studentId);
    public Role? GetOverride(string studentId);
    public void SetOverride(string studentId, Role? role);
}

internal sealed class RoleOverrideStore : IRoleOverrideStore
{
    private const string AllowedStudentId = "if230066";
    private readonly ConcurrentDictionary<string, Role> _overrides = new(StringComparer.OrdinalIgnoreCase);

    public bool CanOverride(string studentId) =>
        string.Equals(studentId, AllowedStudentId, StringComparison.OrdinalIgnoreCase);

    public Role? GetOverride(string studentId)
    {
        if (!CanOverride(studentId))
        {
            return null;
        }

        return _overrides.TryGetValue(studentId, out Role role) ? role : null;
    }

    public void SetOverride(string studentId, Role? role)
    {
        if (!CanOverride(studentId))
        {
            return;
        }

        if (role is null)
        {
            _overrides.TryRemove(studentId, out _);
        }
        else
        {
            _overrides[studentId] = role.Value;
        }
    }
}
