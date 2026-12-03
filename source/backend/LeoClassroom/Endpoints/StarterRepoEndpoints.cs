using LeoClassroom.Auth;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services;
using LeoClassroom.Util;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;

namespace LeoClassroom.Endpoints;

/// <summary>
///     The caller's repositories, and the deletion clock of the starter repositories among them
/// </summary>
public static class StarterRepoEndpoints
{
    extension(IEndpointRouteBuilder app)
    {
        public void MapStarterRepoEndpoints()
        {
            var repos = app.MapGroup("/api/my-repos")
                           .WithTags("Repositories")
                           .RequireAuthorization(AuthPolicies.RequireTeacher);

            repos.MapGet("/", ListAsync);
            repos.MapPost("/{owner:minlength(1)}/{name:minlength(1)}/extend", ExtendAsync);
            repos.MapDelete("/{owner:minlength(1)}/{name:minlength(1)}", DeleteAsync);
        }
    }

    private static async ValueTask<Results<NoContent, NotFound, ProblemHttpResult>> DeleteAsync(
        [FromRoute] string owner, [FromRoute] string name, [FromServices] IStarterRepoService service,
        [FromServices] ITransactionProvider transaction)
    {
        // the transaction only covers the audit record: like deleting an assignment, the Forgejo deletion
        // cannot be rolled back, and a repository that is already gone counts as deleted
        await transaction.BeginTransactionAsync();
        var result = await service.DeleteAsync(owner, name);

        return await result.Match<ValueTask<Results<NoContent, NotFound, ProblemHttpResult>>>(
            async deleted =>
            {
                await transaction.CommitAsync();

                return TypedResults.NoContent();
            },
            notFound => ValueTask.FromResult<Results<NoContent, NotFound, ProblemHttpResult>>(
                TypedResults.NotFound()),
            error => ValueTask.FromResult<Results<NoContent, NotFound, ProblemHttpResult>>(
                ApiResults.BadGateway("Forgejo could not delete the repository.")));
    }

    private static async ValueTask<Results<Ok<IReadOnlyList<OwnedRepository>>, ProblemHttpResult>> ListAsync(
        [FromServices] IStarterRepoService service)
    {
        var result = await service.ListMineAsync();

        return result.Match<Results<Ok<IReadOnlyList<OwnedRepository>>, ProblemHttpResult>>(
            repos => TypedResults.Ok(repos),
            error => ApiResults.BadGateway("Forgejo could not list the repositories."));
    }

    private static async ValueTask<Results<Ok<StarterRetentionExtended>, NotFound>> ExtendAsync(
        [FromRoute] string owner, [FromRoute] string name, [FromServices] IStarterRepoService service,
        [FromServices] ITransactionProvider transaction)
    {
        await transaction.BeginTransactionAsync();
        var result = await service.ExtendAsync(owner, name);

        return await result.Match<ValueTask<Results<Ok<StarterRetentionExtended>, NotFound>>>(
            async extended =>
            {
                await transaction.CommitAsync();

                return TypedResults.Ok(extended);
            },
            notFound => ValueTask.FromResult<Results<Ok<StarterRetentionExtended>, NotFound>>(
                TypedResults.NotFound()));
    }
}
