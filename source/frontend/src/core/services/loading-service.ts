import { computed, inject, Injectable, Signal, signal, WritableSignal } from '@angular/core';
import { HttpContext, HttpContextToken, HttpInterceptorFn } from '@angular/common/http';
import { finalize } from 'rxjs';

/** Marks a request the global bar ignores, such as a background poll. */
export const SILENT_REQUEST = new HttpContextToken<boolean>(() => false);

/** The context to pass to a request that must not light up the global bar. */
export function silentRequest(): { context: HttpContext } {
  return { context: new HttpContext().set(SILENT_REQUEST, true) };
}

/**
 * Counts what the app is waiting on (requests, lazy page loads) and drives the global bar at the
 * top of the window.
 *
 * The global bar is the fallback for waits nothing else shows. While any bar on the page is loading,
 * that bar already says the app is busy, so the global one stays away rather than showing the same wait
 * twice: the request behind a page, card or button bar always lights up the global count as well.
 */
@Injectable({ providedIn: 'root' })
export class LoadingService {
  private readonly pending = signal(0);
  private readonly localBars = signal(0);
  private readonly inlineClaims: WritableSignal<readonly symbol[]> = signal([]);
  private readonly pageWaits: WritableSignal<readonly { readonly label: string }[]> = signal([]);

  public readonly busy: Signal<boolean> = computed(() => this.pending() > 0);

  /** The single inline (`slot` / `edge`) bar allowed to render when one or more are loading. */
  public readonly activeInlineId: Signal<symbol | null> = computed(() => this.inlineClaims().at(-1) ?? null);

  /** Incremented on route navigation so every tab/page switch starts a fresh 1-second delay. */
  public readonly navigationEpoch: Signal<number> = computed(() => this.epoch());
  private readonly epoch = signal(0);

  public resetDelay(): void {
    this.epoch.update(value => value + 1);
  }

  /** Whether the global bar shows: something is pending and no bar on the page is showing a wait. */
  public readonly showsGlobal: Signal<boolean> = computed(() =>
    this.pending() > 0 && this.localBars() === 0 && this.pageWaits().length === 0);

  /** Whether the bar at the top of the page shows: a `page` bar is waiting and no inline (`slot`/`edge`) bar is active. */
  public readonly showsPage: Signal<boolean> = computed(() =>
    this.pageWaits().length > 0 && this.inlineClaims().length === 0);

  /** What the bar at the top of the page tells a screen reader: the wait that started last. */
  public readonly pageLabel: Signal<string> = computed(() => this.pageWaits().at(-1)?.label ?? 'Loading');

  /**
   * Claims the single inline (`slot` or `edge`) bar slot. Only the most recent active inline bar renders,
   * and while any inline bar is active, both `top` and `global` stay hidden so at most 1 bar is ever visible.
   */
  public claimInline(id: symbol): () => void {
    this.inlineClaims.update(claims => [...claims, id]);
    let ended = false;

    return () => {
      if (!ended) {
        ended = true;
        this.inlineClaims.update(claims => claims.filter(other => other !== id));
      }
    };
  }

  /**
   * A `page` bar is waiting. Every page bar is drawn once, by the shell, at the top of the page, so it is in
   * the same place on every page however far down its template it sits. Call the returned function once.
   */
  public claimPage(label: string): () => void {
    const wait = { label };
    this.pageWaits.update(waits => [...waits, wait]);
    let ended = false;

    return () => {
      if (!ended) {
        ended = true;
        this.pageWaits.update(waits => waits.filter(other => other !== wait));
      }
    };
  }

  /** Starts a wait; call the returned function exactly once when it is over. */
  public begin(): () => void {
    return this.counted(this.pending);
  }

  /** A bar on the page has started showing a wait; call the returned function exactly once when it stops. */
  public claimLocal(): () => void {
    return this.counted(this.localBars);
  }

  private counted(counter: WritableSignal<number>): () => void {
    counter.update(count => count + 1);
    let ended = false;

    return () => {
      if (!ended) {
        ended = true;
        counter.update(count => Math.max(0, count - 1));
      }
    };
  }

  /** Shows the global bar for as long as the promise runs. */
  public async track<T>(work: Promise<T>): Promise<T> {
    const end = this.begin();
    try {
      return await work;
    } finally {
      end();
    }
  }
}

/** Every backend request shows the global bar unless it was sent with {@link silentRequest}. */
export const loadingInterceptor: HttpInterceptorFn = (request, next) => {
  if (request.context.get(SILENT_REQUEST)) {
    return next(request);
  }

  const end = inject(LoadingService).begin();

  return next(request).pipe(finalize(end));
};
