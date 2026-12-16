import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { Instant } from '@js-joda/core';
import { firstValueFrom } from 'rxjs';
import { AssignmentService } from '../../../core/services/assignment-service';
import { CourseService } from '../../../core/services/course-service';
import { SessionService } from '../../../core/auth/session-service';
import { NowService } from '../../../core/services/now-service';
import { relativeDue, dueUrgency, DueUrgency, isHiddenNow } from '../../../core/util/assignment-state';
import { translate } from '../../../core/services/language-service';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';

/** An assignment that closes soon. */
export interface ClosingAssignment {
  id: number;
  title: string;
  courseTitle: string;
  deadline: Instant;
  route: readonly string[];
}

/**
 * The bell in the bar: it counts the assignments that close within the next day and lists
 * the next ones, so a deadline never passes unnoticed.
 */
@Component({
  selector: 'app-notification-bell',
  imports: [MatIcon, MatMenu, MatMenuItem, MatMenuTrigger, RouterLink, TranslatePipe],
  templateUrl: './notification-bell.html',
  styleUrl: './notification-bell.scss'
})
export class NotificationBell implements OnInit {
  private readonly assignmentService = inject(AssignmentService);
  private readonly courseService = inject(CourseService);
  private readonly session = inject(SessionService);

  protected readonly closing = signal<ClosingAssignment[]>([]);
  protected readonly now = inject(NowService).now;

  /** A deadline that has passed is history: it leaves the bell the moment it passes. */
  private readonly upcoming = computed(() => this.closing().filter(item => item.deadline.isAfter(this.now())));

  /** The assignments that close within the next day. */
  protected readonly dueSoon = computed(() =>
    this.upcoming().filter(item => this.minutesLeft(item.deadline) <= 24 * 60));

  /** The next five of them, the nearest first. */
  protected readonly listed = computed(() => this.upcoming().slice(0, 5));

  public async ngOnInit(): Promise<void> {
    await this.load();
  }

  protected readonly count = computed(() => this.dueSoon().length);

  /** The label of the button says how many are waiting. */
  protected ariaLabel(): string {
    const count = this.count();

    return count === 0 ? translate('Notifications') : translate('Notifications, {{count}} new', { count });
  }

  /** How the deadline is coloured: quiet, yellow or red. */
  protected urgency(item: ClosingAssignment): DueUrgency {
    return dueUrgency(item.deadline, this.now());
  }

  /** The short time that is left, with the marks of the student pages. */
  protected remaining(item: ClosingAssignment): string {
    return relativeDue(item.deadline, this.now());
  }

  /** The same time, spelled out for a screen reader. */
  protected closingLabel(item: ClosingAssignment): string {
    const minutes = this.minutesLeft(item.deadline);
    if (minutes < 60) {
      const value = Math.max(1, minutes);
      return translate(value === 1 ? 'Closes in {{count}} minute' : 'Closes in {{count}} minutes', { count: value });
    }
    const hours = Math.floor(minutes / 60);
    return translate(hours === 1 ? 'Closes in {{count}} hour' : 'Closes in {{count}} hours', { count: hours });
  }

  private minutesLeft(deadline: Instant): number {
    return Math.floor((deadline.toEpochMilli() - this.now().toEpochMilli()) / 60000);
  }

  private async load(): Promise<void> {
    const items: ClosingAssignment[] = [];

    if (this.session.isTeacher()) {
      const courses = await this.courseService.getCourses();
      for (const course of courses ?? []) {
        const assignments = await firstValueFrom(this.assignmentService.listForCourse$(course.id));
        for (const assignment of assignments.filter(a => !isHiddenNow(a, Instant.now()))) {
          if (assignment.deadline === null) {
            continue;
          }

          items.push({
            id: assignment.id,
            title: assignment.title,
            courseTitle: course.title,
            deadline: assignment.deadline,
            route: ['/assignments', String(assignment.id), 'students']
          });
        }
      }
    } else {
      const mine = await this.assignmentService.listMine();
      for (const assignment of mine?.unaccepted ?? []) {
        if (assignment.deadline === null) {
          continue;
        }

        items.push({
          id: assignment.id,
          title: assignment.title,
          courseTitle: assignment.courseTitle,
          deadline: assignment.deadline,
          route: ['/my-assignments', String(assignment.id)]
        });
      }
    }

    // The nearest deadline first: that is the order a teacher and a student work in.
    items.sort((left, right) => left.deadline.compareTo(right.deadline));
    this.closing.set(items);
  }
}
