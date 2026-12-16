import { afterNextRender, DestroyRef, Directive, ElementRef, inject, signal } from '@angular/core';

/**
 * Shows that a box scrolls: the edge with more content behind it fades out (`.scroll-hint--up`,
 * `.scroll-hint--down`, drawn in `_patterns.scss`). Scrollbars are thin or hidden in this app, so without
 * it a list cut off at a row boundary looks complete. Put it on every element that scrolls on its own.
 */
@Directive({
  selector: '[appScrollHint]',
  host: {
    class: 'scroll-hint',
    '[class.scroll-hint--up]': 'up()',
    '[class.scroll-hint--down]': 'down()',
    '(scroll)': 'update()'
  }
})
export class ScrollHint {
  private readonly element: HTMLElement = inject(ElementRef<HTMLElement>).nativeElement;
  public readonly up = signal(false);
  public readonly down = signal(false);

  constructor() {
    // the box keeps its size while rows come and go, so its children are watched as well
    const resizes = new ResizeObserver(() => this.update());
    const changes = new MutationObserver(() => this.update());
    afterNextRender(() => {
      resizes.observe(this.element);
      changes.observe(this.element, { childList: true, subtree: true });
      this.update();
    });
    inject(DestroyRef).onDestroy(() => {
      resizes.disconnect();
      changes.disconnect();
    });
  }

  public update(): void {
    const { scrollTop, clientHeight, scrollHeight } = this.element;
    this.up.set(scrollTop > 1);
    this.down.set(scrollTop + clientHeight < scrollHeight - 1);
  }
}
