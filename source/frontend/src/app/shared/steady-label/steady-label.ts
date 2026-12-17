import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { AppLanguage, currentLanguage, translateTo } from '../../../core/services/language-service';

type Params = Record<string, string | number>;

/**
 * A label that keeps its width: switching language, or between two texts ("Save" / "Saving…", "Copy" /
 * "Copied"), moves nothing beside it. Every text it can show, in English and in German, takes the same cell
 * and only one is visible, so the control is always as wide as the longest of them. Texts are the English
 * keys of the dictionary, as for the `t` pipe.
 *
 * ```html
 * <button class="btn"><app-steady-label label="Cancel" /></button>
 * <button class="btn btn--primary" [disabled]="saving()">
 *   <app-steady-label [alt]="saving()" label="Save" altLabel="Saving…" />
 * </button>
 * ```
 */
@Component({
  selector: 'app-steady-label',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (text of texts(); track $index) {
      <span [class.off]="!text.shown">{{ text.value }}</span>
    }
  `,
  // the shorter text sits in the middle of the room the longer one keeps, as on a button; in a list, where the
  // texts of the rows line up on the left, it starts at the left
  styles: `
    :host { display: inline-grid; }
    span { grid-area: 1 / 1; text-align: center; }
    :host-context(.mat-mdc-menu-item) span,
    :host-context(.navbar-link--panel) span { text-align: start; }
    .off { visibility: hidden; }
  `
})
export class SteadyLabel {
  /** Shows `altLabel` instead of `label`. */
  readonly alt = input(false);
  readonly label = input.required<string>();
  readonly altLabel = input<string>();
  /** Values for the `{{name}}` placeholders of both texts. */
  readonly params = input<Params>();

  protected readonly texts = computed(() => {
    const current = currentLanguage();
    const other: AppLanguage = current === 'de' ? 'en' : 'de';
    const altLabel = this.altLabel();
    const showAlt = this.alt() && altLabel !== undefined;
    const labels = [{ key: this.label(), shown: !showAlt }];
    if (altLabel !== undefined) {
      labels.push({ key: altLabel, shown: showAlt });
    }

    // the shown text comes first, so that it is the one a screen reader and a copy take
    return [
      ...labels.map(label => ({ value: translateTo(current, label.key, this.params()), shown: label.shown })),
      ...labels.map(label => ({ value: translateTo(other, label.key, this.params()), shown: false }))
    ].sort((a, b) => Number(b.shown) - Number(a.shown));
  });
}
