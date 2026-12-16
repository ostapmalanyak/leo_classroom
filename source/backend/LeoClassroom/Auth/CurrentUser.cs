using System.Security.Claims;
using LeoClassroom.Services.Auth;
using LeoClassroom.Services.Util;
using LeoClassroom.Shared;
using Microsoft.Extensions.Options;

namespace LeoClassroom.Auth;

internal sealed class CurrentUser(
    IHttpContextAccessor httpContextAccessor,
    IOptions<KeycloakSettings> keycloak,
    IRoleOverrideStore roleOverrides)
    : ICurrentUser
{
    private ClaimsPrincipal? Principal => httpContextAccessor.HttpContext?.User;

    public bool IsAuthenticated => Principal?.Identity?.IsAuthenticated ?? false;

    public string StudentId =>
        Principal is null ? string.Empty : AuthClaims.ReadStudentId(Principal) ?? string.Empty;

    public IReadOnlySet<Role> Roles
    {
        get
        {
            if (Principal is null)
            {
                return new HashSet<Role>();
            }

            Role? overridden = roleOverrides.GetOverride(StudentId);
            if (overridden is not null)
            {
                return new HashSet<Role> { overridden.Value };
            }

            return AuthClaims.ReadRoles(Principal, AdminUsers, TeacherUsers, StudentUsers);
        }
    }

    public string? Class => Principal is null ? null : AuthClaims.ReadClass(Principal);

    private HashSet<string> AdminUsers => new(keycloak.Value.AdminUsers, StringComparer.Ordinal);

    private HashSet<string> TeacherUsers => new(keycloak.Value.TeacherUsers, StringComparer.Ordinal);

    private HashSet<string> StudentUsers => new(keycloak.Value.StudentUsers, StringComparer.OrdinalIgnoreCase);
}
