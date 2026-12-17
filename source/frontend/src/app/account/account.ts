import { Component, computed, DestroyRef, inject, OnInit, signal, Signal, WritableSignal } from '@angular/core';
import { DatePipe } from '../../core/pipes/date-pipe';
import { MatButton } from '@angular/material/button';
import { LoadingBar } from '../shared/loading-bar/loading-bar';
import { MatIcon } from '@angular/material/icon';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { Instant } from '@js-joda/core';
import { IssuedGitCredential, Me, MeService } from '../../core/services/me-service';
import { SnackbarService } from '../../core/services/snackbar-service';
import { SessionService } from '../../core/auth/session-service';
import { Role } from '../../core/auth/roles';
import { LdapSyncService, LdapSyncStatus } from '../../core/services/ldap-sync-service';
import { forgejoOrigin } from '../../core/auth/auth-config';
import { detectWindows, GitLoginStep } from '../shared/git-login-step/git-login-step';
import { Person, PersonSearch } from '../shared/person-search/person-search';
import { IconStyleService } from '../../core/services/icon-style-service';
import { ThemeService } from '../../core/services/theme-service';
import { LanguageService } from '../../core/services/language-service';
import { TranslatePipe } from '../../core/pipes/translate-pipe';
import { PrankService, PrankTarget } from '../../core/services/prank-service';
import { SteadyLabel } from '../shared/steady-label/steady-label';

