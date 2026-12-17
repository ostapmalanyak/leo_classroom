namespace LeoClassroom.Services;

/// <summary>
///     Names as they arrive from LDAP or a token. Some accounts, mostly teachers, carry no first or last name; they
///     would show as an empty row in every list, so such a person is named by their username instead.
/// </summary>
public static class UserNames
{
    public static (string FirstName, string LastName) OrUsername(string username, string? firstName, string? lastName) =>
        string.IsNullOrWhiteSpace(firstName) && string.IsNullOrWhiteSpace(lastName)
            ? (username, string.Empty)
            : (firstName ?? string.Empty, lastName ?? string.Empty);
}
