using LeoClassroom.Services.Forgejo;
using Quartz;

namespace LeoClassroom.Services.Scheduling;

/// <remarks>
///     Runs at boot, which is what renames the organisations of courses renamed before renaming followed the title,
///     and then retries any rename that failed. Without a transaction for the same reason as
///     <see cref="DeadlineReconciliationJob" />: each course is a Forgejo call followed by a small save.
/// </remarks>
[DisallowConcurrentExecution]
internal sealed class CourseOrgNameJob(ICourseOrgRenamer renamer) : IJob
{
    public static readonly JobKey Key = new("course-org-name");

    public async Task Execute(IJobExecutionContext context) => await renamer.SyncAllAsync();
}
