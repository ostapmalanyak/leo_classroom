import { Injectable } from '@angular/core';

/**
 * Shows that a box scrolls: every element marked `data-scroll-hint` gets `scroll-hint--up` and
 * `scroll-hint--down` while it has more content above or below, and `_patterns.scss` fades that edge.
 * Scrollbars are thin or hidden in this app, so without it a list cut off between two rows looks complete.
 *
 * One watcher for the whole page, started at boot, so a template only adds the attribute.
 */
@Injectable({ providedIn: 'root' })
export class ScrollHints {
  private readonly watched = new WeakSet<Element>();
  private readonly resizes = new ResizeObserver(entries => entries.forEach(entry => this.update(entry.target)));
  private pending = false;

  public start(): void {
    // a box keeps its size while its rows come and go, so every change of the page is a reason to look again
    new MutationObserver(() => this.schedule()).observe(document.body, { childList: true, subtree: true });
    this.schedule();
  }

  private schedule(): void {
    if (this.pending) {
      return;
    }
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      document.querySelectorAll('[data-scroll-hint]').forEach(element => {
        if (!this.watched.has(element)) {
          this.watched.add(element);
          element.addEventListener('scroll', () => this.update(element), { passive: true });
          this.resizes.observe(element);
        }
        this.update(element);
      });
    });
  }

  private update(element: Element): void {
    const { scrollTop, clientHeight, scrollHeight } = element;
    element.classList.toggle('scroll-hint--up', scrollTop > 1);
    element.classList.toggle('scroll-hint--down', scrollTop + clientHeight < scrollHeight - 1);
  }
}
