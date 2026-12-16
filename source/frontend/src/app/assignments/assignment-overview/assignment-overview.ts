import { Component, computed, inject, OnInit, signal, Signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBar } from '@angular/material/progress-bar';
import { ChronoUnit, Instant } from '@js-joda/core';
import { firstValueFrom } from 'rxjs';
import { AssignmentService, FeedbackState } from '../../../core/services/assignment-service';
import { CourseService } from '../../../core/services/course-service';
import { NowService } from '../../../core/services/now-service';
import { SnackbarService } from '../../../core/services/snackbar-service';
import {
  DueUrgency,
  dueUrgency,
  isHiddenNow,
  relativeDue,
  shortRemaining
} from '../../../core/util/assignment-state';
import { CourseIcon } from '../../shared/course-icon/course-icon';
import { EmptyState } from '../../shared/empty-state/empty-state';
import { translate } from '../../../core/services/language-service';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';

/** The four states a teacher's assignments are read in. */
export type AssignmentFilter = 'open' | 'closing' | 'review' | 'past-due';

/** One row of the list: an assignment, its course, and what it is waiting for. */
interface Row {
  id: number;
  title: string;
  courseId: number;
  courseTitle: string;
  deadline: Instant | null;
  /** Badge text: "12 days" while it is open, "5 days ago" once it has passed. */
  due: string;
  /** Which step of the shared deadline ramp the badge wears. */
  urgency: DueUrgency;
  /** How many students pushed at least one commit; only counted for assignments that closed. */
  handsIn: number;
  /** Pushed work nobody has looked at yet; only counted for assignments that closed. */
  waiting: number;
}

/** A course and the rows of it that belong to the chosen state. */
interface Section {
  id: number;
  title: string;
  assignments: Row[];
}

/**
 * Every assignment of a teacher's courses on one page, split by what it needs: open work,
 * work that closes within a day, closed work with unreviewed pushes, and closed work nobody
 * handed in.
 *
 * <para>
 *     The home page counts these and links here, so the number and the list can never be two
 *     different answers. Rows are grouped by course, the way My Assignments reads for a
 *     student, and the three dots beside the tabs narrow the list to any set of courses.
 * </para>
 */
@Component({
  selector: 'app-assignment-overview',
  imports: [RouterLink, MatIcon, MatMenuModule, MatProgressBar, CourseIcon, EmptyState, TranslatePipe],
  templateUrl: './assignment-overview.html',
  styleUrl: './assignment-overview.scss'
})
export class AssignmentOverview implements OnInit {
  private readonly assignments = inject(AssignmentService);
  private readonly courseService = inject(CourseService);
  private readonly clock = inject(NowService);
  private readonly snackbar = inject(SnackbarService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly tabs: readonly { id: AssignmentFilter; label: string }[] = [
    { id: 'open', label: 'Open' },
    { id: 'closing', label: 'Closing soon' },
    { id: 'review', label: 'To review' },
    { id: 'past-due', label: 'Past due' }
  ];

  protected readonly loading = signal(true);
  protected readonly filter = signal<AssignmentFilter>('open');

  /** The courses the list is narrowed to; empty means every course. */
  protected readonly courseFilter = signal<readonly number[]>([]);

  /** The icon seed of every course, so a row shows the icon that course really has. */
  private readonly iconSeeds = signal<Map<number, string | null>>(new Map());

  private readonly rows = signal<Row[]>([]);

  /** The courses that have a row in the chosen state, so the picker never offers an empty list. */
  protected readonly courses: Signal<{ id: number; title: string }[]> = computed(() => {
    const now = this.clock.now();
    const courses = new Map<number, string>();

    for (const row of this.rows()) {
      if (this.inFilter(row, this.filter(), now)) {
        courses.set(row.courseId, row.courseTitle);
      }
    }

    return [...courses.entries()]
      .map(([id, title]) => ({ id, title }))
      .sort((left, right) => left.title.localeCompare(right.title));
  });

  /** The visible rows, grouped by course: the shape a student already reads their work in. */
  protected readonly sections: Signal<Section[]> = computed(() => {
    const now = this.clock.now();
    const courses = new Map<number, Section>();
    const filter = this.courseFilter();

    for (const row of this.rows()) {
      if (!this.inFilter(row, this.filter(), now)) {
        continue;
      }
      if (filter.length > 0 && !filter.includes(row.courseId)) {
        continue;
      }

      const course = courses.get(row.courseId) ?? {
        id: row.courseId,
        title: row.courseTitle,
        assignments: []
      };
      course.assignments.push(row);
      courses.set(row.courseId, course);
    }

    return [...courses.values()]
      .sort((left, right) => left.title.localeCompare(right.title))
      .map(course => ({
        ...course,
        assignments: course.assignments.sort((left, right) => this.byDeadline(left, right))
      }));
  });

  /** The courses currently picked, in the order the picker shows them. */
  protected readonly chosen: Signal<{ id: number; title: string }[]> = computed(() => {
    const filter = this.courseFilter();

    return this.courses().filter(course => filter.includes(course.id));
  });

  protected readonly emptyMessage: Signal<string> = computed(() => {
    switch (this.filter()) {
      case 'closing':
        return 'Nothing closes within the next day.';
      case 'review':
        return 'Nothing is waiting for review.';
      case 'past-due':
        return 'Nothing was missed: every assignment that closed had work in it.';
      default:
        return 'No assignment is open right now.';
    }
  });

  public async ngOnInit(): Promise<void> {
    const requested = this.route.snapshot.queryParamMap.get('filter');
    if (requested !== null && this.tabs.some(tab => tab.id === requested)) {
      this.filter.set(requested as AssignmentFilter);
    }

    const course = this.route.snapshot.queryParamMap.get('course');
    if (course !== null) {
      const ids = course.split(',')
        .map(part => part.trim())
        .filter(part => /^\d+$/.test(part))
        .map(Number);

      this.courseFilter.set(ids);
    }

    await this.load();
  }

  /** The icon seed of a course, so the row and the course list agree. */
  protected iconSeed(courseId: number): string | null {
    return this.iconSeeds().get(courseId) ?? null;
  }

  protected count(filter: AssignmentFilter): number {
    const now = this.clock.now();

    return this.rows().filter(row => this.inFilter(row, filter, now)).length;
  }

  /** Switching tabs writes the state into the URL, so the page can be linked to and reloaded. */
  protected select(filter: AssignmentFilter): void {
    if (this.filter() === filter) {
      return;
    }

    this.filter.set(filter);
    void this.syncUrl();
  }

  /**
   * One course in the set, the next one out again. Unticking the last one leaves every course
   * visible, so the way back is always the same click that brought the reader in.
   */
  protected toggleCourse(courseId: number): void {
    const picked = this.courseFilter();

    this.courseFilter.set(
      picked.includes(courseId)
        ? picked.filter(id => id !== courseId)
        : [...picked, courseId]);

    void this.syncUrl();
  }

  /** The label of the picker: "All courses", one course, or how many are picked. */
  protected courseSummary(): string {
    const chosen = this.chosen();

    if (chosen.length === 0) {
      return translate('All courses');
    }

    return chosen.length === 1 ? chosen[0].title : translate('{{count}} courses', { count: chosen.length });
  }

  /** Back to every course, from the label or from unticking the last one. */
  protected clearCourses(): void {
    this.courseFilter.set([]);
    void this.syncUrl();
  }

  protected isChosen(courseId: number): boolean {
    return this.courseFilter().includes(courseId);
  }

  /** Where a row leads: closed work is reviewed, open work is edited. */
  protected target(row: Row): (string | number)[] {
    return this.isClosed(row) || this.filter() === 'review'
      ? ['/assignments', row.id, 'students']
      : ['/assignments', row.id, 'edit'];
  }

  protected action(row: Row): string {
    return this.target(row)[2] === 'students' ? 'Review' : 'Edit';
  }

  private isClosed(row: Row): boolean {
    return row.deadline !== null && row.deadline.isBefore(this.clock.now());
  }

  /** The filter and the course live in the URL, so a narrowed list can be sent to somebody. */
  private async syncUrl(): Promise<void> {
    await this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        filter: this.filter() === 'open' ? null : this.filter(),
        course: this.courseFilter().length > 0 ? this.courseFilter().join(',') : null
      },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
  }

