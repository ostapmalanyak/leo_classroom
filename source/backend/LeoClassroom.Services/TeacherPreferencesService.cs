using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services.Auth;
using OneOf;
using OneOf.Types;

namespace LeoClassroom.Services;

public interface ITeacherPreferencesService
{
    public ValueTask<OneOf<Success, NotFound>> SetDefaultDeadlineTimeAsync(string? time);
}

internal sealed class TeacherPreferencesService(IUnitOfWork uow, ICurrentUser currentUser)
    : ITeacherPreferencesService
{
    public async ValueTask<OneOf<Success, NotFound>> SetDefaultDeadlineTimeAsync(string? time)
    {
        User? user = await uow.UserRepository.GetTrackedByStudentIdAsync(currentUser.StudentId);
        if (user is null)
        {
            return new NotFound();
        }

        user.DefaultDeadlineTime = time;
        await uow.SaveChangesAsync();

        return new Success();
    }
}
