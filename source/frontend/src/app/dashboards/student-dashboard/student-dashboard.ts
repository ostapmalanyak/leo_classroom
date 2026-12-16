import { Component, computed, viewChild, DestroyRef, inject, OnInit, signal, Signal, WritableSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatCard, MatCardContent } from '@angular/material/card';
import { MatIcon } from '@angular/material/icon';
import { Instant, ZoneId } from '@js-joda/core';
import { LoadingBar } from '../../shared/loading-bar/loading-bar';
import { pollWhilePending } from '../../../core/util/provisioning-poll';
import { forgejoOrigin } from '../../../core/auth/auth-config';
import { SessionService } from '../../../core/auth/session-service';
import { AssignedAssignment, AssignmentService, SubmissionStatus } from '../../../core/services/assignment-service';
import { NowService } from '../../../core/services/now-service';
import { SnackbarService } from '../../../core/services/snackbar-service';
import { MeService } from '../../../core/services/me-service';
import {
  DueUrgency, dueLabel, dueUrgency, dueWithinHours, relativeDue, StatePresentation, statePresentation,
  urgencyMarks
} from '../../../core/util/assignment-state';
import { countViews, workEntries, WorkEntry } from '../../../core/util/student-work';
import { CourseService } from '../../../core/services/course-service';
import { CourseIcon } from '../../shared/course-icon/course-icon';
import { GitCredentialsNotice } from '../../shared/git-credentials-notice/git-credentials-notice';
import { GitLoginStrip } from '../../shared/git-login-strip/git-login-strip';
import { HomeworkCalendar } from '../../shared/homework-calendar/homework-calendar';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';

interface NextUpItem {
  assignment: AssignedAssignment;
  dueLabel: string;
  relative: string;
  urgency: DueUrgency;
  state: StatePresentation;
}

/** One tile of the overview row. The tone says how urgent the number is, nothing else. */
interface StatTile {
  label: string;
  count: number;
  query: Record<string, string> | null;
  tone: 'neutral' | 'urgent' | 'danger';
}

@Component({
  selector: 'app-student-dashboard',
  imports: [GitLoginStrip, RouterLink, MatCard, MatCardContent, MatIcon, LoadingBar, CourseIcon,
    GitCredentialsNotice, HomeworkCalendar, TranslatePipe],
  templateUrl: './student-dashboard.html',
  styleUrl: './student-dashboard.scss'
})
export class StudentDashboard implements OnInit {
  private readonly strip = viewChild(GitLoginStrip);

  /** The content waits for the git login strip to decide, so the strip never pushes it down. */
  protected readonly stripSettled = computed(() => this.strip()?.settled() ?? false);

  private readonly service = inject(AssignmentService);
  private readonly courseService = inject(CourseService);
  private readonly session = inject(SessionService);
  protected readonly me = inject(MeService);
  private readonly clock = inject(NowService);
  private readonly snackbar = inject(SnackbarService);

  protected readonly loading: WritableSignal<boolean> = signal(true);
  protected readonly accepting: WritableSignal<number | null> = signal(null);
  protected readonly forgejoLoginUrl = `${forgejoOrigin()}/user/login`;

  private readonly all: WritableSignal<AssignedAssignment[]> = signal([]);

  /** Asks again while a repository is still being created, so the row's bar ends by itself. */
  private readonly watchSetup = pollWhilePending(
    inject(DestroyRef),
    () => this.all().some(assignment => assignment.accepted && assignment.status === SubmissionStatus.Provisioning),
    () => this.load(true));

  /** Accepted, but the backend is still creating the repository. */
  protected settingUp(assignment: AssignedAssignment): boolean {
    return assignment.accepted && assignment.status === SubmissionStatus.Provisioning;
  }

  /** The icon seed of every course, so a course always shows the icon it really has. */
  protected readonly iconSeeds: WritableSignal<Map<number, string | null>> = signal(new Map());

  protected readonly firstName: Signal<string> = computed(() =>
    this.session.identity()?.displayName?.split(' ')[0] || 'there');

  private readonly entries: Signal<WorkEntry[]> = computed(() => workEntries(this.all(), this.clock.now()));

