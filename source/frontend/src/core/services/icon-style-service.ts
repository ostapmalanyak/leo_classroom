import { computed, Injectable, signal, WritableSignal } from '@angular/core';

const KEY = 'archive-icons';

/**
 * Which pictures the archive tree draws beside a file: the Material Icon Theme set, or the app's plain glyphs.
 *
 * <para>The choice is a taste, not a setting of the assignment, so it lives in this browser only. The archive tree
 * and the account page both read it from here, which is why it sits in a service and not in the component.</para>
 */
@Injectable({ providedIn: 'root' })
export class IconStyleService {
  private readonly plain: WritableSignal<boolean> = signal(read());

  /** True when the reader asked for the plain icons instead of the logo set. */
  public readonly useDefault = this.plain.asReadonly();

  public readonly brand = computed(() => !this.plain());

  public set(useDefault: boolean): void {
    this.plain.set(useDefault);

    try {
      localStorage.setItem(KEY, useDefault ? 'default' : 'brand');
    } catch {
      /* Private windows can refuse storage; the choice then lasts for the visit. */
    }
  }
}

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === 'default';
  } catch {
    return false;
  }
}
