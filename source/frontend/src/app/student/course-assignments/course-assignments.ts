import { Component, computed, DestroyRef, inject, input, OnInit, signal, Signal, WritableSignal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { LocalDatePipe } from '../../../core/pipes/local-date-pipe';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatCard, MatCardContent } from '@angular/material/card';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatTabsModule } from '@angular/material/tabs';
import { Instant } from '@js-joda/core';
import { CourseDetail } from '../../course-detail/course-detail';
import { CourseIcon } from '../../shared/course-icon/course-icon';
import { LoadingBar } from '../../shared/loading-bar/loading-bar';
import { pollWhilePending } from '../../../core/util/provisioning-poll';
import { ConfirmDeleteService } from '../../shared/confirm-delete-dialog/confirm-delete-dialog';
import { AssignmentService, DeadlineKind, SubmissionStatus } from '../../../core/services/assignment-service';
import {
  CourseParticipant, CourseService, CourseTeacherParticipant
} from '../../../core/services/course-service';
import { CourseTeacherService } from '../../../core/services/course-teacher-service';
import { LessonManagerService } from '../../../core/services/lesson-manager-service';
import { MeService } from '../../../core/services/me-service';
import { SessionService } from '../../../core/auth/session-service';
import { SnackbarService } from '../../../core/services/snackbar-service';
import { NowService } from '../../../core/services/now-service';
import { UserRole, UserService, UserSummary } from '../../../core/services/user-service';
import { Role } from '../../../core/auth/roles';
import { LessonManager } from './lesson-manager/lesson-manager';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';
import {
  AssignmentView,
  assignmentViewOf,
  DueUrgency,
  dueUrgency,
  isHiddenNow,
  relativeDue,
  studentAssignmentState,
  timestampLabel,
  urgencyMarks
} from '../../../core/util/assignment-state';
import { SteadyLabel } from '../../shared/steady-label/steady-label';
import { ScrollHint } from '../../shared/scroll-hint/scroll-hint';

const SEARCH_DEBOUNCE_MS = 300;
const MIN_SEARCH_LENGTH = 2;

interface CourseAssignment {
  id: number;
  title: string;
  deadline: Instant | null;
  deadlineKind: DeadlineKind;
  accepted: boolean | null;
  status: SubmissionStatus | null;
  /** Last push of the student's own repository; only a student knows this. */
  lastPushAt: Instant | null;
  late: boolean;
  /** False while it is hidden from students; only a teacher ever sees such an assignment. */
  published: boolean;
  /** When a hidden assignment goes live by itself; null means the teacher publishes it. */
  publishAt: Instant | null;
}

/** A student assignment with the state it is in, the same states the My Assignments page uses. */
interface StudentRow {
  id: number;
  title: string;
  deadline: Instant | null;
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

type DateSort = 'date-ascending' | 'date-descending';

interface AssignmentDateGroup {
  key: string;
  date: Date;
  assignments: CourseAssignment[];
}

/** Hidden assignments that appear for students at the same moment. */
interface HiddenGroup {
  key: number;
  appearsAt: Date;
  assignments: CourseAssignment[];
}

interface AssignmentSections {
  dated: AssignmentDateGroup[];
  noDate: CourseAssignment[];
  /** Hidden ones that appear by themselves, soonest first. */
  hiddenScheduled: HiddenGroup[];
  /** Hidden ones that stay hidden until the teacher publishes them. */
  hiddenManual: CourseAssignment[];
  hiddenCount: number;
}

@Component({
  selector: 'app-course-assignments',
  imports: [ScrollHint, SteadyLabel, 
    LocalDatePipe, NgTemplateOutlet, RouterLink, FormsModule, MatButton, MatIconButton, MatCard,
    MatCardContent, MatFormField, MatLabel, MatIcon, MatInput, MatMenuModule, MatTabsModule,
    CourseDetail, CourseIcon, LoadingBar, LessonManager, TranslatePipe
  ],
  templateUrl: './course-assignments.html',
  styleUrls: ['./course-assignments.scss', '../../my-courses/my-courses.scss']
})
export class CourseAssignments implements OnInit {
  private readonly assignmentService = inject(AssignmentService);
  private readonly route = inject(ActivatedRoute);
  private readonly courseService = inject(CourseService);
  private readonly courseTeacherService = inject(CourseTeacherService);
  private readonly lessonManagerService = inject(LessonManagerService);
  private readonly userService = inject(UserService);
  private readonly me = inject(MeService);
  protected readonly session = inject(SessionService);
  private readonly snackbar = inject(SnackbarService);
  private readonly clock = inject(NowService);
  private readonly confirmDelete = inject(ConfirmDeleteService);

