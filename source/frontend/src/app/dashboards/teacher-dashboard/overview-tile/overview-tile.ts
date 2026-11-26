import { Component, input } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { RouterLink } from '@angular/router';

/**
 * One number of the overview: how many courses, how many assignments are still open, how
 * many close today. The tile is also the way into the list it counts, so the number is
 * never a dead end.
 */
@Component({
  selector: 'app-overview-tile',
  imports: [MatIcon, RouterLink],
  template: `
    <a class="stat"
       [routerLink]="link()"
       [queryParams]="queryParams()"
       [class.stat--warning]="warning() && value() > 0"
       [class.stat--danger]="danger() && value() > 0"
       [attr.title]="hint() ?? null">
      <span class="stat__value">{{ value() }}</span>
      <span class="stat__label">{{ label() }}</span>
      <mat-icon class="stat__go" aria-hidden="true">chevron_right</mat-icon>
    </a>
  `
})
export class OverviewTile {
  readonly value = input.required<number>();
  readonly label = input.required<string>();
  /** Where the tile leads: the list this number counts. */
  readonly link = input.required<string | readonly (string | number)[]>();
  /** The filter the destination should open with. */
  readonly queryParams = input<Record<string, string> | null>(null);
  /** A number that deserves the warning colour. */
  readonly warning = input(false);
  /** A number that was missed and deserves the danger colour. */
  readonly danger = input(false);
  /** What the number means, for the tooltip. */
  readonly hint = input<string | null>(null);
}
