import {
  ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, InputSignal, signal
} from '@angular/core';
import { MatProgressBar } from '@angular/material/progress-bar';
import { LoadingService } from '../../../core/services/loading-service';

/**
 * Where a wait shows. A bar that comes and goes never moves the content around it: only `slot` takes room,
 * and it takes it whether or not it is loading.
 *
 * - `page` (default): every wait of a page - loading it, saving it, accepting, searching. The element itself
 *   draws nothing: the shell draws one bar at the top of the page (`top`), so every page shows its waits in
 *   the same place, with the same space around it, and it stays in view while the page scrolls. Say what is
 *   happening on the button itself ("Accepting…").
 * - `slot`: a wait that belongs to one section of the page and is better shown there, such as setting up the
 *   student's repository under Accept: the bar is as wide as the section the repository details will fill.
 *   The element keeps a row of its own (the bar and the space above it) even while idle, so nothing moves.
 *   Use it only where the section is the point of the page; everything else is `page`.
 * - `edge`: a wait inside a dialog, which covers the page and its bar. The bar runs along the top edge of the
 *   dialog: put it first in the dialog's root and give that root the `loading-edge` class (`_patterns.scss`).
 * - `top`: the bar the shell draws for the `page` waits. Only the app shell uses it.
 * - `global`: the hairline fixed to the top of the window for waits nothing else shows; the shell owns it.
 */
export type LoadingBarVariant = 'page' | 'slot' | 'edge' | 'top' | 'global';

/**
 * The one loading bar of the app. Every place that waits on the backend shows this, so the waits
 * look and read the same everywhere.
 *
 * ```html
 * <button [disabled]="publishing()">{{ publishing() ? 'Publishing…' : 'Publish' }}</button>
 * <app-loading-bar [loading]="publishing()" label="Publishing the assignment" />
 * ```
 */
@Component({
  selector: 'app-loading-bar',
  imports: [MatProgressBar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.loading-bar-host--page]': "variant() === 'page'",
    '[class.loading-bar-host--slot]': "variant() === 'slot'",
    '[class.loading-bar-host--edge]': "variant() === 'edge'",
    '[class.loading-bar-host--top]': "variant() === 'top'",
    '[class.loading-bar-host--global]': "variant() === 'global'"
  },
  template: `
    @if (renders()) {
      <div [class]="'loading-bar loading-bar--' + variant()" role="status" aria-live="polite">
        <mat-progress-bar [mode]="mode()" [value]="clampedValue()" [attr.aria-label]="ariaLabel()" />
        <span class="loading-bar__sr">{{ ariaLabel() }}</span>
      </div>
    }
  `,
  styleUrl: './loading-bar.scss'
})
export class LoadingBar {
  private readonly destroyRef = inject(DestroyRef);
  private readonly loadingService = inject(LoadingService);
  private readonly instanceId = Symbol('loading-bar');

  /** Whether the wait is on. Defaults to true, so a bar wrapped in its own `@if` needs no binding. */
  public readonly loading: InputSignal<boolean> = input(true);

  /** What is happening ("Setting up your repository"), read out to screen readers. */
  public readonly message: InputSignal<string | null | undefined> = input<string | null | undefined>(null);

  public readonly variant: InputSignal<LoadingBarVariant> = input<LoadingBarVariant>('page');

  /** Progress in percent; leaving it out (or null) keeps the bar indeterminate. */
  public readonly value: InputSignal<number | null | undefined> = input<number | null | undefined>(null);

  /** Screen reader text; falls back to the message, then to "Loading". */
  public readonly label: InputSignal<string | null | undefined> = input<string | null | undefined>(null);

  /** Waits this long (ms) before showing, so a request that answers quickly never flashes a bar. */
  public readonly delay: InputSignal<number> = input(1000);

  private readonly delayed = signal(false);
  private timer: ReturnType<typeof setTimeout> | null = null;

  protected readonly visible = computed(() => this.loading() && (this.delay() <= 0 || this.delayed()));
  protected readonly renders = computed(() => {
    if (!this.visible()) {
      return false;
    }

    const variant = this.variant();
    if (variant === 'page') {
      return false;
    }
    if (variant === 'slot' || variant === 'edge') {
      return this.loadingService.activeInlineId() === this.instanceId;
    }

    return true;
  });
  protected readonly mode = computed(() => (this.value() ?? null) === null ? 'indeterminate' : 'determinate');
  protected readonly clampedValue = computed(() => Math.min(100, Math.max(0, this.value() ?? 0)));
  protected readonly ariaLabel = computed(() => this.label() || this.message() || 'Loading');

  public constructor() {
    const loadingService = this.loadingService;
    // While this bar is on, the global one stays away (see LoadingService). It claims from the moment it
    // is loading, not from when it appears: during its 1s delay neither bar shows.
    effect(onCleanup => {
      if (this.variant() !== 'global' && this.variant() !== 'top' && this.loading()) {
        onCleanup(loadingService.claimLocal());
      }
    });
    // Inline (`slot` / `edge`) bars take exclusive priority over `top`, `global`, and any other inline bar.
    effect(onCleanup => {
      const variant = this.variant();
      if ((variant === 'slot' || variant === 'edge') && this.loading()) {
        onCleanup(loadingService.claimInline(this.instanceId));
      }
    });
    // A page bar is drawn by the shell, at the top of the page.
    effect(onCleanup => {
      if (this.variant() === 'page' && this.loading()) {
        onCleanup(loadingService.claimPage(this.ariaLabel()));
      }
    });
    effect(() => {
      // Re-reading navigationEpoch guarantees every route/tab switch restarts the 1-second wait from zero.
      loadingService.navigationEpoch();
      const loading = this.loading();
      const delay = this.delay();
      this.clearTimer();
      this.delayed.set(false);
      if (loading && delay > 0) {
        this.timer = setTimeout(() => this.delayed.set(true), delay);
      }
    });
    this.destroyRef.onDestroy(() => this.clearTimer());
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
