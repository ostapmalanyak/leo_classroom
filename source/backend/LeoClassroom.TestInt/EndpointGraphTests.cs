using System.Net;
using System.Net.Http.Json;
using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Repositories;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services;
using LeoClassroom.Services.Auth;
using LeoClassroom.Services.Forgejo;
using LeoClassroom.Services.Provisioning;
using LeoClassroom.Shared;
using LeoClassroom.TestInt.Util;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using NSubstitute;
using OneOf;
using OneOf.Types;

namespace LeoClassroom.TestInt;

/// <summary>
///     Checks the shape of the endpoint graph itself: that every route group maps without conflicting, that the
///     public endpoints are reachable and that everything else is closed by the fallback authorization policy.
/// </summary>
/// <remarks>
///     Deliberately the only integration test that does not derive from <see cref="WebApiTestBase" />: it must run
///     without Postgres, so that a mapping mistake is caught even where Docker is unavailable.
/// </remarks>
public sealed class EndpointGraphTests
{
    private const string UnreachableDatabase = "Host=127.0.0.1;Port=1;Database=none;Username=x;Password=y";

    [Theory]
    [InlineData("accept", false, true, SubmissionStatus.Provisioning)]
    [InlineData("retry", false, true, SubmissionStatus.Provisioning)]
    [InlineData("retry", false, false, SubmissionStatus.Provisioning)]
    [InlineData("accept", true, true, SubmissionStatus.Provisioning)]
    [InlineData("retry", true, true, SubmissionStatus.Provisioning)]
    [InlineData("accept", false, false, SubmissionStatus.DownloadOnly)]
    public async Task SubmissionQueue_IsWrittenOnlyAfterSuccessfulCommit(
        string operation, bool commitFails, bool needsProvisioning, SubmissionStatus acceptanceStatus)
    {
        var transaction = Substitute.For<ITransactionProvider>();
        var queue = Substitute.For<IProvisioningQueue>();
        var service = Substitute.For<IStudentAssignmentService>();
        var cache = Substitute.For<IUserProvisioningCache>();
        cache.Lookup(Arg.Any<ClaimUserData>()).Returns(ProvisioningState.Active);
        var acceptance = new Acceptance
        {
            Id = 5, AssignmentId = 1, RepoOwner = "course", RepoName = "submission",
            Status = acceptanceStatus
        };
        OneOf<Success<Acceptance>, NotFound, Forbidden, AlreadyExists> accepted =
            new Success<Acceptance>(acceptance);
        service.AcceptAsync(1).Returns(ValueTask.FromResult(accepted));
        OneOf<AcceptanceRetry, NotFound> retry = new AcceptanceRetry(acceptance, needsProvisioning);
        service.RetryAsync(1).Returns(ValueTask.FromResult(retry));

        bool committed = false;
        transaction.CommitAsync().Returns(_ =>
        {
            if (commitFails)
            {
                throw new InvalidOperationException("Simulated commit failure");
            }
            committed = true;

            return ValueTask.CompletedTask;
        });
        queue.EnqueueAsync(5).Returns(_ =>
        {
            committed.Should().BeTrue("the worker must see a committed acceptance");

            return ValueTask.CompletedTask;
        });

        await using var baseFactory = new WebAppFactory(UnreachableDatabase);
        baseFactory.AuthState.SetUser("IF000050", ["student"]);
        await using var factory = baseFactory.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            // This endpoint-graph check substitutes the write boundary and never contacts a database or worker.
            services.RemoveAll<IHostedService>();
            services.AddSingleton(cache);
            services.AddSingleton(service);
            services.AddSingleton(queue);
            services.AddScoped(_ => transaction);
        }));
        using var client = factory.CreateClient();

        var response = await client.PostAsync($"/api/assignments/1/{operation}", null,
                                              TestContext.Current.CancellationToken);

        response.StatusCode.Should().Be(commitFails ? HttpStatusCode.InternalServerError : HttpStatusCode.Accepted);
        bool shouldEnqueue = operation == "accept"
            ? acceptanceStatus == SubmissionStatus.Provisioning
            : needsProvisioning;
        await queue.Received(!commitFails && shouldEnqueue ? 1 : 0).EnqueueAsync(5);
    }

    [Fact]
    public async Task PublicEndpoints_AreReachableAnonymously()
    {
        await using var factory = new WebAppFactory(UnreachableDatabase);
        var client = factory.CreateClient();
        var cancellationToken = TestContext.Current.CancellationToken;

        (await client.GetAsync("/healthz", cancellationToken)).StatusCode.Should().Be(HttpStatusCode.OK);
        (await client.GetAsync("/api/version", cancellationToken)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Theory]
    [InlineData("/api/courses")]
    [InlineData("/api/courses/1/lessons")]
    [InlineData("/api/courses/1/lessons/participants")]
    [InlineData("/api/rosters")]
    [InlineData("/api/users/search")]
    [InlineData("/api/assignments/mine")]
    [InlineData("/api/assignments/1/commits")]
    [InlineData("/api/my-repos")]
    [InlineData("/api/notifications/preferences")]
    [InlineData("/api/audit")]
    [InlineData("/api/admin/users/purge-preview")]
    [InlineData("/api/admin/users/1/deletion-impact")]
    public async Task ProtectedEndpoints_AreRefusedAnonymously(string path)
    {
        await using var factory = new WebAppFactory(UnreachableDatabase);
        var client = factory.CreateClient();

        var response = await client.GetAsync(path, TestContext.Current.CancellationToken);

        // refused before the handler runs, so the unreachable database is never touched
        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task UnknownPath_IsRefusedAnonymously()
    {
        await using var factory = new WebAppFactory(UnreachableDatabase);
        var client = factory.CreateClient();

        var response = await client.GetAsync("/api/does-not-exist", TestContext.Current.CancellationToken);

        // the fallback policy also covers requests that match no endpoint, so an anonymous caller cannot probe
        // which routes exist
        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task TeacherPreferenceEndpoint_RejectsStudentsBeforeHandler()
    {
        await using var factory = new WebAppFactory(UnreachableDatabase);
        factory.AuthState.SetUser("IF000050", ["student"]);
        using var client = factory.CreateClient();

        var response = await client.PutAsJsonAsync(
            "/api/me/default-deadline-time",
            new { time = "23:59" },
            TestContext.Current.CancellationToken);

        response.StatusCode.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task TeacherPreferenceEndpoint_RejectsInvalidTimeBeforeDatabaseWork()
    {
        await using var baseFactory = new WebAppFactory(UnreachableDatabase);
        baseFactory.AuthState.SetUser("IF000001", ["teacher"]);
        var cache = Substitute.For<IUserProvisioningCache>();
        cache.Lookup(Arg.Any<ClaimUserData>()).Returns(ProvisioningState.Active);
        await using var factory = baseFactory.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IHostedService>();
            services.AddSingleton(cache);
        }));
        using var client = factory.CreateClient();

        var response = await client.PutAsJsonAsync(
            "/api/me/default-deadline-time",
            new { time = "25:80" },
            TestContext.Current.CancellationToken);

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        response.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
    }

    [Fact]
    public async Task TeacherPreferenceEndpoint_SavesAndCommitsValidTime()
    {
        await using var baseFactory = new WebAppFactory(UnreachableDatabase);
        baseFactory.AuthState.SetUser("IF000001", ["teacher"]);
        var cache = Substitute.For<IUserProvisioningCache>();
        cache.Lookup(Arg.Any<ClaimUserData>()).Returns(ProvisioningState.Active);
        var preferences = Substitute.For<ITeacherPreferencesService>();
        preferences.SetDefaultDeadlineTimeAsync("23:59")
                   .Returns(new ValueTask<OneOf<Success, NotFound>>(new Success()));
        var transaction = Substitute.For<ITransactionProvider>();
        await using var factory = baseFactory.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IHostedService>();
            services.RemoveAll<IUserProvisioningCache>();
            services.RemoveAll<ITeacherPreferencesService>();
            services.RemoveAll<ITransactionProvider>();
            services.AddSingleton(cache);
            services.AddSingleton(preferences);
            services.AddSingleton<ITransactionProvider>(transaction);
        }));
        using var client = factory.CreateClient();

        var response = await client.PutAsJsonAsync(
            "/api/me/default-deadline-time",
            new { time = "23:59" },
            TestContext.Current.CancellationToken);

        response.StatusCode.Should().Be(HttpStatusCode.NoContent);
        await preferences.Received(1).SetDefaultDeadlineTimeAsync("23:59");
        await transaction.Received(1).CommitAsync();
    }

    [Fact]
    public async Task MeEndpoint_ReturnsSavedDefaultDeadlineTime()
    {
        await using var baseFactory = new WebAppFactory(UnreachableDatabase);
        baseFactory.AuthState.SetUser("IF000001", ["teacher"]);
        var cache = Substitute.For<IUserProvisioningCache>();
        cache.Lookup(Arg.Any<ClaimUserData>()).Returns(ProvisioningState.Active);
        var users = Substitute.For<IUserRepository>();
        users.GetTrackedByStudentIdAsync("IF000001")
             .Returns(new ValueTask<User?>(new User
             {
                 Id = 1,
                 StudentId = "IF000001",
                 FirstName = "Test",
                 LastName = "Teacher",
                 Role = Role.Teacher,
                 State = UserState.Active,
                 DefaultDeadlineTime = "23:59"
             }));
        var uow = Substitute.For<IUnitOfWork>();
        uow.UserRepository.Returns(users);
        var credentials = Substitute.For<IGitCredentialService>();
        credentials.GetStatusAsync()
                   .Returns(new ValueTask<OneOf<GitCredentialStatus, NotFound>>(
                       new GitCredentialStatus("IF000001", null, Managed: true)));
        await using var factory = baseFactory.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IHostedService>();
            services.RemoveAll<IUserProvisioningCache>();
            services.RemoveAll<IUnitOfWork>();
            services.RemoveAll<IGitCredentialService>();
            services.AddSingleton(cache);
            services.AddSingleton<IUnitOfWork>(uow);
            services.AddSingleton(credentials);
        }));
        using var client = factory.CreateClient();

        var response = await client.GetAsync("/api/me", TestContext.Current.CancellationToken);

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        using var body = System.Text.Json.JsonDocument.Parse(
            await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        body.RootElement.GetProperty("defaultDeadlineTime").GetString().Should().Be("23:59");
    }

    [Theory]
    [InlineData("/api/courses/0")]
    [InlineData("/api/courses/-1")]
    [InlineData("/api/rosters/0/members")]
    public async Task NonPositiveId_DoesNotAddressAResource(string path)
    {
        await using var factory = new WebAppFactory(UnreachableDatabase);
        var client = factory.CreateClient();
        factory.AuthState.SetUser("teacher-1", ["teacher"]);

        var response = await client.GetAsync(path, TestContext.Current.CancellationToken);

        // the route constraint rejects it, so no handler and therefore no database access happens
        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Theory]
    [InlineData("teacher")]
    [InlineData("student")]
    public async Task DestructiveAdminEndpoints_AreRefusedToNonAdmins(string role)
    {
        await using var factory = new WebAppFactory(UnreachableDatabase);
        var client = factory.CreateClient();
        factory.AuthState.SetUser("IF000001", [role]);

        var response = await client.DeleteAsync("/api/admin/users/1", TestContext.Current.CancellationToken);

        // refused by policy before the handler runs, so the unreachable database is never touched
        response.StatusCode.Should().Be(HttpStatusCode.Forbidden);
    }
}