  /** Bound from the route parameter (withComponentInputBinding). */
  public readonly courseId = input.required<string>();

  protected readonly title: WritableSignal<string> = signal('Course');
  protected readonly assignments: WritableSignal<CourseAssignment[]> = signal([]);
  protected readonly participants: WritableSignal<CourseParticipant[]> = signal([]);
  protected readonly participantTotals = signal(new Map<number, { thumbsUpCount: number; thumbsDownCount: number }>());
  protected readonly teachers: WritableSignal<CourseTeacherParticipant[]> = signal([]);
  protected readonly loading: WritableSignal<boolean> = signal(false);
  protected readonly selectedTab = signal(0);
  protected readonly dateSort = signal<DateSort>('date-ascending');
  protected readonly sortByTitle = signal(false);

  /** The state switch a student sees: the same To do / Pushed / Past due as My Assignments. */
  protected readonly studentView = signal<AssignmentView>('todo');
  protected readonly accepting = signal<number | null>(null);
  protected readonly publishing = signal<number | null>(null);
  protected readonly deleting = signal<number | null>(null);
  protected readonly SubmissionStatus = SubmissionStatus;

  /** A student's repository is created in the background; ask again until every bar on the page is done. */
  private readonly watchSetup = pollWhilePending(
    inject(DestroyRef),
    () => !this.session.isTeacher() && this.assignments().some(assignment =>
      assignment.accepted === true && assignment.status === SubmissionStatus.Provisioning),
    () => this.loadAssignments(true));

  /** The icon seed of every course, so a course always shows the icon it really has. */
  protected readonly iconSeeds: WritableSignal<Map<number, string | null>> = signal(new Map());

  /** Students see their work split by state, teachers see every assignment of the course. */
  protected readonly studentRows: Signal<StudentRow[]> = computed(() => {
    const now = this.clock.now();

    return this.assignments().map(assignment => {
      const view = assignmentViewOf(studentAssignmentState({
        accepted: assignment.accepted === true,
        status: assignment.status,
        lastPushAt: assignment.lastPushAt,
        late: assignment.late,
        deadline: assignment.deadline
      }, now));

      return {
        id: assignment.id,
        title: assignment.title,
        deadline: assignment.deadline,
        accepted: assignment.accepted === true,
        settingUp: assignment.accepted === true && assignment.status === SubmissionStatus.Provisioning,
        view,
        due: this.dueText(assignment.deadline, now),
        urgency: dueUrgency(assignment.deadline, now),
        pushed: view === 'pushed' && assignment.lastPushAt !== null
          ? `Pushed ${timestampLabel(assignment.lastPushAt)}`
          : ''
      };
    });
  });

  protected readonly todoCount: Signal<number> = computed(() => this.countStudentRows('todo'));
  protected readonly pushedCount: Signal<number> = computed(() => this.countStudentRows('pushed'));
  protected readonly pastDueCount: Signal<number> = computed(() => this.countStudentRows('past-due'));

  /** The rows of the state the student is looking at, soonest deadline first. */
  protected readonly visibleStudentRows: Signal<StudentRow[]> = computed(() =>
    this.studentRows()
      .filter(row => row.view === this.studentView())
      .sort((left, right) => {
        if (left.deadline === null && right.deadline === null) {
          return left.title.localeCompare(right.title);
        }
        if (left.deadline === null) {
          return 1;
        }
        if (right.deadline === null) {
          return -1;
        }

        return left.deadline.compareTo(right.deadline);
      }));

