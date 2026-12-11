import { Component, computed, inject, OnInit, signal, Signal, WritableSignal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MatButton } from '@angular/material/button';
import { LoadingBar } from '../shared/loading-bar/loading-bar';
import { MatIcon } from '@angular/material/icon';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { Instant } from '@js-joda/core';
import { IssuedGitCredential, Me, MeService } from '../../core/services/me-service';
import { SnackbarService } from '../../core/services/snackbar-service';
import { SessionService } from '../../core/auth/session-service';
import { forgejoOrigin } from '../../core/auth/auth-config';
import { GitLoginStep } from '../shared/git-login-step/git-login-step';
import { Person, PersonSearch } from '../shared/person-search/person-search';
import { IconStyleService } from '../../core/services/icon-style-service';
import { ThemeService } from '../../core/services/theme-service';
import { PrankService, PrankTarget } from '../../core/services/prank-service';

@Component({
  selector: 'app-account',
  imports: [MatButton, LoadingBar, MatIcon, MatSlideToggle, DatePipe, GitLoginStep, PersonSearch],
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

  protected readonly me: Signal<Me | null> = this.meService.value;
  protected readonly identity = this.session.identity;
  protected readonly loading: WritableSignal<boolean> = signal(false);
  protected readonly resetting: WritableSignal<boolean> = signal(false);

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

  protected readonly canPrank = computed(() => this.me()?.canPrank === true);

  /** The rail mirrors the page: one entry per panel, in the order the panels appear. */
  protected readonly sections = computed(() => {
    const base = [
      { id: 'profile', label: 'Profile', icon: 'person' },
      { id: 'appearance', label: 'Appearance', icon: 'palette' },
      { id: 'git-password', label: 'Git password', icon: 'key' },
      { id: 'git-login', label: 'Git login', icon: 'terminal' }
    ];

    return this.canPrank()
      ? [...base, { id: 'punish', label: 'Punish', icon: 'sentiment_very_dissatisfied' }]
      : base;
  });

  /** The section the reader picked. The rail marks it until another is picked. */
  protected readonly active = signal('profile');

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
    this.loading.set(true);
    try {
      await this.meService.load();
    } finally {
      this.loading.set(false);
    }

    // first visit after provisioning: issue the credential straight away so the student leaves this page
    // with something that works, rather than wondering why cloning asks for a password they never had
    if (this.neverIssued() && (this.me()?.gitCredentialManaged ?? false)) {
      await this.reset();
    }

    if (this.canPrank()) {
      await this.loadTargets();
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
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
