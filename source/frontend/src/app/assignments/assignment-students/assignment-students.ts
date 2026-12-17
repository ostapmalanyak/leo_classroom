import {
  Component, computed, inject, input, InputSignal, OnInit, signal, WritableSignal
} from '@angular/core';
import { Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { LoadingBar } from '../../shared/loading-bar/loading-bar';
import { firstValueFrom } from 'rxjs';
import {
  Assignment, AssignmentService, CommitSummary, DeadlineKind, FeedbackState, StudentSubmission, SubmissionStatus
} from '../../../core/services/assignment-service';
import { CourseService } from '../../../core/services/course-service';
import { NowService } from '../../../core/services/now-service';
import { SnackbarService } from '../../../core/services/snackbar-service';
import { DeadlineTimeline } from '../../shared/deadline-timeline/deadline-timeline';
import { GitLoginStep } from '../../shared/git-login-step/git-login-step';
import { ShareAssignmentDialog } from '../share-assignment-dialog/share-assignment-dialog';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';
import { SteadyLabel } from '../../shared/steady-label/steady-label';

type BadgeTone = 'neutral' | 'danger';
type StudentSort = 'name' | 'committed' | 'not-committed' | 'commits-desc' | 'commits-asc';

interface SortOption {
  value: StudentSort;
  label: string;
}

interface StudentRow {
  acceptanceId: number | null;
  studentId: number;
  name: string;
  studentNumber: string | null;
  initials: string;
  /** The student's own commits; null when they could not be counted (still being set up, Forgejo unreachable). */
  commits: number | null;
  lateCommits: number | null;
  late: boolean;
  pushed: boolean;
  badge: { label: string; tone: BadgeTone; icon: string | null } | null;
  action: { label: string; kind: 'feedback' | 'repository' } | null;
  repoUrl: string | null;
  accepted: boolean;
  needsReview: boolean;
}

/** How many avatars the collapsed "not accepted" group shows before it counts the rest. */
const AVATAR_STACK = 3;

/**
 * One assignment as the teacher sees it: who handed in, what still waits for a review, and who
 * has not started. Everything else about the assignment lives behind the edit page.
 */
@Component({
  selector: 'app-assignment-students',
  imports: [SteadyLabel, MatIcon, MatMenu, MatMenuItem, MatMenuTrigger, LoadingBar, DeadlineTimeline, GitLoginStep, TranslatePipe],
  templateUrl: './assignment-students.html',
  styleUrl: './assignment-students.scss'
})
export class AssignmentStudents implements OnInit {
  private readonly service = inject(AssignmentService);
  private readonly courses = inject(CourseService);
  private readonly snackbar = inject(SnackbarService);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly clock = inject(NowService);

  public readonly id: InputSignal<string> = input.required<string>();

  /** Covers the whole load, every request the list needs, so the page bar is the only one showing it. */
  protected readonly loading: WritableSignal<boolean> = signal(false);
  /** The row whose review pull request is being opened; Forgejo takes a moment to create it. */
  protected readonly openingPr: WritableSignal<number | null> = signal(null);
  protected readonly sharing: WritableSignal<boolean> = signal(false);
  protected readonly assignment: WritableSignal<Assignment | null> = signal(null);
  protected readonly courseTitle: WritableSignal<string> = signal('');
  protected readonly rows: WritableSignal<StudentRow[]> = signal([]);
  protected readonly copied: WritableSignal<boolean> = signal(false);
  protected readonly pendingOpen: WritableSignal<boolean> = signal(false);
  protected readonly sortBy: WritableSignal<StudentSort> = signal('name');

  protected readonly sortOptions: readonly SortOption[] = [
    { value: 'name', label: 'Name (A–Z)' },
    { value: 'committed', label: 'Committed first' },
    { value: 'not-committed', label: 'Not committed first' },
    { value: 'commits-desc', label: 'Most commits' },
    { value: 'commits-asc', label: 'Fewest commits' }
  ];

  protected readonly activeSortLabel = computed(() =>
    this.sortOptions.find(option => option.value === this.sortBy())?.label ?? 'Name (A–Z)');

  protected readonly DeadlineKind = DeadlineKind;

  /** The first load is done; until then the page is hidden, so no count shows before the students are known. */
  protected readonly loaded: WritableSignal<boolean> = signal(false);

  protected readonly studentUrl = computed(() => `${window.location.origin}/my-assignments/${this.id()}`);
  protected readonly title = computed(() => this.assignment()?.title ?? '');
  protected readonly deadline = computed(() => this.assignment()?.deadline ?? null);
  protected readonly deadlineKind = computed(() => this.assignment()?.deadlineKind ?? DeadlineKind.None);

  protected readonly isHard = computed(() => this.deadlineKind() === DeadlineKind.Hard);
  protected readonly isSoft = computed(() => this.deadlineKind() !== DeadlineKind.Hard);
  protected readonly deadlinePassed = computed(() => {
    const deadline = this.deadline();

    return deadline !== null && this.clock.now().isAfter(deadline);
  });

  protected readonly acceptedRows = computed(() => {
    const accepted = this.rows().filter(row => row.accepted);
    const mode = this.sortBy();

    return [...accepted].sort((left, right) => {
      if (mode === 'committed') {
        const diff = Number(right.pushed) - Number(left.pushed);
        if (diff !== 0) {
          return diff;
        }
      } else if (mode === 'not-committed') {
        const diff = Number(left.pushed) - Number(right.pushed);
        if (diff !== 0) {
          return diff;
        }
      } else if (mode === 'commits-desc' || mode === 'commits-asc') {
        const leftCount = left.commits ?? (left.pushed ? 1 : 0);
        const rightCount = right.commits ?? (right.pushed ? 1 : 0);
        const diff = mode === 'commits-desc' ? rightCount - leftCount : leftCount - rightCount;
        if (diff !== 0) {
          return diff;
        }
      }

      return left.name.localeCompare(right.name);
    });
  });
  protected readonly pendingRows = computed(() => this.rows().filter(row => !row.accepted));
  protected readonly nothingAccepted = computed(() => !this.loading() && this.acceptedRows().length === 0);
  protected readonly everyoneAccepted = computed(() => this.pendingRows().length === 0);

  protected readonly acceptedCount = computed(() => this.acceptedRows().length);
  protected readonly totalCount = computed(() => this.rows().length);
  protected readonly toReviewCount = computed(() => this.acceptedRows().filter(row => row.needsReview).length);
  /** How many students have at least one commit after the deadline. */
  protected readonly lateCount = computed(() => this.acceptedRows().filter(row => row.late).length);

  /**
   * Every student falls into exactly one slice, so the slices add up to the whole class. A hard
   * deadline takes write access away, so it has no late slice.
   */
  protected readonly slices = computed(() => {
    const pushed = this.acceptedRows().filter(row => row.pushed);
    const late = this.isHard() ? 0 : pushed.filter(row => row.late).length;
    const onTime = Math.max(0, pushed.length - late);
    const total = this.totalCount();
    const nothing = Math.max(0, total - onTime - late);
    let startAngle = -Math.PI / 2;

    return [
      { label: this.isHard() ? 'Pushed' : 'Pushed on time', count: onTime,
        color: 'var(--color-success-text)' },
      ...(this.isHard() ? [] : [{ label: 'Pushed late', count: late, color: 'var(--color-accent)' }]),
      { label: 'Nothing pushed', count: nothing, color: 'var(--color-urgency-overdue)' }
    ].map(slice => {
      const share = total === 0 ? 0 : (slice.count / total) * 100;
      const sweep = total === 0 ? 0 : (slice.count / total) * Math.PI * 2;
      const endAngle = startAngle + sweep;
      const isFull = total > 0 && slice.count === total;
      const path = slice.count === 0 || isFull
        ? ''
        : this.wedgePath(startAngle, endAngle);
      startAngle = endAngle;

      return { ...slice, share, percent: Math.round(share), isFull, path };
    });
  });

  private wedgePath(startAngle: number, endAngle: number): string {
    const r = 50;
    const cx = 50;
    const cy = 50;
    const x1 = cx + r * Math.cos(startAngle);
    const y1 = cy + r * Math.sin(startAngle);
    const x2 = cx + r * Math.cos(endAngle);
    const y2 = cy + r * Math.sin(endAngle);
    const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;

    return `M ${cx} ${cy} L ${x1.toFixed(3)} ${y1.toFixed(3)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(3)} ${y2.toFixed(3)} Z`;
  }

  /** The first few avatars of the people who have not accepted, for the collapsed group. */
  protected readonly pendingPreview = computed(() => this.pendingRows().slice(0, AVATAR_STACK));
  protected readonly pendingMore = computed(() => Math.max(0, this.pendingRows().length - AVATAR_STACK));

  public async ngOnInit(): Promise<void> {
    this.loading.set(true);
    try {
      await this.loadAssignment();
      await this.reload();
    } finally {
      this.loading.set(false);
      this.loaded.set(true);
    }
  }

  protected async copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.studentUrl());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      this.snackbar.show('Could not copy the link');
    }
  }

  /** No reminder endpoint exists, so "Remind all" hands the teacher the link to pass on. */
  protected async remindAll(): Promise<void> {
    await this.copyLink();
    this.snackbar.show('Student link copied — send it to the class');
  }

  protected togglePending(): void {
    this.pendingOpen.update(open => !open);
  }

  protected setSort(mode: StudentSort): void {
    this.sortBy.set(mode);
  }

  protected async handleEditClicked(): Promise<void> {
    await this.router.navigate(['assignments', this.id(), 'edit']);
  }

  protected async handleDownloadAllClicked(): Promise<void> {
    await this.router.navigate(['assignments', this.id(), 'download']);
  }

  protected async handleShareClicked(): Promise<void> {
    const assignment = this.assignment();
    if (assignment === null) {
      return;
    }
    const courses = await this.courses.getCourses();
    if (courses === null) {
      this.snackbar.show('Could not load your courses');

      return;
    }
    const picked: number[] | undefined = await firstValueFrom(this.dialog.open(ShareAssignmentDialog, {
      data: {
        title: assignment.title,
        courses: courses.filter(course => course.id !== assignment.courseId && !course.isReadOnly)
      },
      width: '32rem'
    }).afterClosed());
    if (!picked?.length) {
      return;
    }
    this.sharing.set(true);
    const result = await this.service.share(assignment.id, picked);
    this.sharing.set(false);
    this.snackbar.show(result === 'ok'
      ? `Shared to ${picked.length} ${picked.length === 1 ? 'course' : 'courses'}`
      : 'Could not share the assignment; no course got a copy');
  }

  protected async viewAnalytics(row: StudentRow): Promise<void> {
    if (row.acceptanceId === null) {
      return;
    }
    await this.router.navigate(['assignments', this.id(), 'acceptances', row.acceptanceId, 'analytics']);
  }

  protected async runAction(row: StudentRow): Promise<void> {
    if (row.action === null) {
      return;
    }
    if (row.action.kind === 'repository') {
      this.openRepository(row);

      return;
    }
    await this.openFeedbackPr(row);
  }

  protected openRepository(row: StudentRow): void {
    if (row.repoUrl !== null) {
      window.open(row.repoUrl, '_blank', 'noopener');
    }
  }

  private async openFeedbackPr(row: StudentRow): Promise<void> {
    if (row.acceptanceId === null) {
      return;
    }
    this.openingPr.set(row.acceptanceId);
    const result = await this.service.openFeedbackPr(row.acceptanceId);
    this.openingPr.set(null);
    if (result === 'forbidden' || result === 'not-found' || result === null) {
      this.snackbar.show('Could not open the review pull request');

      return;
    }
    window.open(result.htmlUrl, '_blank', 'noopener');
    this.snackbar.show('Review pull request ready');
    await this.reload();
  }

  private async loadAssignment(): Promise<void> {
    const assignment = await this.service.getForEdit(Number(this.id()));
    if (assignment === 'forbidden' || assignment === null) {
      return;
    }
    this.assignment.set(assignment);
    const course = await this.courses.getCourseById(assignment.courseId);
    if (course !== null) {
      this.courseTitle.set(course.title);
    }
  }

  private async reload(): Promise<void> {
    this.loading.set(true);
    try {
      await this.loadRows();
    } finally {
      this.loading.set(false);
    }
  }

  private async loadRows(): Promise<void> {
    const submissions = await this.service.getStudents(Number(this.id()));
    if (submissions === null) {
      this.snackbar.show('Could not load the student list');

      return;
    }

    // one request for the whole class; without it the rows still render, just without commit counts
    const summary = await this.service.getCommitSummary(Number(this.id()));
    const counts = new Map<number, CommitSummary>(
      summary === null || summary === 'forbidden' ? [] : summary.map(entry => [entry.acceptanceId, entry]));

    const accepted = submissions.map(submission => this.toRow(submission, counts));
    const knownIds = new Set(accepted.map(row => row.studentId));
    const courseId = this.assignment()?.courseId ?? null;
    const participants = courseId === null ? null : await this.courses.getParticipants(courseId);
    const missing = participants === null
      ? []
      : participants.participants
        .filter(participant => !knownIds.has(participant.id))
        .map(participant => this.toUnacceptedRow(participant.id, participant.firstName, participant.lastName));

    this.rows.set([...accepted, ...missing]);
  }

  private toRow(submission: StudentSubmission, counts: Map<number, CommitSummary>): StudentRow {
    const summary = counts.get(submission.acceptanceId);
    const lateCommits = summary?.lateCommitCount ?? null;
    const late = (lateCommits ?? 0) > 0 || submission.late;
    const pushed = (summary?.commitCount != null ? summary.commitCount > 0 : submission.lastPushAt !== null) || late;

    return {
      acceptanceId: submission.acceptanceId,
      studentId: submission.studentId,
      name: `${submission.lastName} ${submission.firstName}`,
      studentNumber: submission.studentNumber,
      initials: this.initialsOf(submission.firstName, submission.lastName),
      commits: summary?.commitCount ?? null,
      lateCommits,
      late,
      pushed,
      badge: this.badgeOf(submission),
      action: this.actionOf(submission),
      repoUrl: submission.repoUrl,
      accepted: true,
      needsReview: submission.feedbackState === FeedbackState.None && submission.lastPushAt !== null
    };
  }

  private toUnacceptedRow(id: number, firstName: string, lastName: string): StudentRow {
    return {
      acceptanceId: null,
      studentId: id,
      name: `${lastName} ${firstName}`,
      studentNumber: null,
      initials: this.initialsOf(firstName, lastName),
      commits: null,
      lateCommits: null,
      late: false,
      pushed: false,
      badge: null,
      action: null,
      repoUrl: null,
      accepted: false,
      needsReview: false
    };
  }

  /**
   * Only a repository that is not usable yet gets a badge: progress and lateness are told by the
   * commit counts, and whether feedback was given by the Review button.
   */
  private badgeOf(submission: StudentSubmission): { label: string; tone: BadgeTone; icon: string | null } | null {
    if (submission.status === SubmissionStatus.Failed) {
      return { label: 'Setup failed', tone: 'danger', icon: null };
    }
    if (submission.status === SubmissionStatus.Provisioning) {
      return { label: 'Setting up', tone: 'neutral', icon: null };
    }
    if (submission.status === SubmissionStatus.DownloadOnly) {
      return { label: 'Accepted', tone: 'neutral', icon: null };
    }

    return null;
  }

  private actionOf(submission: StudentSubmission): { label: string; kind: 'feedback' | 'repository' } | null {
    if (submission.status === SubmissionStatus.DownloadOnly
        || submission.feedbackState !== FeedbackState.None) {
      return null;
    }
    if (submission.lastPushAt === null) {
      return { label: 'Review', kind: 'repository' };
    }

    return { label: 'Review', kind: 'feedback' };
  }

  private initialsOf(firstName: string, lastName: string): string {
    const initials = `${firstName.trim().charAt(0)}${lastName.trim().charAt(0)}`.toUpperCase();

    return initials === '' ? '?' : initials;
  }
}
