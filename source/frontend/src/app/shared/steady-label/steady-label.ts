import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';

/**
 * A label that switches between two texts ("Save" / "Saving…", "Copy" / "Copied") without changing
 * width: both texts take the same cell and only one is visible, so the button is always as wide as the
 * longer one and nothing beside it moves. Both texts go through the `t` pipe.
 *
 * ```html
 * <button class="btn btn--primary" [disabled]="saving()">
 *   <app-steady-label [alt]="saving()" label="Save" altLabel="Saving…" />
 * </button>
 * ```
 */
@Component({
  selector: 'app-steady-label',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span [class.off]="alt()">{{ translate() ? (label() | t) : label() }}</span><span [class.off]="!alt()">{{ translate() ? (altLabel() | t) : altLabel() }}</span>`,
  styles: `
    :host { display: inline-grid; }
    span { grid-area: 1 / 1; }
    .off { visibility: hidden; }
  `
})
export class SteadyLabel {
  /** Shows `altLabel` instead of `label`. */
  readonly alt = input.required<boolean>();
  readonly label = input.required<string>();
  readonly altLabel = input.required<string>();
  /** Off for text that must stay as written, such as a language's own name. */
  readonly translate = input(true);
}
