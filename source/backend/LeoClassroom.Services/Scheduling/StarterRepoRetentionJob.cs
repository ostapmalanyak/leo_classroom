using LeoClassroom.Services;
using Quartz;

namespace LeoClassroom.Services.Scheduling;

/// <remarks>
///     Deliberately without an explicit transaction across the run, like <see cref="AssignmentAutoDeleteJob" />:
///     every deletion is a Forgejo call, so each starter is its own unit, and one that fails is simply due again
///     tomorrow.
/// </remarks>
[DisallowConcurrentExecution]
internal sealed class StarterRepoRetentionJob(
    IStarterRepoRetentionService service,
    ILogger<StarterRepoRetentionJob> logger) : IJob
{
    public static readonly JobKey Key = new("starter-repo-retention");

    public async Task Execute(IJobExecutionContext context)
    {
        int deleted = await service.RunAsync();
        if (deleted > 0)
        {
            logger.LogInformation("Deleted {Count} unused starter repositories", deleted);
        }
    }
}
