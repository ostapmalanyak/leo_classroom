import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Instant } from '@js-joda/core';
import { ChronoUnit } from '@js-joda/core';
import { NowService } from '../../../../core/services/now-service';
import { DueUrgency, dueUrgency, shortRemaining } from '../../../../core/util/assignment-state';
import { translate } from '../../../../core/services/language-service';
import { TranslatePipe } from '../../../../core/pipes/translate-pipe';
import { SteadyLabel } from '../../../shared/steady-label/steady-label';

/** An assignment that is still open, with how many of its students have taken it. */
export interface ClosingAssignment {
  id: number;
  title: string;
  courseTitle: string;
  accepted: number;
  total: number;
  deadline: Instant;
}

/**
 * The assignments that close soonest. The time left is short ("22 hours", "1 hour 40 minutes") and
 * the pill wears the urgency colour of the deadline.
 */
@Component({
  selector: 'app-closing-soon',
  imports: [SteadyLabel, RouterLink, TranslatePipe],
  templateUrl: './closing-soon.html',
  styleUrl: './closing-soon.scss'
})
export class ClosingSoonList {
  private readonly clock = inject(NowService);

  readonly items = input.required<ClosingAssignment[]>();

  /** The rows with their remaining time, recomputed whenever the clock ticks. */
  protected readonly rows = computed(() => {
    const now = this.clock.now();

    return this.items().map(item => {
      const minutes = now.until(item.deadline, ChronoUnit.MINUTES);
      const urgency: DueUrgency = dueUrgency(item.deadline, now);

      return {
        item,
        minutes,
        urgency,
        // The colour is the shared one, the exclamation marks are not: they are the
        // student's way of saying "this is urgent", a teacher reads the time itself.
        remaining: shortRemaining(item.deadline, now),
        label: this.closingLabel(minutes)
      };
    });
  });

  /** Where "Open" leads: the students of the assignment, which is what a teacher wants. */
  protected openRoute(id: number): readonly string[] {
    return ['/assignments', String(id), 'students'];
  }

  /** The same time, spelled out for a screen reader. */
  private closingLabel(minutes: number): string {
    if (minutes < 60) {
      const value = Math.max(1, minutes);
      return translate(value === 1 ? 'Closes in {{count}} minute' : 'Closes in {{count}} minutes', { count: value });
    }

    if (minutes < 120) {
      const rest = minutes % 60;

      return rest === 0
        ? translate('Closes in 1 hour')
        : translate(rest === 1 ? 'Closes in 1 hour {{count}} minute' : 'Closes in 1 hour {{count}} minutes', { count: rest });
    }

    if (minutes < 24 * 60) {
      const hours = Math.floor(minutes / 60);

      return translate(hours === 1 ? 'Closes in {{count}} hour' : 'Closes in {{count}} hours', { count: hours });
    }

    const days = Math.round(minutes / (24 * 60));

    return translate(days === 1 ? 'Closes in {{count}} day' : 'Closes in {{count}} days', { count: days });
  }
}