  /** The heading follows the open tab; teachers have Lessons where students have Overview. */
  protected readonly heading: Signal<string> = computed(() => {
    const index = this.selectedTab();

    if (index === 0) {
      return this.title();
    }

    if (this.session.isTeacher()) {
      return `${this.title()}'s ${index === 1 ? 'Lessons' : index === 2 ? 'Participants' : 'Settings'}`;
    }

    // Overview is a shortcut to My Assignments, so the course keeps its own name there.
    return index === 2 ? `${this.title()}'s Participants` : this.title();
  });
  protected readonly assignmentSections = computed<AssignmentSections>(() => {
    const direction = this.dateSort();
    const titleFirst = this.sortByTitle();
    const compare = (left: CourseAssignment, right: CourseAssignment): number => {
      if (titleFirst) {
        const byTitle = left.title.localeCompare(right.title);
        if (byTitle !== 0) {
          return byTitle;
        }
      }
      if (left.deadline === null && right.deadline === null) {
        return left.title.localeCompare(right.title);
      }
      if (left.deadline === null) {
        return 1;
      }
      if (right.deadline === null) {
        return -1;
      }

      const byDate = left.deadline.compareTo(right.deadline);

      return direction === 'date-descending' ? -byDate : byDate;
    };

    // Every dated assignment is grouped by its deadline date, so the date is read from the
    // subsection heading instead of from each card. Undated work gets its own flat section.
    const byDate = new Map<string, AssignmentDateGroup>();
    const noDate: CourseAssignment[] = [];

    const now = this.clock.now();
    const hiddenByMoment = new Map<number, HiddenGroup>();
    const hiddenManual: CourseAssignment[] = [];

    for (const assignment of this.assignments()) {
      if (isHiddenNow({ isPublished: assignment.published, publishAt: assignment.publishAt }, now)) {
        if (assignment.publishAt === null) {
          hiddenManual.push(assignment);
        } else {
          const minute = Math.floor(assignment.publishAt.epochSecond() / 60);
          const group: HiddenGroup = hiddenByMoment.get(minute)
            ?? { key: minute, appearsAt: this.formatDeadline(assignment.publishAt), assignments: [] };
          group.assignments.push(assignment);
          hiddenByMoment.set(minute, group);
        }
        continue;
      }

      if (assignment.deadline === null) {
        noDate.push(assignment);
        continue;
      }

      const date = this.formatDeadline(assignment.deadline);
      const key = this.dateKey(date);
      const group: AssignmentDateGroup = byDate.get(key) ?? { key, date, assignments: [] };
      group.assignments.push(assignment);
      byDate.set(key, group);
    }

    const toGroups = (groups: Map<string, AssignmentDateGroup>): AssignmentDateGroup[] =>
      [...groups.values()]
        .sort((left, right) => direction === 'date-descending'
          ? right.date.getTime() - left.date.getTime()
          : left.date.getTime() - right.date.getTime())
        .map(group => ({ ...group, assignments: group.assignments.sort(compare) }));

    const hiddenScheduled = [...hiddenByMoment.values()]
      .sort((left, right) => left.key - right.key)
      .map(group => ({ ...group, assignments: group.assignments.sort(compare) }));
    const hiddenCount = hiddenScheduled.reduce((sum, group) => sum + group.assignments.length, 0)
      + hiddenManual.length;

    return {
      dated: toGroups(byDate),
      noDate: noDate.sort(compare),
      hiddenScheduled,
      hiddenManual: hiddenManual.sort(compare),
      hiddenCount
    };
  });

  protected readonly students = computed(() => this.participants().filter(participant => participant.role === Role.Student));

  /** Every thumbs mark across all lessons, so the students heading can say how much was recorded. */
  protected readonly totalThumbs = computed(() => {
    let total = 0;
    for (const totals of this.participantTotals().values()) {
      total += totals.thumbsUpCount + totals.thumbsDownCount;
    }

    return total;
  });
  protected readonly showStudentSearch = signal(false);
  protected readonly studentSearchTerm = signal('');
  protected readonly studentSearchResults = signal<CourseParticipant[]>([]);
  protected readonly studentSearching = signal(false);
  protected readonly showTeacherSearch = signal(false);
  protected readonly teacherSearchTerm = signal('');
  protected readonly teacherSearchResults = signal<UserSummary[]>([]);
  protected readonly teacherSearching = signal(false);

  private studentSearchTimer: ReturnType<typeof setTimeout> | null = null;
  private teacherSearchTimer: ReturnType<typeof setTimeout> | null = null;