@Component({
  selector: 'app-account',
  imports: [SteadyLabel, MatButton, LoadingBar, MatIcon, MatSlideToggle, DatePipe, GitLoginStep, PersonSearch, TranslatePipe],
  templateUrl: './account.html',
  styleUrl: './account.scss'
})
export class Account implements OnInit {
  private readonly meService = inject(MeService);
  private readonly session = inject(SessionService);
  private readonly snackbar = inject(SnackbarService);
  private readonly prank = inject(PrankService);
  private readonly iconStyle = inject(IconStyleService);
  private readonly theme = inject(ThemeService);
  private readonly lang = inject(LanguageService);
  private readonly ldapSync = inject(LdapSyncService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly me: Signal<Me | null> = this.meService.value;
  protected readonly identity = this.session.identity;
  protected readonly loading: WritableSignal<boolean> = signal(false);
  protected readonly resetting: WritableSignal<boolean> = signal(false);
  protected readonly defaultDeadlineTime = signal('');
  protected readonly savingDefaultDeadlineTime = signal(false);

  /** Only ever set from the response of a reset; never fetched, because the backend does not keep it. */
  protected readonly issued: WritableSignal<IssuedGitCredential | null> = signal(null);

  /** True only for teachers, the only ones who may use the prank panel. */
  /** The archive tree's icon set, kept in this browser and changed here or on the upload page. */
  protected readonly useDefaultIcons = this.iconStyle.useDefault;
  protected readonly lightMode = this.theme.lightMode;

  protected setDefaultIcons(useDefault: boolean): void {
    this.iconStyle.set(useDefault);
  }

  protected setLightMode(light: boolean): void {
    this.theme.setLightMode(light);
  }

  protected readonly isWindows = detectWindows();
  protected readonly canPrank = computed(() => this.me()?.canPrank === true);
  protected readonly isTeacher = computed(() =>
    this.session.roles().includes(Role.Teacher) || this.session.roles().includes(Role.Admin));
  protected readonly canViewLdapStatus = this.isTeacher;
  protected readonly canSetDefaultDeadlineTime = this.canViewLdapStatus;
  protected readonly isAdmin = computed(() => this.session.roles().includes(Role.Admin));

  protected readonly ldapStatus = signal<LdapSyncStatus | null>(null);
  protected readonly ldapStatusLoading = signal(false);
  protected readonly ldapStatusFailed = signal(false);
  protected readonly ldapSyncing = signal(false);
  protected readonly ldapRefreshClicks = signal(0);
  protected readonly nowMillis = signal(Date.now());
  private ldapPollTimer: ReturnType<typeof setInterval> | null = null;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;

  protected readonly ldapConfused = computed(() => this.ldapRefreshClicks() >= 12);

  protected readonly nextLdapSyncHours = computed(() => {
    const next = this.ldapStatus()?.nextScheduledAt;
    if (!next) {
      return null;
    }
    const diffMs = Math.max(0, next.toEpochMilli() - this.nowMillis());
    const hours = Math.max(1, Math.round(diffMs / 3_600_000));
    if (this.lang.isGerman()) {
      return hours === 1 ? '1 Stunde' : `${hours} Stunden`;
    }
    return hours === 1 ? '1 hour' : `${hours} hours`;
  });

  protected readonly nextLdapSyncCountdown = computed(() => {
    const next = this.ldapStatus()?.nextScheduledAt;
    if (!next) {
      return null;
    }
    const diffMs = Math.max(0, next.toEpochMilli() - this.nowMillis());
    const totalMinutes = Math.floor(diffMs / 60_000);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    const hUnit = this.lang.isGerman() ? 'Std.' : 'h';
    const mUnit = this.lang.isGerman() ? 'Min.' : 'm';
    if (hours === 0) {
      return `${minutes}${mUnit}`;
    }
    return `${hours}${hUnit} ${minutes}${mUnit}`;
  });

  /** The rail mirrors the page: one entry per panel, in the order the panels appear. */
  protected readonly sections = computed(() => {
    const base = [
      { id: 'profile', label: 'Profile', icon: 'person' },
      { id: 'appearance', label: 'Appearance', icon: 'palette' },
      { id: 'git-password', label: 'Git Password', icon: 'key' }
    ];

    if (!this.isWindows) {
      base.push({ id: 'git-login', label: 'Git Login', icon: 'terminal' });
    }

    if (this.canViewLdapStatus()) {
      base.push({ id: 'ldap-sync', label: 'Fetch Students/Teachers', icon: 'sync' });
    }

    if (this.canPrank()) {
      base.push({ id: 'punish', label: 'Punish', icon: 'sentiment_very_dissatisfied' });
    }

    return base;
  });

  /** The section in view, or the one just picked in the rail while the page scrolls to it. */
  protected readonly active = signal('profile');
  /** While a picked section scrolls into view, the sections it passes must not take the mark. */
  private followingPick = false;
  protected readonly highlighted = signal<string | null>(null);
  private highlightTimer: ReturnType<typeof setTimeout> | null = null;

  /** Everyone a teacher can punish, as the backend last reported them. */
  protected readonly targets = signal<PrankTarget[]>([]);
  protected readonly search = signal('');
  protected readonly prankBusy = signal<string | null>(null);
  protected readonly previewing = this.prank.preview;

  /** What the field in the punish panel shows: a few people, not the whole school. */
  protected readonly matches = computed(() => {
    const term = this.search().trim().toLowerCase();
    if (term.length === 0) {
      return [];
    }

    return this.targets()
      .filter(target => !target.ugly
        && (target.name.toLowerCase().includes(term)
          || target.studentId.toLowerCase().includes(term)
          || (target.email ?? '').toLowerCase().includes(term)
          || (target.schoolClass ?? '').toLowerCase().includes(term)))
      .slice(0, 6);
  });

  protected readonly punished = computed(() => this.targets().filter(target => target.ugly));

  protected readonly neverIssued = computed(() => this.me()?.gitCredentialIssuedAt === null);
  protected readonly forgejoOrigin = signal(forgejoOrigin());

  /** The user's Forgejo profile picture, falling back to initials if unavailable. */
  protected readonly avatarFailed = signal(false);
  protected readonly avatarUrl = computed(() => {
    const id = this.me()?.studentId ?? this.identity()?.studentId;
    return id ? `${this.forgejoOrigin()}/user/avatar/${encodeURIComponent(id)}/128` : null;
  });

  protected readonly roles = computed(() => this.me()?.roles ?? []);

  /** When the password was last generated, for the status pill beside the heading. */
  protected readonly issuedAt = computed(() => this.asDate(this.me()?.gitCredentialIssuedAt ?? null));

  /** The avatar letters: two initials from the display name, or the student id when there is no name. */
  protected readonly initials = computed(() => {
    const name = (this.identity()?.displayName ?? this.me()?.studentId ?? '').trim();
    const parts = name.split(/\s+/).filter((part) => part.length > 0);

    if (parts.length === 0) {
      return '?';
    }

    return parts.length === 1
      ? parts[0].slice(0, 2).toUpperCase()
      : (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  });

  public async ngOnInit(): Promise<void> {
    this.followScroll();
    this.loading.set(true);
    let loadedMe: Me | null = null;
    try {
      loadedMe = await this.meService.load();
    } finally {
      this.loading.set(false);
    }
    this.defaultDeadlineTime.set(loadedMe?.defaultDeadlineTime ?? '');

    // first visit after provisioning: issue the credential straight away so the student leaves this page
    // with something that works, rather than wondering why cloning asks for a password they never had
    if (this.neverIssued() && (this.me()?.gitCredentialManaged ?? false)) {
      await this.reset();
    }

    this.destroyRef.onDestroy(() => {
      this.stopLdapPolling();
      if (this.countdownTimer !== null) {
        clearInterval(this.countdownTimer);
        this.countdownTimer = null;
      }
    });

    if (this.canViewLdapStatus()) {
      this.countdownTimer = setInterval(() => this.nowMillis.set(Date.now()), 30_000);
      await this.refreshLdapStatus();
    }

    if (this.canPrank()) {
      await this.loadTargets();
    }
  }

  protected async saveDefaultDeadlineTime(): Promise<void> {
    this.savingDefaultDeadlineTime.set(true);
    try {
      await this.meService.setDefaultDeadlineTime(this.defaultDeadlineTime() || null);
      this.snackbar.show('Default deadline time saved');
    } catch {
      this.snackbar.show('Could not save the default deadline time');
    } finally {
      this.savingDefaultDeadlineTime.set(false);
    }
  }

  protected async handleRefreshLdapClicked(): Promise<void> {
    this.ldapRefreshClicks.update(count => count + 1);
    await this.refreshLdapStatus();
  }

  protected async resetLdapRefreshClicks(): Promise<void> {
    this.ldapRefreshClicks.set(0);
    const status = await this.ldapSync.reset();
    if (status !== null) {
      this.ldapStatusFailed.set(false);
      this.ldapStatus.set(status);
    }
  }

  protected async refreshLdapStatus(): Promise<void> {
    this.ldapStatusLoading.set(true);
    try {
      const status = await this.ldapSync.getStatus();
      if (status !== null) {
        this.ldapStatusFailed.set(false);
        this.ldapStatus.set(status);
        if (status.isRunning) {
          this.startLdapPolling();
        } else {
          this.stopLdapPolling();
        }
      } else {
        this.ldapStatusFailed.set(true);
      }
    } finally {
      this.ldapStatusLoading.set(false);
    }
  }

  protected async triggerLdapSync(): Promise<void> {
    this.ldapSyncing.set(true);
    this.startLdapPolling();
    try {
      const outcome = await this.ldapSync.run();
      if (outcome === null) {
        this.snackbar.show('Could not sync LDAP users and rosters');
      } else if (outcome.ldapError) {
        this.snackbar.show(`LDAP sync failed: ${outcome.ldapError}`);
      } else {
        this.snackbar.show(
          `LDAP sync complete: ${outcome.created} created, ${outcome.updated} updated, `
          + `${outcome.reactivated} reactivated, ${outcome.softDeleted} deactivated.`);
      }
    } finally {
      this.ldapSyncing.set(false);
      await this.refreshLdapStatus();
    }
  }

  private startLdapPolling(): void {
    if (this.ldapPollTimer !== null) {
      return;
    }
    this.ldapPollTimer = setInterval(() => {
      void this.refreshLdapStatus();
    }, 3000);
  }

  private stopLdapPolling(): void {
    if (this.ldapPollTimer !== null) {
      clearInterval(this.ldapPollTimer);
      this.ldapPollTimer = null;
    }
  }

  /** The punish rows are people like any other; the shared picker only needs what it renders. */
  protected people(targets: readonly PrankTarget[]): Person[] {
    return targets.map(target => ({
      studentId: target.studentId,
      name: target.name,
      schoolClass: target.schoolClass,
      email: target.email
    }));
  }

  private async loadTargets(): Promise<void> {
    try {
      this.targets.set(await this.prank.list());
    } catch {
      this.snackbar.show('Could not load the list of people');
    }
  }

  /** Switches one person onto the broken interface, or takes it away again. */
  protected async toggle(studentId: string): Promise<void> {
    const target = this.targets().find(entry => entry.studentId === studentId);
    if (target === undefined) {
      return;
    }

    this.prankBusy.set(studentId);
    try {
      const updated = await this.prank.set(studentId, !target.ugly);
      this.targets.update(all => all.map(entry => entry.studentId === updated.studentId ? updated : entry));
      this.search.set('');
    } catch {
      this.snackbar.show('Could not change that person');
    } finally {
      this.prankBusy.set(null);
    }
  }

  /** Looks at the broken interface here, without touching anyone's account. */
  protected togglePreview(): void {
    this.prank.preview.update(open => !open);
  }

  protected goTo(id: string): void {
    this.active.set(id);
    this.followingPick = true;
    // scrollend does not fire when nothing had to move, and not in every browser
    setTimeout(() => this.followingPick = false, 1000);
    this.highlighted.set(null);
    if (this.highlightTimer !== null) {
      clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    }
    setTimeout(() => {
      this.highlighted.set(id);
      this.highlightTimer = setTimeout(() => {
        this.highlighted.set(null);
        this.highlightTimer = null;
      }, 1200);
    }, 0);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /** Marks the section in view while the reader scrolls: the last one whose top passed the upper third. */
  private followScroll(): void {
    const scroller = document.querySelector<HTMLElement>('.shell-content');
    if (scroller === null) {
      return;
    }

    const onScroll = (): void => {
      if (this.followingPick) {
        return;
      }
      const ids = this.sections().map(section => section.id);
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) {
        this.active.set(ids[ids.length - 1]);

        return;
      }
      const line = scroller.getBoundingClientRect().top + scroller.clientHeight / 3;
      const passed = ids.filter(id => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= line);
      this.active.set(passed.at(-1) ?? ids[0]);
    };
    const onScrollEnd = (): void => {
      this.followingPick = false;
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    scroller.addEventListener('scrollend', onScrollEnd);
    this.destroyRef.onDestroy(() => {
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('scrollend', onScrollEnd);
    });
  }

  protected async reset(): Promise<void> {
    this.resetting.set(true);
    try {
      this.issued.set(await this.meService.resetGitCredential());
    } catch {
      this.snackbar.show('Could not generate a git password. Please try again.');
    } finally {
      this.resetting.set(false);
    }
  }

  protected async copy(value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      this.snackbar.show('Copied to the clipboard');
    } catch {
      this.snackbar.show('Could not copy — select the text and copy it manually');
    }
  }

  protected asDate(instant: Instant | null): Date | null {
    return instant === null ? null : new Date(instant.toEpochMilli());
  }
}
