import {
  ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, InputSignal, signal
} from '@angular/core';
import { MatProgressBar } from '@angular/material/progress-bar';
import { LoadingService } from '../../../core/services/loading-service';

/**
 * Only `inline` and `compact` take room in the layout; every other variant overlays it, so a bar that
 * comes and goes never moves the content around it.
 *
 * - `page` (default): a bare bar while a page or section loads. The element is always zero high: the
 *   bar hangs over the space below it.
 * - `edge`: a bare bar along the bottom edge of the nearest positioned ancestor, for an action on a card,
 *   row or dialog. Give that container the `loading-edge` class (see `_patterns.scss`) and say what is
 *   happening on the button itself ("Accepting…").
 * - `inline`: the bar with a message and hint, in the flow. Only where it replaces content of its own
 *   size, or where it is the whole content of a section that is loading.
 * - `compact`: a thinner `inline`.
 * - `global`: the hairline fixed to the top of the window; the app shell owns the only one.
 */
export type LoadingBarVariant = 'page' | 'edge' | 'inline' | 'compact' | 'global';

/**
 * The one loading bar of the app. Every place that waits on the backend shows this, so the waits
 * look and read the same everywhere.
 *
 * ```html
 * <mat-card class="loading-edge">
 *   …<button [disabled]="publishing()">{{ publishing() ? 'Publishing…' : 'Publish' }}</button>
 *   <app-loading-bar variant="edge" [loading]="publishing()" label="Publishing the assignment" />
 * </mat-card>
 * ```
 */
@Component({
  selector: 'app-loading-bar',
  imports: [MatProgressBar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.loading-bar-host--page]': "variant() === 'page'",
    '[class.loading-bar-host--edge]': "variant() === 'edge'",
    '[class.loading-bar-host--flow]': "variant() === 'inline' || variant() === 'compact'",
    '[class.loading-bar-host--global]': "variant() === 'global'"
  },
  template: `
    @if (visible()) {
      <div [class]="'loading-bar loading-bar--' + variant()"
           role="status" aria-live="polite">
        <mat-progress-bar [mode]="mode()" [value]="clampedValue()"
                          [attr.aria-label]="ariaLabel()" />
        @if (showsText() && (message() || hint())) {
          <div class="loading-bar__text">
            @if (message(); as text) {
              <p class="loading-bar__message">{{ text }}</p>
            }
            @if (hint(); as text) {
              <p class="loading-bar__hint">{{ text }}</p>
            }
          </div>
        } @else if (message(); as text) {
          <!-- The overlaying variants have no room for text; screen readers still hear it. -->
          <span class="loading-bar__sr">{{ text }}</span>
        }
      </div>
    }
  `,
  styleUrl: './loading-bar.scss'
})
export class LoadingBar {
  private readonly destroyRef = inject(DestroyRef);

  /** Whether the wait is on. Defaults to true, so a bar wrapped in its own `@if` needs no binding. */
  public readonly loading: InputSignal<boolean> = input(true);

  /** What is happening, shown under the bar ("Setting up your repository…"). */
  public readonly message: InputSignal<string | null | undefined> = input<string | null | undefined>(null);

  /** A second, quieter line, typically how long the wait takes. */
  public readonly hint: InputSignal<string | null | undefined> = input<string | null | undefined>(null);

  public readonly variant: InputSignal<LoadingBarVariant> = input<LoadingBarVariant>('page');

  /** Progress in percent; leaving it out (or null) keeps the bar indeterminate. */
  public readonly value: InputSignal<number | null | undefined> = input<number | null | undefined>(null);

  /** Screen reader text; falls back to the message, then to "Loading". */
  public readonly label: InputSignal<string | null | undefined> = input<string | null | undefined>(null);

  /** Waits this long (ms) before showing, so a request that answers at once never flashes a bar. */
  public readonly delay: InputSignal<number> = input(0);

  private readonly delayed = signal(false);
  private timer: ReturnType<typeof setTimeout> | null = null;

  protected readonly visible = computed(() => this.loading() && (this.delay() <= 0 || this.delayed()));
  protected readonly mode = computed(() => (this.value() ?? null) === null ? 'indeterminate' : 'determinate');
  protected readonly clampedValue = computed(() => Math.min(100, Math.max(0, this.value() ?? 0)));
  protected readonly ariaLabel = computed(() => this.label() || this.message() || 'Loading');
  protected readonly showsText = computed(() => this.variant() === 'inline' || this.variant() === 'compact');

  public constructor() {
    const loadingService = inject(LoadingService);
    // While this bar is on, the global one stays away (see LoadingService). It claims from the moment it
    // is loading, not from when it appears: during its delay neither bar shows, which is what the delay is for.
    effect(onCleanup => {
      if (this.variant() !== 'global' && this.loading()) {
        onCleanup(loadingService.claimLocal());
      }
    });
    effect(() => {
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
