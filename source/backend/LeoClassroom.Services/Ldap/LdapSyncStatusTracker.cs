using LeoClassroom.Services.Auth;
using LeoClassroom.Shared;

namespace LeoClassroom.Services.Ldap;

public readonly record struct LdapSyncStatus(
    bool IsRunning,
    Instant? StartedAt,
    Instant? CompletedAt,
    Instant NextScheduledAt,
    int LoadedCount,
    int TotalCount,
    SyncOutcome? LastOutcome);

public interface ILdapSyncStatusTracker
{
    public LdapSyncStatus Current { get; }
    public void MarkStarted();
    public void SetProgress(int loaded, int total);
    public void Reset();
    public void MarkCompleted(SyncOutcome outcome);
    public void MarkFailed();
}

internal sealed class LdapSyncStatusTracker(IClock clock, IUserProvisioningCache provisioningCache)
    : ILdapSyncStatusTracker
{
    private readonly Lock _gate = new();
    private bool _isRunning;
    private bool _wasReset;
    private Instant? _startedAt;
    private Instant? _completedAt;
    private int _loadedCount;
    private int _totalCount;
    private SyncOutcome? _lastOutcome;

    public LdapSyncStatus Current
    {
        get
        {
            Instant nextScheduled = ComputeNextScheduledRun();
            int activeCount = provisioningCache.ActiveCount;
            lock (_gate)
            {
                int total = _totalCount > 0 ? _totalCount : activeCount;
                int loaded = _isRunning || _wasReset || _totalCount > 0 ? _loadedCount : activeCount;
                return new LdapSyncStatus(
                    _isRunning, _startedAt, _completedAt, nextScheduled, loaded, total, _lastOutcome);
            }
        }
    }

    public void MarkStarted()
    {
        Instant now = clock.GetCurrentInstant();
        lock (_gate)
        {
            _isRunning = true;
            _wasReset = false;
            _startedAt = now;
            _loadedCount = 0;
            _totalCount = provisioningCache.ActiveCount;
        }
    }

    public void SetProgress(int loaded, int total)
    {
        lock (_gate)
        {
            _loadedCount = loaded;
            _totalCount = total;
        }
    }

    public void Reset()
    {
        int activeCount = provisioningCache.ActiveCount;
        lock (_gate)
        {
            if (_isRunning)
            {
                return;
            }
            _wasReset = true;
            _loadedCount = 0;
            _totalCount = activeCount;
            _startedAt = null;
            _completedAt = null;
            _lastOutcome = null;
        }
    }

    public void MarkCompleted(SyncOutcome outcome)
    {
        Instant now = clock.GetCurrentInstant();
        lock (_gate)
        {
            _isRunning = false;
            _completedAt = now;
            _lastOutcome = outcome;
        }
    }

    public void MarkFailed()
    {
        Instant now = clock.GetCurrentInstant();
        lock (_gate)
        {
            _isRunning = false;
            _completedAt = now;
        }
    }

    private Instant ComputeNextScheduledRun()
    {
        Instant now = clock.GetCurrentInstant();
        ZonedDateTime zonedNow = now.InZone(Const.TimeZone);
        LocalTime syncTime = new(2, 0);
        LocalDate targetDate = zonedNow.TimeOfDay < syncTime
            ? zonedNow.Date
            : zonedNow.Date.PlusDays(1);
        return targetDate.At(syncTime).InZoneLeniently(Const.TimeZone).ToInstant();
    }
}
