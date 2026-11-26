import { Component, computed, inject, OnInit, signal, Signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatProgressBar } from '@angular/material/progress-bar';
import { ChronoUnit, Instant } from '@js-joda/core';
import { firstValueFrom } from 'rxjs';
import { AssignmentService, FeedbackState } from '../../../core/services/assignment-service';
import { CourseService } from '../../../core/services/course-service';
import { NowService } from '../../../core/services/now-service';
import { SnackbarService } from '../../../core/services/snackbar-service';
import { isHiddenNow, relativeDue } from '../../../core/util/assignment-state';
import { EmptyState } from '../../shared/empty-state/empty-state';

/** The four states a teacher's assignments are read in. */
export type AssignmentFilter = 'open' | 'closing' | 'review' | 'past-due';

/** One row of the list: an assignment, its course, and what it is waiting for. */
interface Row {
  id: number;
  title: string;
  courseId: number;
  courseTitle: string;
  deadline: Instant | null;
  /** Relative deadline text: "Due in 3 days", "5 days ago". */
  due: string;
  /** How many students pushed at least one commit; only counted for assignments that closed. */
  handsIn: number;
  /** Pushed work nobody has looked at yet; only counted for assignments that closed. */
  waiting: number;
}

/**
 * Every assignment of a teacher's courses on one page, split by what it needs: open work,
 * work that closes within a day, closed work with unreviewed pushes, and closed work in general.
 *
 * <para>
 *     The home page counts these and links here, so the number and the list can never be two
 *     different answers. The state lives in the URL, so a filtered list can be linked to.
 * </para>
 */
@Component({
  selector: 'app-assignment-overview',
  imports: [RouterLink, MatProgressBar, EmptyState],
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
  private readonly rows = signal<Row[]>([]);

  /** The rows of the chosen state, newest deadline first. */
  protected readonly visible: Signal<Row[]> = computed(() => {
    const now = this.clock.now();
    const rows = this.rows().filter(row => this.inFilter(row, this.filter(), now));

    return rows.sort((left, right) => {
      if (left.deadline === null || right.deadline === null) {
        return left.title.localeCompare(right.title);
      }

      return this.filter() === 'open' || this.filter() === 'closing'
        ? left.deadline.compareTo(right.deadline)
        : right.deadline.compareTo(left.deadline);
    });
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

    await this.load();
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
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { filter: filter === 'open' ? null : filter },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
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

  protected pillClass(row: Row): string {
    if (this.isClosed(row)) {
      return 'pill pill--danger';
    }

    return this.inFilter(row, 'closing', this.clock.now()) ? 'pill pill--warning' : 'pill';
  }

  private isClosed(row: Row): boolean {
    return row.deadline !== null && row.deadline.isBefore(this.clock.now());
  }

  /** One definition of every tab, so the counts, the list and the URL agree. */
  private inFilter(row: Row, filter: AssignmentFilter, now: Instant): boolean {
    const closed = row.deadline !== null && row.deadline.isBefore(now);
    const weekAgo = now.minus(7, ChronoUnit.DAYS);

    switch (filter) {
      case 'open':
        return !closed;
      case 'closing':
        return !closed && row.deadline !== null && now.until(row.deadline, ChronoUnit.MINUTES) <= 24 * 60;
      case 'review':
        return closed && row.deadline !== null && row.deadline.isAfter(weekAgo) && row.waiting > 0;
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
              : `Due ${relativeDue(assignment.deadline, now)}`,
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
