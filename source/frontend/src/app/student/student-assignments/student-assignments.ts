import { Component, computed, DestroyRef, inject, OnInit, signal, Signal, WritableSignal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatCard, MatCardContent } from '@angular/material/card';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuTrigger } from '@angular/material/menu';
import { Instant } from '@js-joda/core';
import { AssignedAssignment, AssignmentService, StudentAssignmentList, SubmissionStatus } from '../../../core/services/assignment-service';
import { CourseService } from '../../../core/services/course-service';
import { SnackbarService } from '../../../core/services/snackbar-service';
import { NowService } from '../../../core/services/now-service';
import {
  AssignmentView,
  assignmentViewOf,
  DueUrgency,
  dueUrgency,
  relativeDue,
  studentAssignmentState,
  timestampLabel,
  urgencyMarks
} from '../../../core/util/assignment-state';
import { CourseIcon } from '../../shared/course-icon/course-icon';
import { LoadingBar } from '../../shared/loading-bar/loading-bar';
import { pollWhilePending } from '../../../core/util/provisioning-poll';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';
import { SteadyLabel } from '../../shared/steady-label/steady-label';

interface AssignmentRow {
  id: number;
  title: string;
  courseId: number;
  courseTitle: string;
  deadline: Date | null;
  accepted: boolean;
  /** Accepted, but the backend is still creating the repository. */
  settingUp: boolean;
  view: AssignmentView;
  /** Relative due text, shown inside the card: "Due in 3 days", "Overdue · 5 days ago". */
  due: string;
  /** How close the deadline is, so the card can colour the remaining time. */
  urgency: DueUrgency;
  /** Push timestamp for work that is already in the student's repository. */
  pushed: string;
}

interface CourseSection {
  id: number;
  title: string;
  assignments: AssignmentRow[];
}

@Component({
  selector: 'app-student-assignments',
  imports: [SteadyLabel, RouterLink, MatCard, MatCardContent, MatIcon, MatMenu, MatMenuTrigger, LoadingBar, CourseIcon, TranslatePipe],
  templateUrl: './student-assignments.html',
  styleUrl: './student-assignments.scss'
})
export class StudentAssignments implements OnInit {
  private readonly service = inject(AssignmentService);
  private readonly courseService = inject(CourseService);
  private readonly snackbar = inject(SnackbarService);
  private readonly clock = inject(NowService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly loading: WritableSignal<boolean> = signal(false);
  protected readonly view: WritableSignal<AssignmentView> = signal('todo');
  protected readonly accepting: WritableSignal<number | null> = signal(null);

  protected readonly all: WritableSignal<AssignedAssignment[]> = signal([]);

  /** Asks again while a repository is still being created, so the card's bar ends by itself. */
  private readonly watchSetup = pollWhilePending(
    inject(DestroyRef),
    () => this.all().some(assignment => assignment.accepted && assignment.status === SubmissionStatus.Provisioning),
    async () => {
      const result = await this.service.listMine(true);
      if (result !== null) {
        this.all.set([...result.accepted, ...result.unaccepted]);
      }
    });

  /** The icon seed of every course, so a course always shows the icon it really has. */
  protected readonly iconSeeds: WritableSignal<Map<number, string | null>> = signal(new Map());

  /** Every assignment with the state it is in, derived in one place so the tabs and the list agree. */
  protected readonly rows: Signal<AssignmentRow[]> = computed(() => {
    const now = this.clock.now();

    return this.all().map(assignment => {
      const view = assignmentViewOf(studentAssignmentState({
        accepted: assignment.accepted,
        status: assignment.status,
        lastPushAt: assignment.lastPushAt,
        late: assignment.late,
        deadline: assignment.deadline
      }, now));

      return {
        id: assignment.id,
        title: assignment.title,
        courseId: assignment.courseId,
        courseTitle: assignment.courseTitle,
        deadline: assignment.deadline === null ? null : new Date(assignment.deadline.toEpochMilli()),
        accepted: assignment.accepted,
        settingUp: assignment.accepted && assignment.status === SubmissionStatus.Provisioning,
        view,
        due: this.dueText(assignment, now),
        urgency: dueUrgency(assignment.deadline, now),
        pushed: view === 'pushed' && assignment.lastPushAt !== null
          ? `Pushed ${timestampLabel(assignment.lastPushAt)}`
          : ''
      };
    });
  });

  protected readonly todoCount: Signal<number> = computed(() => this.countFor('todo'));
  protected readonly pushedCount: Signal<number> = computed(() => this.countFor('pushed'));
  protected readonly pastDueCount: Signal<number> = computed(() => this.countFor('past-due'));

  /** The courses the list is narrowed to; empty means every course. */
  protected readonly courseFilter: WritableSignal<readonly number[]> = signal([]);

  /** The courses the picker has ticked, so its label always names what is shown. */
  protected readonly chosen: Signal<{ id: number; title: string }[]> = computed(() => {
    const filter = this.courseFilter();

    return this.courses().filter(course => filter.includes(course.id));
  });

  /** The courses the student actually has work in, so the filter never offers an empty list. */
  protected readonly courses: Signal<{ id: number; title: string }[]> = computed(() => {
    const courses = new Map<number, string>();

    for (const row of this.rows()) {
      courses.set(row.courseId, row.courseTitle);
    }

    return [...courses.entries()]
      .map(([id, title]) => ({ id, title }))
      .sort((left, right) => left.title.localeCompare(right.title));
  });

  protected readonly sections: Signal<CourseSection[]> = computed(() => {
    const courses = new Map<number, CourseSection>();
    const filter = this.courseFilter();

    for (const row of this.rows()) {
      if (row.view !== this.view()) {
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
        assignments: course.assignments.sort((left, right) => {
          if (left.deadline === null && right.deadline === null) {
            return left.title.localeCompare(right.title);
          }
          if (left.deadline === null) {
            return 1;
          }
          if (right.deadline === null) {
            return -1;
          }

          return left.deadline.getTime() - right.deadline.getTime();
        })
      }));
  });

