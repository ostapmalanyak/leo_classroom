using LeoClassroom.Auth;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services.Ldap;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;

namespace LeoClassroom.Endpoints;

/// <summary>
///     The administrative endpoints of the LDAP directory sync
/// </summary>
public static class LdapSyncEndpoints
{
    extension(IEndpointRouteBuilder app)
    {
        public void MapLdapSyncEndpoints()
        {
            var ldapSync = app.MapGroup("/api/admin/ldap-sync")
                              .WithTags("Admin");

            ldapSync.MapPost("/", TriggerLdapSyncAsync)
                    .RequireAuthorization(AuthPolicies.RequireAdmin);

            ldapSync.MapPost("/reset", ResetLdapSyncStatus)
                    .RequireAuthorization(AuthPolicies.RequireAdmin);

            ldapSync.MapGet("/status", GetLdapSyncStatus)
                    .RequireAuthorization(AuthPolicies.RequireTeacher);
        }
    }

    private static Ok<LdapSyncStatus> GetLdapSyncStatus([FromServices] ILdapSyncStatusTracker statusTracker) =>
        TypedResults.Ok(statusTracker.Current);

    private static Ok<LdapSyncStatus> ResetLdapSyncStatus([FromServices] ILdapSyncStatusTracker statusTracker)
    {
        statusTracker.Reset();
        return TypedResults.Ok(statusTracker.Current);
    }

    /// <remarks>
    ///     One transaction over the whole reconcile, exactly as <c>LdapSyncJob</c> does it - the sync must not
    ///     behave differently for being started by hand.
    /// </remarks>
    private static async ValueTask<Ok<SyncOutcome>> TriggerLdapSyncAsync(
        [FromServices] ILdapSyncService sync, [FromServices] ITransactionProvider transaction) =>
        TypedResults.Ok(await transaction.ExecuteAsync(async () => await sync.RunAsync()));
}
