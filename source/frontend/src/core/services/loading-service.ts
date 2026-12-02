import { computed, inject, Injectable, Signal, signal } from '@angular/core';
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
 */
@Injectable({ providedIn: 'root' })
export class LoadingService {
  private readonly pending = signal(0);

  public readonly busy: Signal<boolean> = computed(() => this.pending() > 0);

  /** Starts a wait; call the returned function exactly once when it is over. */
  public begin(): () => void {
    this.pending.update(count => count + 1);
    let ended = false;

    return () => {
      if (!ended) {
        ended = true;
        this.pending.update(count => Math.max(0, count - 1));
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