  public async ngOnInit(): Promise<void> {
    // The course page links here with ?course=<id>, so the list can open narrowed to one course.
    const requested = this.route.snapshot.queryParamMap.get('course');
    if (requested !== null) {
      this.courseFilter.set(requested.split(',')
        .map(part => part.trim())
        .filter(part => /^\d+$/.test(part))
        .map(Number));
    }

    // Home links into a tab, so the state the list shows is part of the URL as well.
    const requestedView = this.route.snapshot.queryParamMap.get('view');
    if (requestedView === 'pushed' || requestedView === 'past-due') {
      this.view.set(requestedView);
    }

    // The icons are asked for alongside the list and under the same bar: asked for afterwards, they lit the
    // global bar as soon as the page bar had gone, so the page showed two loading bars one after the other.
    await this.load(this.courseService.getCourseIconSeeds().then(seeds => this.iconSeeds.set(seeds)));
  }

  protected setView(view: AssignmentView): void {
    this.view.set(view);
    void this.syncViewParam();
  }

  /**
   * Ticks a course or unticks it again. Unticking the last one leaves every course visible,
   * so the way back is the same click that narrowed the list.
   */
  protected toggleCourse(courseId: number): void {
    const picked = this.courseFilter();

    this.courseFilter.set(picked.includes(courseId)
      ? picked.filter(id => id !== courseId)
      : [...picked, courseId]);

    void this.syncCourseParam();
  }

  /** Back to every course, from the label beside the dots. */
  protected clearCourses(): void {
    this.courseFilter.set([]);
    void this.syncCourseParam();
  }

  /** The label of the picker: one course by name, or how many are ticked. */
  protected courseSummary(): string {
    const chosen = this.chosen();

    if (chosen.length === 0) {
      return 'All courses';
    }

    return chosen.length === 1 ? chosen[0].title : `${chosen.length} courses`;
  }

  protected isChosen(courseId: number): boolean {
    return this.courseFilter().includes(courseId);
  }

  /** The seed of a course's icon, so a course always shows the icon it really has. */
  protected iconSeed(courseId: number): string | null {
    return this.iconSeeds().get(courseId) ?? null;
  }

  /** The filter lives in the URL, so the view can be linked to and survives a reload. */
  private async syncCourseParam(): Promise<void> {
    await this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { course: this.courseFilter().length > 0 ? this.courseFilter().join(',') : null },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
  }

  /** The same for the state tabs: "To do" is the plain page, the others are named. */
  private async syncViewParam(): Promise<void> {
    await this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { view: this.view() === 'todo' ? null : this.view() },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
  }

  protected async accept(row: AssignmentRow): Promise<void> {
    this.accepting.set(row.id);
    const result = await this.service.accept(row.id);
    this.accepting.set(null);

    if (result === 'conflict') {
      await this.load();

      return;
    }
    if (typeof result === 'string' || result === null) {
      this.snackbar.show('Could not accept the assignment');

      return;
    }

    this.all.update(assignments => assignments.map(assignment =>
      assignment.id === row.id
        ? { ...assignment, accepted: true, status: result.status }
        : assignment));
    this.snackbar.show('Assignment accepted');
    this.watchSetup();
  }

  /** `alongside` is other work of the first load that the page bar covers as well. */
  private async load(alongside: Promise<unknown> = Promise.resolve()): Promise<void> {
    this.loading.set(true);
    let result: StudentAssignmentList | null;
    try {
      [result] = await Promise.all([this.service.listMine(), alongside]);
    } finally {
      this.loading.set(false);
    }
    if (result === null) {
      this.snackbar.show('Could not load your assignments');

      return;
    }
    this.all.set([...result.accepted, ...result.unaccepted]);
    this.watchSetup();
  }

  /** The counts follow the course filter, so the tabs always describe the list on screen. */
  private countFor(view: AssignmentView): number {
    const filter = this.courseFilter();

    return this.rows().filter(row => row.view === view
      && (filter.length === 0 || filter.includes(row.courseId))).length;
  }

  /** The deadline is relative, so a card says "Due in 3 days" instead of a bare date. */
  private dueText(assignment: AssignedAssignment, now: Instant): string {
    if (assignment.deadline === null) {
      return 'No due date';
    }

    const relative = relativeDue(assignment.deadline, now);
    const marks = urgencyMarks(dueUrgency(assignment.deadline, now));

    return assignment.deadline.isBefore(now) ? `Overdue · ${relative}${marks}` : `Due ${relative}${marks}`;
  }
}