  /**
   * Homepage counts exclude old (> 3 months) assignments from Pushed and Past due;
   * those remain visible in My Assignments under their respective tabs.
   */
  private readonly counts = computed(() => {
    const now = this.clock.now();
    const cutoff = now.atZone(ZoneId.systemDefault()).minusMonths(3).toInstant();
    const recentEntries = this.entries().filter(entry => {
      if (entry.view === 'past-due') {
        return !this.isOlderThanCutoff(entry.assignment.deadline, cutoff);
      }
      if (entry.view === 'pushed') {
        const ref = entry.assignment.lastPushAt ?? entry.assignment.deadline;
        const deadlineOld = entry.assignment.deadline === null || this.isOlderThanCutoff(entry.assignment.deadline, cutoff);

        return !(this.isOlderThanCutoff(ref, cutoff) && deadlineOld);
      }

      return true;
    });

    return countViews(recentEntries);
  });

  private isOlderThanCutoff(instant: Instant | null, cutoff: Instant): boolean {
    return instant !== null && instant.isBefore(cutoff);
  }

  /** Work that is due within the next day: the number that decides what to do first. */
  protected readonly dueSoonCount: Signal<number> = computed(() => {
    const now = this.clock.now();

    return this.entries().filter(entry => entry.view === 'todo'
      && entry.assignment.deadline !== null
      && dueWithinHours(entry.assignment.deadline, 24, now)).length;
  });

  protected readonly stats: Signal<StatTile[]> = computed(() => [
    { label: 'To do', count: this.counts().todo, query: { view: 'todo' }, tone: 'neutral' },
    { label: 'Pushed', count: this.counts().pushed, query: { view: 'pushed' }, tone: 'neutral' },
    { label: 'Due in 24 hours', count: this.dueSoonCount(), query: null, tone: 'urgent' },
    { label: 'Past due', count: this.counts().pastDue, query: { view: 'past-due' }, tone: 'danger' }
  ]);

  /** The three soonest deadlines: on a landing page, the next three are the whole point. */
  /** The strip points at the first assignment's page, which is where the step lives. */
  protected readonly gitLoginRoute = computed<readonly string[]>(() => {
    const first = this.nextUp()[0]?.assignment.id ?? this.entries()[0]?.assignment.id;

    return first === undefined ? ['/my-assignments'] : ['/my-assignments', String(first)];
  });

  protected readonly nextUp: Signal<NextUpItem[]> = computed(() => {
    const now = this.clock.now();

    return this.entries()
      .filter(entry => entry.view === 'todo' && entry.assignment.deadline !== null)
      .sort((left, right) => left.assignment.deadline!.compareTo(right.assignment.deadline!))
      .slice(0, 3)
      .map(entry => ({
        assignment: entry.assignment,
        dueLabel: dueLabel(entry.assignment.deadline),
        relative: relativeDue(entry.assignment.deadline, now)
          + urgencyMarks(dueUrgency(entry.assignment.deadline, now)),
        urgency: dueUrgency(entry.assignment.deadline, now),
        state: statePresentation(entry.state)
      }));
  });

  public async ngOnInit(): Promise<void> {
    await this.load();
    this.iconSeeds.set(await this.courseService.getCourseIconSeeds());
  }

  /** The seed of a course's icon, so a course always shows the icon it really has. */
  protected iconSeed(courseId: number): string | null {
    return this.iconSeeds().get(courseId) ?? null;
  }

  private async load(silent = false): Promise<void> {
    const result = await this.service.listMine(silent);
    this.loading.set(false);
    if (result !== null) {
      this.all.set([...result.accepted, ...result.unaccepted]);
    }
    this.watchSetup();
  }

  /** Home offers the one action that makes sense before the deadline: accept the next one. */
  protected async accept(id: number): Promise<void> {
    this.accepting.set(id);
    const result = await this.service.accept(id);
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
      assignment.id === id
        ? { ...assignment, accepted: true, status: result.status ?? SubmissionStatus.Provisioning }
        : assignment));
    this.snackbar.show('Assignment accepted');
    this.watchSetup();
  }
}