  /** Soonest deadline first while work is open; the most recent one first once it has closed. */
  private byDeadline(left: Row, right: Row): number {
    if (left.deadline === null || right.deadline === null) {
      return left.title.localeCompare(right.title);
    }

    return this.filter() === 'open' || this.filter() === 'closing'
      ? left.deadline.compareTo(right.deadline)
      : right.deadline.compareTo(left.deadline);
  }

  /** One definition of every tab, so the counts, the list and the URL agree. */
  private inFilter(row: Row, filter: AssignmentFilter, now: Instant): boolean {
    const closed = row.deadline !== null && row.deadline.isBefore(now);

    switch (filter) {
      case 'open':
        return !closed;
      case 'closing':
        return !closed && row.deadline !== null && now.until(row.deadline, ChronoUnit.MINUTES) <= 24 * 60;
      case 'review':
        return closed && row.waiting > 0;
      case 'past-due':
        // Late means nobody handed anything in. Work that arrived is either waiting for
        // review or already reviewed, and neither of those is late.
        return closed && row.handsIn === 0;
    }
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    const courses = await this.courseService.getCourses();
    if (courses === null) {
      this.loading.set(false);
      this.snackbar.show('Could not load your courses');

      return;
    }

    this.iconSeeds.set(new Map(courses.map(course => [course.id, course.iconSeed ?? null])));

    const now = this.clock.now();
    const rows: Row[] = [];

    for (const course of courses) {
      const assignments = await firstValueFrom(this.assignments.listForCourse$(course.id))
        .catch(() => []);

      for (const assignment of assignments.filter(entry => !isHiddenNow(entry, now))) {
        rows.push({
          id: assignment.id,
          title: assignment.title,
          courseId: course.id,
          courseTitle: course.title,
          deadline: assignment.deadline,
          due: assignment.deadline === null
            ? 'No due date'
            : assignment.deadline.isBefore(now)
              ? relativeDue(assignment.deadline, now)
              : shortRemaining(assignment.deadline, now),
          urgency: dueUrgency(assignment.deadline, now),
          handsIn: 0,
          waiting: 0
        });
      }
    }

    // What arrived decides what is late, so every closed assignment is asked once whether
    // anybody pushed. Open ones cannot have a hand-in yet.
    const closed = rows.filter(row => row.deadline !== null && row.deadline.isBefore(now));

    await Promise.all(closed.map(async row => {
      const submissions = await this.assignments.getStudents(row.id);
      const pushed = submissions?.filter(submission => submission.lastPushAt !== null) ?? [];

      row.handsIn = pushed.length;
      row.waiting = pushed.filter(submission =>
        submission.feedbackState === FeedbackState.None).length;
    }));

    this.rows.set(rows);
    this.loading.set(false);
  }
}
