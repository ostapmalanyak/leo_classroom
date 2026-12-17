using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services.Auth;
using LeoClassroom.Services.Prank;
using LeoClassroom.Shared;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using System.Reflection;

namespace LeoClassroom.Endpoints;

/// <summary>
///     The teacher page for turning another user's interface into the worst one this app can render
/// </summary>
/// <remarks>
///     <para>
///         Any teacher may use it; anyone else gets a 404 rather than a 403, so the feature does not advertise
///         itself to the school. The role comes from the same directory-derived set that decides everything else,
///         so there is no separate list to keep in step with the staff.
///     </para>
///     <para>
///         Only a boolean on the target's user row is written. No permission, query or lesson changes: a punished
///         student can still do every single thing they could before, it just looks awful while they do it.
///     </para>
/// </remarks>
public static class PrankEndpoints
{
    extension(IEndpointRouteBuilder app)
    {
        public void MapPrankEndpoints()
        {
            var prank = app.MapGroup("/api/prank")
                           .WithTags("Prank")
                           .RequireAuthorization();

            prank.MapGet("/", ListAsync);
            prank.MapGet("/style", GetStyleAsync);
            prank.MapPut("/{studentId}", SetAsync);
        }
    }

    private static readonly Lazy<string> UglyCss = new(() =>
    {
        using Stream stream = Assembly.GetExecutingAssembly()
                                      .GetManifestResourceStream("LeoClassroom.Prank.ugly.css")
                              ?? throw new InvalidOperationException("Embedded resource LeoClassroom.Prank.ugly.css not found.");
        using StreamReader reader = new(stream);

        return reader.ReadToEnd();
    });

    private static async ValueTask<IResult> GetStyleAsync(
        HttpContext httpContext,
        [FromServices] ICurrentUser currentUser,
        [FromServices] IUnitOfWork uow)
    {
        bool allowed = PrankAccess.Allowed(currentUser);
        if (!allowed)
        {
            User? user = await uow.UserRepository.GetTrackedByStudentIdAsync(currentUser.StudentId);
            allowed = user?.UglyUi == true;
        }

        if (!allowed)
        {
            return TypedResults.NotFound();
        }

        httpContext.Response.Headers.CacheControl = "no-store";

        return TypedResults.Text(UglyCss.Value, "text/css; charset=utf-8");
    }

    private static async ValueTask<Results<Ok<IReadOnlyCollection<PrankTarget>>, NotFound>> ListAsync(
        [FromServices] ICurrentUser currentUser, [FromServices] IPrankService prank)
    {
        if (!PrankAccess.Allowed(currentUser))
        {
            return TypedResults.NotFound();
        }

        return TypedResults.Ok(await prank.ListAsync());
    }

    private static async ValueTask<Results<Ok<PrankTarget>, NotFound>> SetAsync(
        [FromRoute] string studentId, [FromBody] PrankRequest request,
        [FromServices] ICurrentUser currentUser, [FromServices] IPrankService prank)
    {
        if (!PrankAccess.Allowed(currentUser))
        {
            return TypedResults.NotFound();
        }

        PrankTarget? target = await prank.SetAsync(studentId, request.Ugly);

        return target is null ? TypedResults.NotFound() : TypedResults.Ok(target);
    }
}

/// <param name="Ugly">True puts the broken interface on, false takes it away again</param>
public sealed record PrankRequest(bool Ugly);

/// <summary>
///     The one place that decides who may use the prank feature
/// </summary>
/// <remarks>
///     Shared with <c>GET /api/me</c>, so the SPA and the endpoints can never disagree about who may see the page.
/// </remarks>
public static class PrankAccess
{
    public static bool Allowed(ICurrentUser currentUser) =>
        currentUser.IsInRole(Role.Teacher) || currentUser.IsInRole(Role.Admin);
}
