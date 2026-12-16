import { afterEveryRender, Component, computed, DestroyRef, inject, signal, Signal } from '@angular/core';
import {
  NavigationCancel, NavigationEnd, NavigationError, NavigationStart, Router, RouterLink, RouterLinkActive,
  RouterOutlet
} from '@angular/router';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { filter } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SessionService } from '../../../core/auth/session-service';
import { Role } from '../../../core/auth/roles';
import { NavEntry, navEntries, visibleNavEntries } from '../../../core/util/navigation';
import { SearchPaletteService } from '../../../core/services/search-palette-service';
import { forgejoOrigin } from '../../../core/auth/auth-config';
import { NotificationBell } from '../../shared/notification-bell/notification-bell';
import { SearchPalette } from '../../shared/search-palette/search-palette';
import { LoadingBar } from '../../shared/loading-bar/loading-bar';
import { LoadingService } from '../../../core/services/loading-service';
import { ThemeService } from '../../../core/services/theme-service';
import { LanguageService, searchShortcutLabel } from '../../../core/services/language-service';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';
import { ChangelogService } from '../../shared/changelog-dialog/changelog-service';
import { appVersion } from '../../../core/util/changelog';
import { SteadyLabel } from '../../shared/steady-label/steady-label';

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet, RouterLink, RouterLinkActive, MatIcon, MatMenu, MatMenuItem, MatMenuTrigger, MatTooltip,
    NotificationBell, SearchPalette, LoadingBar, SteadyLabel, TranslatePipe
  ],
  templateUrl: './app-shell.html',
  styleUrl: './app-shell.scss'
})
export class AppShell {
  protected readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly palette = inject(SearchPaletteService);
  protected readonly loading = inject(LoadingService);
  private readonly theme = inject(ThemeService);
  private readonly lang = inject(LanguageService);
  protected readonly changelog = inject(ChangelogService);
  protected readonly version = appVersion;
  private endNavigation: (() => void) | null = null;

  protected readonly entries: Signal<NavEntry[]> =
    computed(() => visibleNavEntries(navEntries, this.session.roles()));

  protected readonly isAdmin = computed(() => this.session.roles().includes(Role.Admin));

  /** The path of the page that is open, so the navigation can mark the current entry. */
  protected readonly url = signal(this.router.url);

  /** The menu of the links under the bar on a phone. */
  protected readonly menuOpen = signal(false);

  /** Whether the opt-in light theme (`data-theme="light"` on `<html>`) is active. */
  protected readonly lightMode = this.theme.lightMode;
  protected readonly isGerman = this.lang.isGerman;

  protected readonly forgejoUrl = forgejoOrigin();

  /** The signed-in user's Forgejo profile picture, falling back to initials if unavailable. */
  protected readonly avatarFailed = signal(false);
  protected readonly avatarUrl = computed(() => {
    const id = this.session.identity()?.studentId;
    return id ? `${this.forgejoUrl}/user/avatar/${encodeURIComponent(id)}/128` : null;
  });

  /** The initials of the signed in user on the avatar. */
  protected readonly initials = computed(() => {
    const name = this.session.identity()?.displayName ?? '';
    const parts = name.split(' ').filter(part => part.length > 0);

    if (parts.length === 0) {
      return '?';
    }

    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  });

  /** The role of the signed in user, for the badge in the menu of the avatar. */
  protected readonly roleLabel = computed(() => {
    const roles = this.session.roles();

    return roles.includes(Role.Admin) || roles.includes(Role.Teacher) ? 'Teacher' : 'Student';
  });

  /** Where the underline of the current page sits in the navbar; null while no link is current. */
  protected readonly ink = signal<{ left: number; width: number } | null>(null, {
    equal: (a, b) => a?.left === b?.left && a?.width === b?.width
  });
  /** Off until the underline has its first place, so it does not slide in from the left edge on load. */
  protected readonly inkSlides = signal(false);

  constructor() {
    this.rememberReturnUrl(this.router.url);

    // The active link changes after a navigation and the link widths after a language switch: both render.
    afterEveryRender(() => this.placeInk());
    const onResize = (): void => this.placeInk();
    window.addEventListener('resize', onResize);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('resize', onResize));

    // The subscription lives in the constructor: takeUntilDestroyed needs an injection
    // context, and there is none in a lifecycle hook.
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      takeUntilDestroyed()
    ).subscribe(event => {
      this.url.set(event.urlAfterRedirects);
      this.menuOpen.set(false);
      this.rememberReturnUrl(event.urlAfterRedirects);
    });

    // Pages load lazily the first time they are opened, so the global bar covers that wait as well.
    this.router.events.pipe(takeUntilDestroyed()).subscribe(event => {
      if (event instanceof NavigationStart) {
        this.loading.resetDelay();
        this.endNavigation?.();
        this.endNavigation = this.loading.begin();
      } else if (event instanceof NavigationEnd || event instanceof NavigationCancel
        || event instanceof NavigationError) {
        this.endNavigation?.();
        this.endNavigation = null;
      }
    });
  }

  private placeInk(): void {
    const link = document.querySelector<HTMLElement>('.navbar__links .navbar-link.is-active');
    const place = link === null ? null : { left: link.offsetLeft, width: link.offsetWidth };
    this.ink.set(place);
    if (place !== null && !this.inkSlides()) {
      requestAnimationFrame(() => this.inkSlides.set(true));
    }
  }

  protected setLanguage(language: 'en' | 'de'): void {
    this.lang.setLanguage(language);
  }

  /** Toggles between the default dark theme and the opt-in light theme. */
  protected toggleTheme(): void {
    this.theme.toggle();
  }

  /** The avatar menu ends the session. */
  protected async logout(): Promise<void> {
    await this.session.logout();
  }

  protected toggleLanguage(): void {
    this.lang.toggle();
  }

  /** The search button in the bar opens the palette of every page. */
  protected openSearch(): void {
    this.palette.open();
  }

  /** The label of the search button says which shortcut opens it. */
  protected readonly searchShortcut = computed(() => searchShortcutLabel());

  /** The entry of the navigation that belongs to the page that is open. */
  protected isCurrent(entry: NavEntry): boolean {
    if (entry.route === '/') {
      return this.url().startsWith('/home');
    }

    return this.url().startsWith(entry.route);
  }

  /** Stores the current Leo Classroom URL in a shared cookie so Forgejo's back link returns here. */
  private rememberReturnUrl(path: string): void {
    try {
      const target = new URL(path, window.location.origin).href;
      document.cookie = `leo-return-url=${encodeURIComponent(target)}; path=/; max-age=86400; SameSite=Lax`;
    } catch {
      // Ignore cookie errors in restricted browsing contexts.
    }
  }
}
