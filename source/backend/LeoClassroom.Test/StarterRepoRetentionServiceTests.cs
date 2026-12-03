using LeoClassroom.Persistence.Model;
using LeoClassroom.Persistence.Repositories;
using LeoClassroom.Persistence.Util;
using LeoClassroom.Services;
using LeoClassroom.Services.Audit;
using LeoClassroom.Services.Forgejo;
using LeoClassroom.Services.Notifications;
using LeoClassroom.Services.Util;
using LeoClassroom.Shared;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NSubstitute;
using OneOf;
using OneOf.Types;

namespace LeoClassroom.Test;

public sealed class StarterRepoRetentionServiceTests
{
    private const string StarterUrl = "http://forgejo.test/course-7/Starter.git";
    private static readonly Instant Now = Instant.FromUtc(2030, 1, 10, 1, 45);

    private readonly IUnitOfWork _uow = Substitute.For<IUnitOfWork>();
    private readonly IStarterRepoRepository _repo = Substitute.For<IStarterRepoRepository>();
    private readonly IForgejoClient _forgejo = Substitute.For<IForgejoClient>();
    private readonly INotificationService _notifications = Substitute.For<INotificationService>();
    private readonly IAuditLog _audit = Substitute.For<IAuditLog>();
    private readonly StarterRepoRetentionService _sut;

    public StarterRepoRetentionServiceTests()
    {
        _uow.StarterRepoRepository.Returns(_repo);
        var clock = Substitute.For<IClock>();
        clock.GetCurrentInstant().Returns(Now);
        IOptions<ForgejoSettings> settings = Options.Create(new ForgejoSettings
        {
            BaseUrl = "http://forgejo.test", AdminToken = "t", WebhookSecret = "s", WebhookTargetUrl = "http://h"
        });
        _sut = new StarterRepoRetentionService(_uow, _forgejo, _notifications, _audit, clock, settings,
                                               Substitute.For<ILogger<StarterRepoRetentionService>>());
        _forgejo.GetRepoAsync("course-7", "starter")
                .Returns(new ValueTask<OneOf<ForgejoRepo, NotFound, ForgejoError>>(
                    new ForgejoRepo(1, "starter", "course-7/starter", "clone", "html", "main")));
        _forgejo.DeleteRepoAsync("course-7", "starter")
                .Returns(new ValueTask<OneOf<Success, ForgejoError>>(new Success()));
    }

    private void GivenUsages(params StarterUsage[] usages) =>
        _repo.GetUsagesAsync(null).Returns(new ValueTask<IReadOnlyCollection<StarterUsage>>(usages));

    private void GivenTracked(params StarterRepoRetention[] rows) =>
        _repo.GetAllTrackedAsync().Returns(new ValueTask<IReadOnlyCollection<StarterRepoRetention>>(rows));

    private static StarterUsage Usage(string? url = StarterUrl, Instant? lastAcceptedAt = null) =>
        new(11, "Linked lists", 7, "Algorithms", null, url, lastAcceptedAt, false);

    private static StarterRepoRetention Tracked(Instant since, Instant? extendedUntil = null) =>
        new() { Owner = "course-7", Name = "starter", TrackedSince = since, ExtendedUntil = extendedUntil };

    [Fact]
    public async Task Run_NewStarter_StartsItsClockAndDeletesNothing()
    {
        GivenUsages(Usage());
        GivenTracked();

        int deleted = await _sut.RunAsync();

        deleted.Should().Be(0);
        _repo.Received(1).Add(Arg.Is<StarterRepoRetention>(r => r.Owner == "course-7" && r.Name == "starter"
                                                                && r.TrackedSince == Now));
        await _forgejo.DidNotReceive().DeleteRepoAsync(Arg.Any<string>(), Arg.Any<string>());
    }

    [Fact]
    public async Task Run_StarterOutsideOurForgejo_IsNotTracked()
    {
        GivenUsages(Usage("https://github.com/someone/starter"));
        GivenTracked();

        await _sut.RunAsync();

        _repo.DidNotReceive().Add(Arg.Any<StarterRepoRetention>());
    }

    [Fact]
    public async Task Run_RowOfRepoNoLongerUsedAsStarter_IsDropped()
    {
        GivenUsages();
        StarterRepoRetention stale = Tracked(Now.Minus(Duration.FromDays(1000)));
        GivenTracked(stale);

        int deleted = await _sut.RunAsync();

        deleted.Should().Be(0);
        _repo.Received(1).Remove(stale);
        await _forgejo.DidNotReceive().DeleteRepoAsync(Arg.Any<string>(), Arg.Any<string>());
    }