  protected get coursesRoute(): string {
    return this.session.isTeacher() ? '/my-courses' : '/my-assignments';
  }

  protected formatDeadline(deadline: Instant): Date {
    return new Date(deadline.toEpochMilli());
  }

  /** The seed of a course's icon, so a course always shows the icon it really has. */
  protected iconSeed(): string | null {
    return this.iconSeeds().get(this.courseIdNumber()) ?? null;
  }

  /** The course id as a number, so the icon component can look the seed up. */
  protected courseIdNumber(): number {
    return Number(this.courseId());
  }

  /** Switches between the To do / Pushed / Past due states a student works in. */
  protected setStudentView(view: AssignmentView): void {
    this.studentView.set(view);
  }

  /** Accepts an assignment from the course page, the same action the My Assignments page offers. */
  protected async accept(row: StudentRow): Promise<void> {
    this.accepting.set(row.id);
    const result = await this.assignmentService.accept(row.id);
    this.accepting.set(null);

    if (result === 'conflict') {
      await this.loadAssignments();

      return;
    }
    if (typeof result === 'string' || result === null) {
      this.snackbar.show('Could not accept the assignment');

      return;
    }

    this.assignments.update(assignments => assignments.map(assignment =>
      assignment.id === row.id
        ? { ...assignment, accepted: true, status: result.status ?? SubmissionStatus.Provisioning }
        : assignment));
    this.snackbar.show('Assignment accepted');
    this.watchSetup();
  }

  private countStudentRows(view: AssignmentView): number {
    return this.studentRows().filter(row => row.view === view).length;
  }

  /** The deadline is relative, so a card says "Due in 3 days" instead of a bare date. */
  private dueText(deadline: Instant | null, now: Instant): string {
    if (deadline === null) {
      return 'No due date';
    }

    const relative = relativeDue(deadline, now);
    const marks = urgencyMarks(dueUrgency(deadline, now));

    return deadline.isBefore(now) ? `Overdue · ${relative}${marks}` : `Due ${relative}${marks}`;
  }

