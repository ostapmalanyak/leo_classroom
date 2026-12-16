using System.Security.Claims;
using System.Text.RegularExpressions;
using LeoClassroom.Shared;

namespace LeoClassroom.Auth;

/// <summary>
///     Reads identity and roles out of an HTL Leonding Keycloak token
/// </summary>
/// <remarks>
///     The shared realm does not carry a roles claim. A user's group is instead readable from their LDAP
///     distinguished name, which the realm puts in <c>ldap_entry_dn</c> - the same thing the school's own
///     <c>LeoAuth</c> samples key on. Administrators and teacher overrides are configured by username when
///     the LDAP group cannot express them (<c>Keycloak:AdminUsers</c> and <c>Keycloak:TeacherUsers</c>).
/// </remarks>
public static partial class AuthClaims
{
    /// <summary>
    ///     The Keycloak claim carrying the IF number, which is this application's user identity
    /// </summary>
    public const string StudentIdClaim = "preferred_username";

    /// <summary>
    ///     The claim carrying the caller's LDAP distinguished name, from which their group is read
    /// </summary>
    public const string LdapEntryDnClaim = "ldap_entry_dn";

    public const string ClassClaim = "class";

    private const string StudentsOrgUnit = "Students";
    private const string TeachersOrgUnit = "Teachers";
    private const string TestUsersOrgUnit = "TestUsers";

    /// <summary>
    ///     Reads the IF number that identifies the caller
    /// </summary>
    /// <remarks>
    ///     Deliberately reads <see cref="StudentIdClaim" /> and nothing else. Falling back to
    ///     <see cref="ClaimTypes.Name" /> would be wrong: with inbound claim mapping enabled, Keycloak's
    ///     <c>name</c> claim (the display name) lands there, and every ownership check in the services layer
    ///     compares against this value.
    /// </remarks>
    /// <param name="principal">The authenticated caller</param>
    /// <returns>The IF number, or null when the token does not carry one</returns>
    public static string? ReadStudentId(ClaimsPrincipal principal)
    {
        string? studentId = principal.FindFirstValue(StudentIdClaim);

        return string.IsNullOrWhiteSpace(studentId) ? null : studentId;
    }

    /// <summary>
    ///     Reads the caller's school class from the dedicated <see cref="ClassClaim" /> claim,
    ///     falling back to the matching organisational unit in <see cref="LdapEntryDnClaim" /> (e.g. <c>OU=4AHIF</c>)
    /// </summary>
    public static string? ReadClass(ClaimsPrincipal principal)
    {
        string? direct = principal.FindFirstValue(ClassClaim);
        if (!string.IsNullOrWhiteSpace(direct))
        {
            return direct;
        }

        string? dn = principal.FindFirstValue(LdapEntryDnClaim);
        if (string.IsNullOrWhiteSpace(dn))
        {
            return null;
        }

        return dn.Split(',')
                 .Select(part => part.Trim())
                 .Where(part => part.StartsWith("OU=", StringComparison.OrdinalIgnoreCase))
                 .Select(part => part[3..].Trim())
                 .FirstOrDefault(part => ClassPattern().IsMatch(part))
                 ?.ToUpperInvariant();
    }

    [GeneratedRegex(@"^\d+[A-Z]{2,6}$", RegexOptions.IgnoreCase)]
    private static partial Regex ClassPattern();

    /// <summary>
    ///     Reads the caller's roles
    /// </summary>
    /// <param name="principal">The authenticated caller</param>
    /// <param name="adminUsers">The usernames configured as administrators</param>
    /// <param name="teacherUsers">The usernames configured as teachers</param>
    public static IReadOnlySet<Role> ReadRoles(ClaimsPrincipal principal, IReadOnlySet<string> adminUsers,
                                                IReadOnlySet<string> teacherUsers,
                                                IReadOnlySet<string>? studentUsers = null)
    {
        var roles = new HashSet<Role>();

        string? distinguishedName = principal.FindFirstValue(LdapEntryDnClaim);
        if (distinguishedName is not null)
        {
            if (Contains(distinguishedName, TeachersOrgUnit))
            {
                roles.Add(Role.Teacher);
            }

            // test accounts get the least privileged role rather than a role of their own
            if (Contains(distinguishedName, StudentsOrgUnit) || Contains(distinguishedName, TestUsersOrgUnit))
            {
                roles.Add(Role.Student);
            }
        }

        if (ReadStudentId(principal) is { } studentId && adminUsers.Contains(studentId))
        {
            roles.Add(Role.Admin);
        }

        if (ReadStudentId(principal) is { } teacherId && teacherUsers.Contains(teacherId))
        {
            roles.Add(Role.Teacher);
        }

        if (studentUsers is not null && ReadStudentId(principal) is { } configuredStudentId
            && studentUsers.Contains(configuredStudentId))
        {
            roles.Add(Role.Student);
        }

        return roles;
    }

    /// <summary>
    ///     The highest role the token asserts, or null when it asserts none
    /// </summary>
    /// <remarks>
    ///     Null rather than <see cref="Role.Student" />: a token whose group cannot be read must not be able to
    ///     rewrite an existing teacher's or admin's stored role.
    /// </remarks>
    public static Role? PrimaryRole(IReadOnlySet<Role> roles)
    {
        if (roles.Contains(Role.Admin))
        {
            return Role.Admin;
        }

        if (roles.Contains(Role.Teacher))
        {
            return Role.Teacher;
        }

        return roles.Contains(Role.Student) ? Role.Student : null;
    }

    private static bool Contains(string distinguishedName, string organisationalUnit) =>
        LdapDistinguishedName.ContainsOrganisationalUnit(distinguishedName, organisationalUnit);
}