    [Fact]
    public async Task Run_UnusedForTwoYears_DeletesAuditsAndRestartsTheClock()
    {
        Instant longAgo = Instant.FromUtc(2027, 1, 1, 0, 0);
        GivenUsages(Usage(lastAcceptedAt: longAgo));
        StarterRepoRetention row = Tracked(longAgo, extendedUntil: longAgo);
        GivenTracked(row);

        int deleted = await _sut.RunAsync();

        deleted.Should().Be(1);
        await _forgejo.Received(1).DeleteRepoAsync("course-7", "starter");
        await _audit.Received(1).RecordAsync(AuditAction.StarterRepoAutoDeleted, "StarterRepo", "course-7/starter",
                                             Arg.Any<IReadOnlyDictionary<string, string>?>());
        row.TrackedSince.Should().Be(Now);
        row.ExtendedUntil.Should().BeNull();
    }

    [Fact]
    public async Task Run_UsedRecently_IsKept()
    {
        GivenUsages(Usage(lastAcceptedAt: Now.Minus(Duration.FromDays(300))));
        GivenTracked(Tracked(Instant.FromUtc(2025, 1, 1, 0, 0)));

        int deleted = await _sut.RunAsync();

        deleted.Should().Be(0);
        await _forgejo.DidNotReceive().DeleteRepoAsync(Arg.Any<string>(), Arg.Any<string>());
        await _notifications.DidNotReceive().EnqueueStarterDeletionWarningAsync(
            Arg.Any<string>(), Arg.Any<Instant>(), Arg.Any<long>(), Arg.Any<IReadOnlyCollection<StarterRecipient>>());
    }

    [Fact]
    public async Task Run_ExtendedButDueWithinThirtyDays_WarnsTheTeachersInsteadOfDeleting()
    {
        Instant extendedUntil = Now.Plus(Duration.FromDays(10));
        GivenUsages(Usage());
        GivenTracked(Tracked(Instant.FromUtc(2026, 1, 1, 0, 0), extendedUntil));
        StarterRecipient[] teachers = [new(3, "teacher@school.at")];
        _repo.GetTeacherRecipientsAsync(Arg.Any<IReadOnlyCollection<long>>())
             .Returns(new ValueTask<IReadOnlyCollection<StarterRecipient>>(teachers));

        int deleted = await _sut.RunAsync();

        deleted.Should().Be(0);
        await _forgejo.DidNotReceive().DeleteRepoAsync(Arg.Any<string>(), Arg.Any<string>());
        await _notifications.Received(1).EnqueueStarterDeletionWarningAsync("course-7/starter", extendedUntil, 11,
                                                                            teachers);
    }

    [Fact]
    public async Task Run_ExpiredButForgejoUnreachable_TriesAgainTomorrow()
    {
        Instant since = Instant.FromUtc(2026, 1, 1, 0, 0);
        GivenUsages(Usage());
        StarterRepoRetention row = Tracked(since);
        GivenTracked(row);
        _forgejo.GetRepoAsync("course-7", "starter")
                .Returns(new ValueTask<OneOf<ForgejoRepo, NotFound, ForgejoError>>(new ForgejoError(502, "down")));

        int deleted = await _sut.RunAsync();

        deleted.Should().Be(0);
        await _forgejo.DidNotReceive().DeleteRepoAsync(Arg.Any<string>(), Arg.Any<string>());
        row.TrackedSince.Should().Be(since);
    }

    [Fact]
    public async Task Run_ExpiredButDeleteFails_KeepsTheClock()
    {
        Instant since = Instant.FromUtc(2026, 1, 1, 0, 0);
        GivenUsages(Usage());
        StarterRepoRetention row = Tracked(since);
        GivenTracked(row);
        _forgejo.DeleteRepoAsync("course-7", "starter")
                .Returns(new ValueTask<OneOf<Success, ForgejoError>>(new ForgejoError(500, "boom")));

        int deleted = await _sut.RunAsync();

        deleted.Should().Be(0);
        row.TrackedSince.Should().Be(since);
        await _audit.DidNotReceive().RecordAsync(AuditAction.StarterRepoAutoDeleted, Arg.Any<string>(),
                                                 Arg.Any<string?>(), Arg.Any<IReadOnlyDictionary<string, string>?>());
    }

    [Fact]
    public async Task Run_ExpiredButAlreadyGone_RestartsTheClockWithoutDeleting()
    {
        GivenUsages(Usage());
        StarterRepoRetention row = Tracked(Instant.FromUtc(2026, 1, 1, 0, 0));
        GivenTracked(row);
        _forgejo.GetRepoAsync("course-7", "starter")
                .Returns(new ValueTask<OneOf<ForgejoRepo, NotFound, ForgejoError>>(new NotFound()));

        int deleted = await _sut.RunAsync();

        deleted.Should().Be(0);
        await _forgejo.DidNotReceive().DeleteRepoAsync(Arg.Any<string>(), Arg.Any<string>());
        row.TrackedSince.Should().Be(Now);
    }
}