  private dateKey(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  public async ngOnInit(): Promise<void> {
    const tab = this.route.snapshot.queryParamMap.get('tab');
    if (tab === 'settings' && this.session.isTeacher()) {
      this.selectedTab.set(3);
    } else if (tab === 'participants') {
      // Both role-specific course layouts put Participants at index 2.
      this.selectedTab.set(2);
    } else if (!this.session.isTeacher()) {
      // A student opens the course on Overview, where their own work is split by state.
      this.selectedTab.set(1);
    }

    this.loading.set(true);
    try {
      await this.me.load();

      const course = await this.courseService.getParticipants(Number(this.courseId()));
      if (course === null) {
        this.snackbar.show('Could not load course participants');

        return;
      }

      this.title.set(course.title);
      this.participants.set(course.participants);
      this.teachers.set(course.teachers);
      this.iconSeeds.set(await this.courseService.getCourseIconSeeds());
      if (this.session.isTeacher() && this.selectedTab() === 2) {
        await this.loadParticipantTotals();
      }

      await this.loadAssignments();
    } finally {
      this.loading.set(false);
    }
  }

  protected handleTabSelected(index: number): void {
    this.selectedTab.set(index);
    if (this.session.isTeacher() && index === 2) {
      void this.loadParticipantTotals();
    }
  }

  private async loadParticipantTotals(): Promise<void> {
    const participants = await this.lessonManagerService.getParticipantTotals(Number(this.courseId()));
    if (participants === null) {
      this.snackbar.show('Could not load student participation totals');

      return;
    }
    this.participantTotals.set(new Map(participants.map(participant => [
      participant.studentId,
      { thumbsUpCount: participant.thumbsUpCount, thumbsDownCount: participant.thumbsDownCount }
    ])));
  }

  /** Loads the assignments of this course: all of them for a teacher, the student's own for a student. */
  private async loadAssignments(silent = false): Promise<void> {
    if (this.session.isTeacher()) {
      const assignments = await this.assignmentService.listForCourse(Number(this.courseId()));
      if (assignments === null) {
        this.snackbar.show('Could not load assignments');

        return;
      }
      this.assignments.set(assignments.map(assignment => ({
        id: assignment.id,
        title: assignment.title,
        deadline: assignment.deadline,
        deadlineKind: assignment.deadlineKind,
        accepted: null,
        status: null,
        lastPushAt: null,
        late: false,
        published: assignment.isPublished,
        publishAt: assignment.publishAt
      })));

      return;
    }

    const mine = await this.assignmentService.listMine(silent);
    if (mine === null) {
      if (!silent) {
        this.snackbar.show('Could not load your assignments');
      }

      return;
    }
    const courseId = Number(this.courseId());
    const assignments = [...mine.accepted, ...mine.unaccepted]
      .filter(assignment => assignment.courseId === courseId)
      .map(assignment => ({
        id: assignment.id,
        title: assignment.title,
        deadline: assignment.deadline,
        deadlineKind: assignment.deadlineKind,
        accepted: assignment.accepted,
        status: assignment.status,
        lastPushAt: assignment.lastPushAt,
        late: assignment.late,
        published: true,
        publishAt: null
      }));
    this.assignments.set(assignments);
    this.watchSetup();
  }

  /** Whether the hidden section is open; it starts closed so it does not crowd the assignments. */
  protected readonly hiddenOpen = signal(false);

  protected toggleHidden(): void {
    this.hiddenOpen.update(open => !open);
  }

  /** "hard deadline" or "soft deadline", so a card says what a late push does. */
  protected deadlineKindLabel(kind: DeadlineKind): string {
    return kind === DeadlineKind.Hard ? 'hard deadline' : 'soft deadline';
  }

  /** The link a teacher hands to students for an assignment, the same one the submissions page copies. */
  protected async copyStudentLink(assignmentId: number): Promise<void> {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/my-assignments/${assignmentId}`);
      this.snackbar.show('Student link copied');
    } catch {
      this.snackbar.show('Could not copy the link');
    }
  }

  protected async deleteAssignment(assignment: CourseAssignment): Promise<void> {
    const confirmed = await this.confirmDelete.confirm({
      name: assignment.title,
      message: 'The assignment and its student submissions, associated repositories, and starter archive '
        + 'will be permanently deleted. This cannot be undone.'
    });
    if (!confirmed) {
      return;
    }

    this.deleting.set(assignment.id);
    const result = await this.assignmentService.remove(assignment.id);
    this.deleting.set(null);
    if (result !== 'ok') {
      this.snackbar.show(result === 'forbidden'
        ? 'You are not allowed to delete this assignment'
        : 'Could not delete the assignment');

      return;
    }

    this.assignments.update(assignments => assignments.filter(item => item.id !== assignment.id));
    this.snackbar.show('Assignment deleted');
  }

  protected async publish(assignmentId: number): Promise<void> {
    this.publishing.set(assignmentId);
    const result = await this.assignmentService.publish(assignmentId);
    this.publishing.set(null);
    if (result !== 'ok') {
      this.snackbar.show('Could not publish the assignment');

      return;
    }
    this.assignments.update(list => list.map(a => a.id === assignmentId ? { ...a, published: true, publishAt: null } : a));
    this.snackbar.show('Assignment published');
  }

  protected async removeParticipant(participant: CourseParticipant): Promise<void> {
    const name = `${participant.firstName} ${participant.lastName}`;
    // The list closes up after each removal, so without the question clicking on the same spot took out one
    // student after another.
    const confirmed = await this.confirmDelete.confirm({
      heading: `Remove ${name}?`,
      message: `${name} will no longer see “${this.title()}” or its assignments. Their repositories are kept, `
        + 'and you can add them back from the student search.',
      confirmLabel: 'Remove from course',
      icon: 'person_remove'
    });
    if (!confirmed) {
      return;
    }

    const removed = await this.courseService.removeParticipant(Number(this.courseId()), participant.id);
    if (!removed) {
      this.snackbar.show('Could not remove course participant');

      return;
    }

    this.participants.update(participants => participants.filter(member => member.id !== participant.id));
    this.snackbar.show('Participant removed from this course');
  }

  protected toggleStudentSearch(): void {
    this.showStudentSearch.update(show => !show);
    this.studentSearchTerm.set('');
    this.studentSearchResults.set([]);
  }

  protected handleStudentSearchChange(term: string): void {
    this.studentSearchTerm.set(term);
    if (this.studentSearchTimer !== null) {
      clearTimeout(this.studentSearchTimer);
    }
    if (term.trim().length < MIN_SEARCH_LENGTH) {
      this.studentSearchResults.set([]);
      return;
    }
    this.studentSearchTimer = setTimeout(() => void this.runStudentSearch(term.trim()), SEARCH_DEBOUNCE_MS);
  }

  protected async addStudent(user: CourseParticipant): Promise<void> {
    const added = await this.courseService.addParticipant(Number(this.courseId()), user.id);
    if (!added) {
      this.snackbar.show('Could not add student to this course');
      return;
    }

    this.participants.update(participants => participants.some(participant => participant.id === user.id)
      ? participants
      : [...participants, { id: user.id, firstName: user.firstName, lastName: user.lastName,
        class: user.class, role: Role.Student }]);
    await this.loadParticipantTotals();
    this.toggleStudentSearch();
    this.snackbar.show(`Added ${user.firstName} ${user.lastName}`);
  }

  /** Two letters, so every row keeps a face without loading a picture for everyone. */
  protected initials(firstName: string, lastName: string): string {
    const letters = `${firstName[0] ?? ''}${lastName[0] ?? ''}`;

    return letters === '' ? '?' : letters.toUpperCase();
  }

  protected toggleTeacherSearch(): void {
    this.showTeacherSearch.update(show => !show);
    this.teacherSearchTerm.set('');
    this.teacherSearchResults.set([]);
  }

  protected handleTeacherSearchChange(term: string): void {
    this.teacherSearchTerm.set(term);
    if (this.teacherSearchTimer !== null) {
      clearTimeout(this.teacherSearchTimer);
    }
    if (term.trim().length < MIN_SEARCH_LENGTH) {
      this.teacherSearchResults.set([]);
      return;
    }
    this.teacherSearchTimer = setTimeout(() => void this.runTeacherSearch(term.trim()), SEARCH_DEBOUNCE_MS);
  }

  protected async addTeacher(user: UserSummary): Promise<void> {
    const result = await this.courseTeacherService.addTeacher(Number(this.courseId()), user.id);
    if (result !== 'ok') {
      this.snackbar.show(result === 'forbidden'
        ? 'Only the course owner or an admin can add co-teachers'
        : 'Could not add co-teacher');
      return;
    }

    this.teachers.update(teachers => teachers.some(teacher => teacher.id === user.id)
      ? teachers
      : [...teachers, { id: user.id, firstName: user.firstName, lastName: user.lastName, isOwner: false }]);
    this.toggleTeacherSearch();
  }

  protected async removeTeacher(teacher: CourseTeacherParticipant): Promise<void> {
    const result = await this.courseTeacherService.removeTeacher(Number(this.courseId()), teacher.id);
    if (result !== 'ok') {
      this.snackbar.show(result === 'forbidden'
        ? 'Only the course owner or an admin can remove co-teachers'
        : 'Could not remove co-teacher');
      return;
    }

    this.teachers.update(teachers => teachers.filter(member => member.id !== teacher.id));
  }

  protected teacherDisplayName(teacher: UserSummary): string {
    return `${teacher.firstName} ${teacher.lastName}`.trim().replace(/\s+/g, ' ');
  }

  private async runStudentSearch(term: string): Promise<void> {
    this.studentSearching.set(true);
    const results = await this.courseService.searchAvailableStudents(Number(this.courseId()), term);
    this.studentSearching.set(false);
    if (results === null) {
      this.snackbar.show('Could not search students');
      return;
    }

    this.studentSearchResults.set(results);
  }

  private async runTeacherSearch(term: string): Promise<void> {
    this.teacherSearching.set(true);
    const results = await this.userService.search(term, UserRole.Teacher);
    this.teacherSearching.set(false);
    if (results === null) {
      this.snackbar.show('Could not search teachers');
      return;
    }

    const existingIds = new Set(this.teachers().map(teacher => teacher.id));
    this.teacherSearchResults.set(results.filter(user =>
      !existingIds.has(user.id) && this.teacherDisplayName(user).length > 0));
  }

}
