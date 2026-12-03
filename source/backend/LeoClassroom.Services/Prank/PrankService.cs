using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Shared;

namespace LeoClassroom.Services.Prank;

/// <param name="StudentId">The school id, the only stable handle a teacher types or picks</param>
/// <param name="Name">First and last name, so the teacher recognises who they are choosing</param>
/// <param name="Email">The directory address; staff rows often have no name, and then this is the only handle</param>
/// <param name="Class">The school class, to tell two people with the same name apart</param>
/// <param name="Ugly">Whether this user currently gets the broken interface</param>
public sealed record PrankTarget(string StudentId, string Name, string? Email, string? Class, bool Ugly);

/// <summary>
///     The list of people whose interface is deliberately broken, and the switch for each
/// </summary>
/// <remarks>
///     Nothing here authenticates: the endpoints check that the caller is a teacher before they call
///     this service. It exists because a flag has to live somewhere that survives a restart, and the user row
///     is the only place every request already reads.
/// </remarks>
public interface IPrankService
{
    public ValueTask<IReadOnlyCollection<PrankTarget>> ListAsync();

    /// <summary>
    ///     Turns the flag on or off, or returns null when no such user exists
    /// </summary>
    public ValueTask<PrankTarget?> SetAsync(string studentId, bool ugly);
}

internal sealed class PrankService(IUnitOfWork uow) : IPrankService
{
    public async ValueTask<IReadOnlyCollection<PrankTarget>> ListAsync()
    {
        IReadOnlyCollection<User> users = await uow.UserRepository.GetAllTrackedAsync();

        return users.Where(user => user.State == UserState.Active)
                    .OrderBy(user => user.LastName, StringComparer.OrdinalIgnoreCase)
                    .ThenBy(user => user.FirstName, StringComparer.OrdinalIgnoreCase)
                    .Select(ToTarget)
                    .ToArray();
    }

    public async ValueTask<PrankTarget?> SetAsync(string studentId, bool ugly)
    {
        User? user = await uow.UserRepository.GetTrackedByStudentIdIgnoreCaseAsync(studentId);
        if (user is null)
        {
            return null;
        }

        user.UglyUi = ugly;
        await uow.SaveChangesAsync();

        return ToTarget(user);
    }

    private static PrankTarget ToTarget(User user) =>
        new(user.StudentId, $"{user.FirstName} {user.LastName}".Trim(), user.Email, user.Class, user.UglyUi);
}
