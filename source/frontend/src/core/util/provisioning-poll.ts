import { DestroyRef } from '@angular/core';

/**
 * The backend creates a student's repository in the background after an accept, so a list that shows
 * "Setting up your repository" asks again until nothing is set up any more. Call the returned function
 * whenever the list changed (after a load or an accept); it starts asking only while `pending()` holds
 * and stops by itself, and when the page is left.
 */
export function pollWhilePending(
  destroyRef: DestroyRef,
  pending: () => boolean,
  refresh: () => Promise<void>,
  intervalMs = 3000
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;

  destroyRef.onDestroy(() => {
    destroyed = true;
    if (timer !== null) {
      clearTimeout(timer);
    }
  });

  const check = (): void => {
    if (destroyed || timer !== null || !pending()) {
      return;
    }
    timer = setTimeout(async () => {
      try {
        await refresh();
      } finally {
        timer = null;
        check();
      }
    }, intervalMs);
  };

  return check;
}
