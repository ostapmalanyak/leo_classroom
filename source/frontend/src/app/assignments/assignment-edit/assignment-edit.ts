import {
  afterNextRender, afterRenderEffect, Component, computed, ElementRef, inject, Injector, input, InputSignal,
  OnInit, signal, viewChild, WritableSignal
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { Duration, Instant, LocalDateTime, ZoneId } from '@js-joda/core';
import { MatIcon } from '@angular/material/icon';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { LoadingBar } from '../../shared/loading-bar/loading-bar';
//shhhhh
import {
  Assignment, AssignmentService, AssignmentWrite, DeadlineKind, DownloadSnapshotMode, RepositoryPreview,
  ShareDates, StarterArchivePreview, StarterSourceKind,
} from '../../../core/services/assignment-service';
import { CourseOverview, CourseService } from '../../../core/services/course-service';
import { IconStyleService } from '../../../core/services/icon-style-service';
import { SnackbarService } from '../../../core/services/snackbar-service';
  import { MeService } from '../../../core/services/me-service';
import { isHiddenNow } from '../../../core/util/assignment-state';
import { CourseIcon } from '../../shared/course-icon/course-icon';
import { MarkdownEditor } from '../../shared/markdown-editor/markdown-editor';
import { FOLDER_ICONS } from './folder-icons';
import { translate } from '../../../core/services/language-service';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';
import { SteadyLabel } from '../../shared/steady-label/steady-label';

/** How many issues the form has: the summary and the save button use it. */
type Issue = { message: string; field: 'title' | 'date' | 'time' | 'url' | 'publish' | 'archive' };

/** When students get to see the assignment. */
type Visibility = 'now' | 'date' | 'manual';

/** The dates of one course the assignment is shared into, when they differ from the form's. */
interface CourseDates {
  visibility: Visibility;
  publishDate: string;
  publishTime: string;
  deadlineDate: string;
  deadlineTime: string;
}

const BASE_STEPS = ['Basics', 'Starter', 'Deadline', 'Lifecycle'];
/** Index of the Courses step, which exists while other courses are chosen. */
const COURSES_STEP = 4;

/** One entry of the starter archive tree; folders carry their children. */
interface ArchiveNode {
  path: string;
  name: string;
  folder: boolean;
  kind: string;
  children: ArchiveNode[];
}

const MAX_TITLE_LENGTH = 100;
const MAX_YEARS_AHEAD = 5;

/**
 * The assignment form in four steps: basics, deadline, starter and lifecycle. Everything
 * is validated as it is typed, so the summary can say "1 issue to fix" while the teacher
 * is still in step one.
 */
@Component({
  selector: 'app-assignment-edit',
  imports: [SteadyLabel, FormsModule, RouterLink, MatIcon, MatSlideToggle, LoadingBar, MarkdownEditor, CourseIcon, NgTemplateOutlet, TranslatePipe],
  templateUrl: './assignment-edit.html',
  styleUrl: './assignment-edit.scss'
})
export class AssignmentEdit implements OnInit {
  private readonly service = inject(AssignmentService);
  private readonly courses = inject(CourseService);
  private readonly snackbar = inject(SnackbarService);
  private readonly meService = inject(MeService);
  private readonly iconStyle = inject(IconStyleService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);

  public readonly id: InputSignal<string | undefined> = input<string>();
  public readonly courseId: InputSignal<string | undefined> = input<string>();

  protected readonly DeadlineKind = DeadlineKind;
  protected readonly StarterSourceKind = StarterSourceKind;
  protected readonly DownloadSnapshotMode = DownloadSnapshotMode;
  protected readonly maxTitleLength = MAX_TITLE_LENGTH;
  /** A new assignment copied into other courses gets a last step that lists every course with its dates. */
  private readonly stepNames = computed(() =>
    !this.isEditMode() && this.alsoIn().length > 0 ? [...BASE_STEPS, 'Courses'] : BASE_STEPS);

  protected get steps(): readonly string[] {
    return this.stepNames();
  }

  protected readonly loading: WritableSignal<boolean> = signal(false);
  protected readonly saving: WritableSignal<boolean> = signal(false);
  protected readonly step: WritableSignal<number> = signal(0);

  protected readonly title: WritableSignal<string> = signal('');
  protected readonly description: WritableSignal<string> = signal('');
  protected readonly hints: WritableSignal<string> = signal('');
  protected readonly deadlineDate: WritableSignal<string> = signal('');
  protected readonly deadlineTime: WritableSignal<string> = signal('');
  protected readonly preferredDeadlineTime: WritableSignal<string | null> = signal(null);
  protected readonly deadlinePreferenceLoaded: WritableSignal<boolean> = signal(false);
  protected readonly showDefaultDeadlineTip = computed(
    () => this.id() === undefined && this.deadlinePreferenceLoaded() && this.preferredDeadlineTime() === null);
  protected readonly deadlineKind: WritableSignal<DeadlineKind> = signal(DeadlineKind.None);
  protected readonly hardRevokesRead: WritableSignal<boolean> = signal(false);
  protected readonly starterSource: WritableSignal<StarterSourceKind> = signal(StarterSourceKind.DescriptionOnly);
  protected readonly starterRepoUrl: WritableSignal<string> = signal('');
  protected readonly archivePreview: WritableSignal<StarterArchivePreview | null> = signal(null);
  protected readonly archiveUploading: WritableSignal<boolean> = signal(false);
  protected readonly archiveUploadError: WritableSignal<string | null> = signal(null);
  protected readonly archiveConfirmed: WritableSignal<boolean> = signal(false);
  protected readonly archiveConfigured: WritableSignal<boolean> = signal(false);
  /** Folders the reader closed; a path stays closed until it is opened again. */
  protected readonly collapsed: WritableSignal<ReadonlySet<string>> = signal(new Set<string>());
  protected readonly archiveHasTemplate: WritableSignal<boolean> = signal(false);
  protected readonly readme: WritableSignal<string> = signal('');
  // no longer offered in the form: starters now age out on their own (Repositories page); kept so that an
  // assignment saved before keeps its stored setting when it is saved again
  protected readonly autoDeleteEnabled: WritableSignal<boolean> = signal(false);
  protected readonly autoDeleteOn: WritableSignal<string> = signal('');
  protected readonly snapshotMode: WritableSignal<DownloadSnapshotMode> = signal(DownloadSnapshotMode.Deadline);
  protected readonly visibility: WritableSignal<Visibility> = signal('now');
  protected readonly publishDate: WritableSignal<string> = signal('');
  protected readonly publishTime: WritableSignal<string> = signal('');
  /** A published assignment stays published: students may already have accepted it. */
  protected readonly alreadyPublished: WritableSignal<boolean> = signal(false);

  /** The teacher's other courses: a new assignment can be created in them at the same time. */
  protected readonly otherCourses: WritableSignal<CourseOverview[]> = signal([]);
  protected readonly alsoIn: WritableSignal<number[]> = signal([]);
  protected readonly thisCourse: WritableSignal<CourseOverview | null> = signal(null);

  /** Courses whose dates differ from the form's; every other chosen course follows the form. */
  protected readonly courseDates: WritableSignal<ReadonlyMap<number, CourseDates>> = signal(new Map());

  /** The chosen courses in the order they were ticked, which is the order the Courses step lists them in. */
  protected readonly chosenCourses = computed(() => this.alsoIn()
    .map(id => this.otherCourses().find(course => course.id === id))
    .filter((course): course is CourseOverview => course !== undefined));

  /** What is wrong with each course's own dates; a course that follows the form has nothing of its own to check. */
  protected readonly courseErrors = computed(() => {
    const errors = new Map<number, string>();
    for (const id of this.alsoIn()) {
      const dates = this.courseDates().get(id);
      const error = dates === undefined ? null : this.datesError(dates);
      if (error !== null) {
        errors.set(id, error);
      }
    }

    return errors;
  });

  /** What the search box holds; the list narrows as it is typed. */
  protected readonly shareQuery = signal('');

  /**
   * The rows the list can show: the search term against title and roster. The order is the one the
   * courses arrived in, so ticking a row never reshuffles what is already on screen.
   */
  protected readonly shareMatches = computed(() => {
    const term = this.shareQuery().trim().toLowerCase();

    return this.otherCourses().filter(
      course => term === '' || `${course.title} ${course.rosterName}`.toLowerCase().includes(term));
  });

  /** A list, not a page: thirty rows is enough to pick from, the search box does the rest. */
  protected readonly shareRows = computed(() => this.shareMatches().slice(0, 30));

  protected shareFootnote(): string {
    const total = this.shareMatches().length;
    const shown = this.shareRows().length;

    if (total === 0) {
      return '';
    }

    return total > shown
      ? translate('Showing {{shown}} of {{total}}. Search to narrow it down.', { shown, total })
      : translate(total === 1 ? '{{count}} course' : '{{count}} courses', { count: total });
  }

  protected clearShareQuery(): void {
    this.shareQuery.set('');
  }

  /** A row answers the same two keys a checkbox does, because that is what the row is. */
  protected onShareKey(event: KeyboardEvent, courseId: number): void {
    if (event.key !== ' ' && event.key !== 'Enter') {
      return;
    }

    event.preventDefault();
    this.toggleAlsoIn(courseId);
  }

  protected clearAlsoIn(): void {
    this.alsoIn.set([]);
    this.courseDates.set(new Map());
  }

  /** The copy list on the last step: a row turns itself on or off, nothing else changes. */
  protected toggleAlsoIn(courseId: number): void {
    const chosen = this.alsoIn();

    this.alsoIn.set(
      chosen.includes(courseId) ? chosen.filter(id => id !== courseId) : [...chosen, courseId]);
    if (!this.alsoIn().includes(courseId)) {
      this.useFormDates(courseId);
    }
  }

  /** Gives a course its own dates, starting from the form's so only what differs has to be changed. */
  protected customizeDates(courseId: number): void {
    this.setCourseDates(courseId, {
      visibility: this.visibility(),
      publishDate: this.publishDate(),
      publishTime: this.publishTime(),
      deadlineDate: this.deadlineDate(),
      deadlineTime: this.deadlineTime()
    });
  }

  protected useFormDates(courseId: number): void {
    const next = new Map(this.courseDates());
    next.delete(courseId);
    this.courseDates.set(next);
  }

  protected updateCourseDates(courseId: number, change: Partial<CourseDates>): void {
    const dates = this.courseDates().get(courseId);
    if (dates !== undefined) {
      this.setCourseDates(courseId, { ...dates, ...change });
    }
  }

  private setCourseDates(courseId: number, dates: CourseDates): void {
    this.courseDates.set(new Map(this.courseDates()).set(courseId, dates));
  }

  /** The Appears column for a course with its own dates, worded like the summary's Visibility. */
  protected appearLabel(dates: CourseDates): string {
    if (dates.visibility === 'now') {
      return translate('Visible to students');
    }
    if (dates.visibility === 'manual') {
      return translate('Hidden until you publish');
    }

    const at = this.parseLocal(dates.publishDate, dates.publishTime);

    return at === null
      ? translate('Hidden, date missing')
      : translate('Appears {{date}}, {{time}}', { date: this.messageDate(at), time: dates.publishTime });
  }

  protected deadlineLabel(dates: CourseDates): string {
    if (!this.hasDeadline()) {
      return translate('None');
    }

    const at = this.parseLocal(dates.deadlineDate, dates.deadlineTime);

    return at === null ? translate('Invalid') : `${this.messageDate(at)}, ${dates.deadlineTime}`;
  }

  /** The same checks the Deadline step makes, for one course's own dates. */
  private datesError(dates: CourseDates): string | null {
    const deadline = this.hasDeadline() ? this.parseLocal(dates.deadlineDate, dates.deadlineTime) : null;
    if (this.hasDeadline()) {
      if (deadline === null) {
        return translate('Pick a date and a time for the deadline.');
      }
      if (deadline.getTime() <= Date.now()) {
        return translate('That date has passed. Pick {{date}} or later.', { date: this.messageDate(new Date()) });
      }
    }

    if (dates.visibility !== 'date') {
      return null;
    }

    const at = this.parseLocal(dates.publishDate, dates.publishTime);
    if (at === null) {
      return translate('Pick a date and a time, or choose to publish it yourself.');
    }
    if (at.getTime() <= Date.now()) {
      return translate('That moment has passed. Pick a time in the future.');
    }

    return deadline !== null && at.getTime() >= deadline.getTime()
      ? translate('The assignment must appear before its deadline.')
      : null;
  }

  /** What the share request says for a course with its own dates. */
  private shareDatesOf(courseId: number, dates: CourseDates): ShareDates {
    return {
      courseId,
      deadline: this.hasDeadline() ? this.parseLocal(dates.deadlineDate, dates.deadlineTime)?.toISOString() ?? null : null,
      isPublished: dates.visibility === 'now',
      publishAt: dates.visibility === 'date'
        ? this.parseLocal(dates.publishDate, dates.publishTime)?.toISOString() ?? null
        : null
    };
  }

  /** Today, so the date input cannot offer a day that has already passed. */
  protected readonly minDate = computed(() => this.formatDate(new Date()));

  /** Five years ahead, so a year like 44444 has no way into the form. */
  protected readonly maxDate = computed(() => `${new Date().getFullYear() + MAX_YEARS_AHEAD}-12-31`);

  protected readonly isEditMode = computed(() => this.id() !== undefined);

  /** What the Save button says while it runs; creating also sets up the starter repository. */
  protected readonly savingLabel = computed(() => {
    if (this.isEditMode()) {
      return translate('Saving…');
    }

    return translate(this.visibility() === 'now' ? 'Publishing…' : 'Creating…');
  });
  protected readonly isCopyRepo = computed(() => this.starterSource() === StarterSourceKind.CopyRepo);
  protected readonly isForkRepo = computed(() => this.starterSource() === StarterSourceKind.ForkOwnRepo);
  protected readonly isArchive = computed(() => this.starterSource() === StarterSourceKind.Archive);

  /** Both repository starters take a link or a ZIP; only the download-only one takes a ZIP alone. */
  protected readonly needsRepoUrl = computed(() => this.isCopyRepo() || this.isForkRepo());

  /**
   * One sentence that says what the chosen starter leaves the students with.
   * A ZIP means two different things in this form - a file students download, or the source of the
   * shared starter repository - so the sentence is always on screen, not only in the drop hint.
   */
  protected readonly starterOutcome = computed(() => {
    if (this.isArchive()) {
      return translate('Students download this ZIP. No repository is created and nothing is committed.');
    }
    if (this.usesArchiveUpload()) {
      return translate(this.isForkRepo()
        ? 'A starter repository is created from this ZIP; each student forks it.'
        : 'A starter repository is created from this ZIP; each student gets a private copy.');
    }
    if (this.isForkRepo()) {
      return translate('Each student forks this repository into their own account.');
    }
    if (this.isCopyRepo()) {
      return translate('Each student gets a private copy of this repository.');
    }

    return translate('No repository and no ZIP: students work from the description alone.');
  });
  protected readonly usesArchiveUpload = computed(() =>
    this.isArchive()
    || (!this.isEditMode() && (this.isForkRepo() || this.isCopyRepo()) && this.archivePreview() !== null));

  /**
   * A hard deadline closes the repository, so a fork that keeps receiving pushes from the
   * student cannot work with one. The backend rejects that combination; the form prevents it.
   */
  protected readonly forkBlocksHardDeadline = this.isForkRepo;
  protected readonly hasDeadline = computed(() => this.deadlineKind() !== DeadlineKind.None);
  /** The picked date and time as an instant; null while either field is still empty. */
  protected readonly deadline = computed<Instant | null>(() => {
    const date = this.deadlineDate();
    const time = this.deadlineTime();
    if (date === '' || time === '') {
      return null;
    }
    try {
      return LocalDateTime.parse(`${date}T${time}:00`)
                          .atZone(ZoneId.systemDefault())
                          .toInstant();
    } catch {
      return null;
    }
  });
  // ---- validation, recomputed on every change ----

  protected readonly titleError = computed<string | null>(() => {
    const title = this.title().trim();
    if (title === '') {
      return translate('A title is required.');
    }

    return title.length > MAX_TITLE_LENGTH
      ? translate('The title is {{length}} characters; {{max}} is the limit.', { length: title.length, max: MAX_TITLE_LENGTH })
      : null;
  });

  protected readonly deadlineError = computed<string | null>(() => {
    if (!this.hasDeadline()) {
      return null;
    }

    const date = this.deadlineDate();
    const time = this.deadlineTime();
    if (date === '' || time === '') {
      return translate('Pick a date and a time, or switch the deadline to None.');
    }

    const [year, month, day] = date.split('-').map(Number);
    const [hours, minutes] = time.split(':').map(Number);
    const at = new Date(year, month - 1, day, hours, minutes);
    if (Number.isNaN(at.getTime())) {
      return translate('That date does not exist. Pick another one.');
    }

    const latestYear = new Date().getFullYear() + MAX_YEARS_AHEAD;
    if (year > latestYear) {
      return translate('That year is not realistic. Pick a date up to {{year}}.', { year: latestYear });
    }

    const now = new Date();
    if (at.getTime() <= now.getTime()) {
      return translate('That date has passed. Pick {{date}} or later.', { date: this.messageDate(now) });
    }

    return null;
  });

  protected readonly publishError = computed<string | null>(() => {
    if (this.visibility() !== 'date') {
      return null;
    }

    const at = this.parseLocal(this.publishDate(), this.publishTime());
    if (at === null) {
      return translate('Pick a date and a time, or choose to publish it yourself.');
    }
    if (at.getTime() <= Date.now()) {
      return translate('That moment has passed. Pick a time in the future.');
    }

    const deadline = this.deadlineError() === null && this.hasDeadline()
      ? this.parseLocal(this.deadlineDate(), this.deadlineTime())
      : null;

    return deadline !== null && at.getTime() >= deadline.getTime()
      ? translate('The assignment must appear before its deadline.')
      : null;
  });

  protected readonly repoError = computed<string | null>(() => {
    if (!this.needsRepoUrl() || this.usesArchiveUpload()) {
      return null;
    }

    const url = this.starterRepoUrl().trim();
    if (url === '') {
      return translate('A repository URL is required when you copy a repository.');
    }

    return /^https:\/\/[^\s]+\.[^\s]+$/i.test(url)
      ? null
      : translate('The repository URL must be a full https address, for example https://forgejo.example/owner/repo.');
  });

  protected readonly archiveError = computed<string | null>(() => {
    if (!this.usesArchiveUpload()) {
      return null;
    }
    if (this.isEditMode() && this.isArchive() && this.archiveConfigured()) {
      return null;
    }
    if (this.archiveUploadError() !== null) {
      return this.archiveUploadError();
    }
    if (this.archivePreview() === null) {
      return translate('Choose a ZIP archive to preview its contents.');
    }

    return this.archiveConfirmed() ? null : translate('Review and confirm the archive contents.');
  });

  protected readonly issues = computed<Issue[]>(() => {
    const issues: Issue[] = [];
    const title = this.titleError();
    const deadline = this.deadlineError();
    const repo = this.repoError();
    const archive = this.archiveError();
    const publish = this.publishError();
    if (title !== null) {
      issues.push({ message: title, field: 'title' });
    }
    if (deadline !== null) {
      issues.push({ message: deadline, field: this.deadlineDate() === '' ? 'date' : 'time' });
    }
    if (publish !== null) {
      issues.push({ message: publish, field: 'publish' });
    }
    if (repo !== null) {
      issues.push({ message: repo, field: 'url' });
    }
    if (archive !== null) {
      issues.push({ message: archive, field: 'archive' });
    }

    return issues;
  });

  protected readonly hasIssues = computed(() => this.issues().length > 0);

  /** The line under the summary: what the form still needs. */
  protected readonly issueLabel = computed(() => {
    const count = this.issues().length;

    return count === 0
      ? translate('Ready to save')
      : translate(count === 1 ? '{{count}} issue to fix' : '{{count}} issues to fix', { count });
  });

  /** How much of the form is answered, for the bar of the summary. */
  protected readonly progress = computed(() => {
    const done = [
      this.titleError() === null,
      (!this.hasDeadline() || this.deadlineError() === null) && this.publishError() === null,
      (!this.needsRepoUrl() || this.repoError() === null) && this.archiveError() === null,
      true
    ].filter(Boolean).length;

    return Math.round((done / 4) * 100);
  });

  protected readonly deadlineSummary = computed(() => {
    if (!this.hasDeadline()) {
      return translate('None');
    }

    if (this.deadlineError() !== null) {
      return translate('Invalid');
    }

    return `${this.messageDate(new Date(`${this.deadlineDate()}T00:00:00`))}, ${this.deadlineTime()}`;
  });

  protected readonly visibilitySummary = computed(() => {
    if (this.alreadyPublished() || this.visibility() === 'now') {
      return translate('Visible to students');
    }
    if (this.visibility() === 'manual') {
      return translate('Hidden until you publish');
    }

    return this.parseLocal(this.publishDate(), this.publishTime()) === null
      ? translate('Hidden, date missing')
      : translate('Appears {{date}}, {{time}}', {
        date: this.messageDate(new Date(`${this.publishDate()}T00:00:00`)),
        time: this.publishTime()
      });
  });

  protected readonly starterSummary = computed(() => {
    if (this.isArchive()) {
      return 'Download-only ZIP';
    }
    if (this.usesArchiveUpload()) {
      return this.isForkRepo()
        ? 'Fork the starter, built from your ZIP'
        : 'Copy the starter, built from your ZIP';
    }
    if (this.isForkRepo()) {
      return 'Fork the starter';
    }

    return this.isCopyRepo() ? 'Copy the starter' : 'Description only';
  });

  /** Picking a fork drops a hard deadline, because that pairing is not allowed. */
  // Layout B: one bar takes a dropped ZIP, a browse click, and (fork only) a pasted link.
  protected readonly dragging = signal(false);
  protected readonly starterMessage = signal<string | null>(null);
  protected readonly resolvingLink = signal(false);
  protected readonly archiveBytes = signal<number | null>(null);
  protected readonly repoPreview = signal<RepositoryPreview | null>(null);

  private dragDepth = 0;

  protected readonly starterFilled = computed(() =>
    this.archivePreview() !== null || (!this.isArchive() && this.repoPreview() !== null));

  protected readonly starterPlaceholder = computed(() =>
    this.isArchive() ? 'Drop a ZIP here' : 'Drop a ZIP or paste a repository link');

  protected readonly starterIcon = computed(() => this.archivePreview() !== null ? 'folder_zip' : 'repository');

  protected readonly starterName = computed(() =>
    this.archivePreview()?.fileName ?? this.repoPreview()?.fullName ?? '');

  /** The uploaded file's own summary: what it weighs and how many entries are inside it. */
  protected readonly archiveSummary = computed(() => {
    const preview = this.archivePreview();
    if (preview === null) {
      return '';
    }

    const bytes = this.archiveBytes();
    const entries = AssignmentEdit.plural(preview.entries.length, 'entry');
    const size = bytes === null ? null : AssignmentEdit.sizeLabel(bytes);

    return [size, entries].filter(part => part !== null).join(' · ');
  });

  protected readonly starterMeta = computed(() => {
    if (this.archivePreview() !== null) {
      const bytes = this.archiveBytes();
      const files = AssignmentEdit.plural(this.fileCount(), 'file');
      const folders = AssignmentEdit.plural(this.folderCount(), 'folder');
      const size = bytes === null ? null : AssignmentEdit.sizeLabel(bytes);

      return [files, folders, size].filter(part => part !== null).join(' · ');
    }

    const repo = this.repoPreview();
    if (repo === null) {
      return '';
    }

    return `${repo.defaultBranch} · ${repo.private ? 'private' : 'public'} · ${AssignmentEdit.plural(repo.files, 'file')}`;
  });

  protected readonly zipTree = computed<ArchiveNode[]>(() =>
    AssignmentEdit.buildTree(this.archivePreview()?.entries ?? []));

  protected readonly fileCount = computed(() =>
    (this.archivePreview()?.entries ?? []).filter(entry => !entry.endsWith('/')).length);

  protected readonly folderCount = computed(() =>
    (this.archivePreview()?.entries ?? []).filter(entry => entry.endsWith('/')).length);

  /** True when the box has to scroll, so the footer can say so instead of claiming everything is shown. */
  protected readonly treeOverflows = signal(false);

  private readonly titleRef = viewChild<ElementRef<HTMLInputElement>>('titleField');
  private readonly treeRef = viewChild<ElementRef<HTMLElement>>('treeBox');
  private readonly fileInputRef = viewChild<ElementRef<HTMLInputElement>>('fileInput');

  /** Files the reader can see right now, which is every file outside a closed folder. */
  protected readonly visibleFiles = computed(() => {
    const closed = this.collapsed();
    const walk = (nodes: readonly ArchiveNode[]): number =>
      nodes.reduce((sum, node) =>
        node.folder
          ? sum + (closed.has(node.path) ? 0 : walk(node.children))
          : sum + 1, 0);

    return walk(this.zipTree());
  });

  /** Collapsing every folder is the same act as expanding them again. */
  protected readonly everythingCollapsed = computed(() => {
    const closed = this.collapsed();
    const walk = (nodes: readonly ArchiveNode[]): boolean =>
      nodes.every(node => !node.folder || (closed.has(node.path) && walk(node.children)));

    return this.folderCount() > 0 && walk(this.zipTree());
  });

  /** Only checks the preview really makes: the archive parsed, and a manifest is at the root. */
  protected readonly archiveChecks = computed(() => {
    const checks = [translate('Archive reads correctly')];
    const entries = this.archivePreview()?.entries ?? [];
    if (entries.some(entry => entry.toLowerCase() === 'manifest.json')) {
      checks.push(translate('manifest.json found at root'));
    }

    return checks;
  });

  constructor() {
    // The box clips, so only the DOM knows whether a row is out of sight.
    afterRenderEffect(() => {
      this.zipTree();
      this.collapsed();
      const el = this.treeRef()?.nativeElement;
      this.treeOverflows.set(el !== undefined && el.scrollHeight > el.clientHeight + 1);
    });
  }

  protected isCollapsed(path: string): boolean {
    return this.collapsed().has(path);
  }

  protected toggleFolder(path: string): void {
    const next = new Set(this.collapsed());
    if (!next.delete(path)) {
      next.add(path);
    }
    this.collapsed.set(next);
  }

  protected toggleAllFolders(): void {
    if (this.everythingCollapsed()) {
      this.collapsed.set(new Set<string>());
      return;
    }
    const folders = (this.archivePreview()?.entries ?? [])
      .filter(entry => entry.endsWith('/'))
      .map(entry => entry.slice(0, -1));
    this.collapsed.set(new Set(folders));
  }

  private static plural(count: number, word: string): string {
    if (count === 1) {
      return `${count} ${word}`;
    }

    return `${count} ${word.endsWith('y') ? `${word.slice(0, -1)}ies` : `${word}s`}`;
  }

  /** Turns the flat list of paths into folders and files, adding folders the list leaves implicit. */
  private static buildTree(entries: readonly string[]): ArchiveNode[] {
    const roots: ArchiveNode[] = [];
    const folders = new Map<string, ArchiveNode>();

    const folder = (path: string): ArchiveNode => {
      const existing = folders.get(path);
      if (existing !== undefined) {
        return existing;
      }

      const cut = path.lastIndexOf('/');
      const node: ArchiveNode = {
        path,
        name: cut === -1 ? path : path.slice(cut + 1),
        folder: true,
        kind: 'folder',
        children: []
      };
      folders.set(path, node);
      if (cut === -1) {
        roots.push(node);
      } else {
        folder(path.slice(0, cut)).children.push(node);
      }

      return node;
    };

    for (const entry of entries) {
      const isFolder = entry.endsWith('/');
      const path = isFolder ? entry.slice(0, -1) : entry;
      if (isFolder) {
        folder(path);
        continue;
      }

      const cut = path.lastIndexOf('/');
      const parent = cut === -1 ? null : folder(path.slice(0, cut));
      const node: ArchiveNode = {
        path,
        name: cut === -1 ? path : path.slice(cut + 1),
        folder: false,
        kind: AssignmentEdit.entryKind(path),
        children: []
      };
      (parent?.children ?? roots).push(node);
    }

    // At the root a file comes first: the manifest is what a reader looks for. Inside a folder the
    // folders lead, like every file tree.
    const sort = (nodes: ArchiveNode[], filesFirst: boolean): void => {
      nodes.sort((a, b) =>
        a.folder === b.folder ? a.name.localeCompare(b.name) : a.folder === filesFirst ? 1 : -1);
      nodes.forEach(node => sort(node.children, false));
    };
    sort(roots, true);

    return roots;
  }

  /** The colour family of a file, named after what the reader recognises rather than its extension. */
  private static entryKind(path: string): string {
    const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();

    if (['json', 'json5'].includes(extension)) {
      return 'json';
    }
    if (['html', 'htm'].includes(extension)) {
      return 'html';
    }
    if (['toml', 'cfg', 'txt'].includes(extension)) {
      return 'config';
    }
    if (['jar', 'zip', 'rar', '7z', 'tar', 'gz'].includes(extension)) {
      return 'archive';
    }
    if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'].includes(extension)) {
      return 'image';
    }
    if (['py', 'ipynb', 'js', 'ts', 'cs', 'java', 'c', 'cpp', 'h', 'sh'].includes(extension)) {
      return 'code';
    }

    return 'other';
  }

  /**
   * Official logos, one file per language under `public/icons/files`. The brand colour lives in the
   * file itself: a C# logo in the site accent would be a lie about which language it is.
   */
  /** File type to the logo drawn for it; anything else falls back to a plain document. */
  private static readonly LOGOS: Readonly<Record<string, string>> = {
    c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp',
    cs: 'csharp', java: 'java', py: 'python', ipynb: 'jupyter',
    js: 'javascript', ts: 'typescript',
    html: 'html', htm: 'html', css: 'css', scss: 'sass', sass: 'sass',
    sh: 'shell', bash: 'shell', json: 'json', json5: 'json',
    md: 'markdown', csv: 'csv', tsv: 'csv', zip: 'zip', jar: 'zip',
    png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', svg: 'image', webp: 'image',
    pdf: 'pdf'
  };

  /** True when the reader swapped the logo set for the app's own glyphs; the choice is remembered. */
  protected readonly useDefaultIcons = this.iconStyle.useDefault;

  protected setDefaultIcons(useDefault: boolean): void {
    this.iconStyle.set(useDefault);
  }

  /** The picture on a row: a folder that opens, or the logo of the file's type. Nothing when plain icons are on. */
  protected nodeImage(node: ArchiveNode): string | null {
    if (this.useDefaultIcons()) {
      return null;
    }

    if (node.folder) {
      const slug = FOLDER_ICONS[node.name.toLowerCase()];
      const icon = slug === undefined ? 'folder' : `folder-${slug}`;
      return `/icons/files/${icon}${this.isCollapsed(node.path) ? '' : '-open'}.svg`;
    }

    const name = node.name.toLowerCase();
    const slug = name.startsWith('dockerfile')
      ? 'docker'
      : AssignmentEdit.LOGOS[name.slice(name.lastIndexOf('.') + 1)] ?? 'document';

    return `/icons/files/${slug}.svg`;
  }

  /** The glyph drawn instead of a logo when the reader asks for the plain set. */
  protected nodeGlyph(node: ArchiveNode): string {
    if (node.folder) {
      return this.isCollapsed(node.path) ? 'folder' : 'folder_open';
    }

    switch (AssignmentEdit.entryKind(node.path)) {
      case 'json':
        return 'data_object';
      case 'html':
        return 'html';
      case 'image':
        return 'image';
      case 'code':
        return 'code';
      case 'archive':
        return 'folder_zip';
      case 'config':
        return 'description';
      default:
        return 'draft';
    }
  }

  protected onDragEnter(event: DragEvent): void {
    event.preventDefault();
    this.dragDepth += 1;
    this.dragging.set(true);
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (event.dataTransfer !== null) {
      event.dataTransfer.dropEffect = 'copy';
    }
  }

  // Counting the leaves keeps the highlight steady while the pointer crosses the children.
  protected onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.dragDepth = Math.max(0, this.dragDepth - 1);
    if (this.dragDepth === 0) {
      this.dragging.set(false);
    }
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragDepth = 0;
    this.dragging.set(false);
    const files = event.dataTransfer?.files ?? null;
    if (files === null || files.length === 0) {
      return;
    }
    if (files.length > 1) {
      this.starterMessage.set(translate('Drop one ZIP at a time'));

      return;
    }
    void this.acceptArchive(files[0]);
  }

  protected onFilePicked(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file === undefined) {
      return;
    }
    void this.acceptArchive(file);
  }

  protected onLinkInput(value: string): void {
    this.starterRepoUrl.set(value);
    this.repoPreview.set(null);
    this.starterMessage.set(null);
  }

  protected async resolveLink(): Promise<void> {
    const url = this.starterRepoUrl().trim();
    if (url === '' || this.resolvingLink()) {
      return;
    }

    this.resolvingLink.set(true);
    this.starterMessage.set(null);
    const result = await this.service.previewRepository(url);
    this.resolvingLink.set(false);
    if (typeof result === 'string') {
      this.starterMessage.set(result);

      return;
    }

    this.archivePreview.set(null);
    this.archiveConfirmed.set(false);
    this.repoPreview.set(result);
  }

  /**
   * The whole bar is the target. Only the editable link field and the buttons inside it keep their own
   * meaning; the readonly field of a download-only ZIP has nothing to type, so clicking it browses too.
   */
  protected onDropbarClick(event: MouseEvent): void {
    const control = (event.target as HTMLElement | null)?.closest('input, button, a');
    if (control && !(control instanceof HTMLInputElement && control.readOnly)) {
      return;
    }

    this.fileInputRef()?.nativeElement.click();
  }

  protected removeStarter(): void {
    this.archivePreview.set(null);
    this.archiveConfirmed.set(false);
    this.archiveBytes.set(null);
    this.archiveUploadError.set(null);
    this.repoPreview.set(null);
    this.starterRepoUrl.set('');
    this.starterMessage.set(null);
  }

  /** Step two is never blocked; the reason lives next to the starter bar instead. */
  protected next(): void {
    if (this.step() === 1 && !this.isEditMode()
        && (this.isArchive() || this.isForkRepo() || this.isCopyRepo()) && !this.starterFilled()) {
      this.starterMessage.set(translate(this.isArchive()
        ? 'Choose a ZIP to continue'
        : 'Choose a ZIP or paste a link to continue'));

      return;
    }

    this.starterMessage.set(null);
    this.goTo(this.step() + 1);
  }

  private async acceptArchive(file: File): Promise<void> {
    this.starterMessage.set(null);
    if (!file.name.toLowerCase().endsWith('.zip')) {
      this.starterMessage.set(translate('That file is not a ZIP. Choose a .zip file'));

      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      this.starterMessage.set(translate('That ZIP is larger than 50 MB. Choose a smaller one'));

      return;
    }

    this.archivePreview.set(null);
    this.archiveConfirmed.set(false);
    this.archiveUploadError.set(null);
    this.repoPreview.set(null);
    this.archiveUploading.set(true);
    const result = await this.service.previewStarterArchive(file);
    this.archiveUploading.set(false);
    if (typeof result === 'string') {
      this.archiveUploadError.set(result);
      this.starterMessage.set(translate('Could not read that ZIP. Check that it opens on your computer and is under 50 MB'));

      return;
    }

    this.archiveBytes.set(file.size);
    this.archivePreview.set(result);
  }

  private static sizeLabel(bytes: number): string {
    if (bytes < 1024) {
      return `${bytes} B`;
    }
    const units = ['kB', 'MB'];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }

    return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
  }

  protected setStarterSource(kind: StarterSourceKind): void {
    const previous = this.starterSource();
    this.starterSource.set(kind);

    if (previous !== kind) {
      // A mode only keeps what it can actually use. A pasted link means nothing to a download-only
      // ZIP, and a ZIP that was meant for download is not a sensible repository starter.
      if (kind === StarterSourceKind.Archive) {
        this.starterRepoUrl.set('');
        this.repoPreview.set(null);
      }

      if (kind === StarterSourceKind.DescriptionOnly
          || ((kind === StarterSourceKind.CopyRepo || kind === StarterSourceKind.ForkOwnRepo)
              && previous === StarterSourceKind.Archive)) {
        this.archivePreview.set(null);
        this.archiveConfirmed.set(false);
        this.archiveBytes.set(null);
        this.archiveUploadError.set(null);
      }
    }

    this.starterMessage.set(null);

    if (kind === StarterSourceKind.ForkOwnRepo && this.deadlineKind() === DeadlineKind.Hard) {
      this.setDeadlineKind(DeadlineKind.Soft);
    }
  }

  protected async handleArchiveFileChanged(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    this.archivePreview.set(null);
    this.archiveConfirmed.set(false);
    this.archiveUploadError.set(null);
    if (file === undefined) {
      return;
    }

    this.archiveUploading.set(true);
    const result = await this.service.previewStarterArchive(file);
    this.archiveUploading.set(false);
    if (typeof result === 'string') {
      this.archiveUploadError.set(result);

      return;
    }

    this.archivePreview.set(result);
  }

  // ---- the page ----

  protected get backRoute(): (string | number)[] {
    const id = this.id();

    return id === undefined
      ? ['/my-assignments/course', Number(this.courseId())]
      : ['/assignments', Number(id), 'students'];
  }

  public async ngOnInit(): Promise<void> {
    if (!this.isEditMode()) {
      this.loading.set(true);
      const courseId = Number(this.courseId());
      const assignmentRequest = Number.isSafeInteger(courseId) && courseId > 0
        ? this.service.listForCourse(courseId)
        : Promise.resolve(null);
      const [courses, me, assignments] = await Promise.all([
        this.courses.getCourses(),
        this.meService.load(),
        assignmentRequest
      ]);
      this.otherCourses.set(
        (courses ?? []).filter(course => course.id !== Number(this.courseId())));
      this.preferredDeadlineTime.set(me?.defaultDeadlineTime ?? null);
      this.deadlinePreferenceLoaded.set(me !== null);
      this.deadlineTime.set(me?.defaultDeadlineTime ?? '');
      const lastAssignment = assignments?.reduce<Assignment | null>(
        (latest, assignment) => latest === null || assignment.id > latest.id ? assignment : latest, null) ?? null;
      this.title.set(lastAssignment?.title ?? '');
      this.thisCourse.set((courses ?? []).find(course => course.id === Number(this.courseId())) ?? null);
      this.loading.set(false);
      afterNextRender(() => {
        const title = this.titleRef()?.nativeElement;
        title?.focus();
        title?.select();
      }, { injector: this.injector });

      return;
    }

    this.loading.set(true);
    const result = await this.service.getForEdit(Number(this.id()));
    this.loading.set(false);
    if (result === 'forbidden') {
      this.snackbar.show('You are not allowed to edit this assignment');
      await this.router.navigate(['courses']);

      return;
    }
    if (result === null) {
      this.snackbar.show('Assignment not found');
      await this.router.navigate(['courses']);

      return;
    }
    this.apply(result);
  }

  protected goTo(step: number): void {
    this.step.set(step);
  }

  protected isDone(step: number): boolean {
    if (step === 0) {
      return this.titleError() === null;
    }
    if (step === 1) {
      return this.repoError() === null && this.archiveError() === null;
    }
    if (step === 2) {
      return this.deadlineError() === null && this.publishError() === null;
    }
    if (step === COURSES_STEP) {
      return this.courseErrors().size === 0;
    }

    // Lifecycle: every choice in it is valid, so it is done once the teacher has moved past it
    return true;
  }

  protected setDeadlineKind(kind: DeadlineKind): void {
    this.deadlineKind.set(kind);
    if (kind === DeadlineKind.None) {
      this.deadlineDate.set('');
      this.deadlineTime.set('');
      this.snapshotMode.set(DownloadSnapshotMode.Head);
    } else if (!this.isEditMode() && this.deadlineTime() === '') {
      this.deadlineTime.set(this.preferredDeadlineTime() ?? '');
    }
  }

  protected setVisibility(visibility: Visibility): void {
    this.visibility.set(visibility);
  }

  /** The three chips of the deadline step. */
  protected quickPick(days: number, tomorrow: boolean): void {
    const at = new Date();
    if (tomorrow) {
      at.setDate(at.getDate() + 1);
    } else {
      at.setDate(at.getDate() + days);
    }
    const time = this.isEditMode() ? null : this.preferredDeadlineTime();
    const [hours, minutes] = (time ?? '23:59').split(':').map(Number);
    at.setHours(hours, minutes, 0, 0);
    this.deadlineDate.set(this.formatDate(at));
    this.deadlineTime.set(time ?? '23:59');
  }

  protected setSnapshotMode(mode: DownloadSnapshotMode): void {
    if (mode === DownloadSnapshotMode.Deadline && !this.hasDeadline()) {
      return;
    }

    this.snapshotMode.set(mode);
  }

  protected isSnapshotDisabled(mode: DownloadSnapshotMode): boolean {
    return mode === DownloadSnapshotMode.Deadline && !this.hasDeadline();
  }

  // Without a deadline the stored value must not stay on Deadline, otherwise the toggle would show a disabled option as chosen.
  protected readonly effectiveSnapshot = computed<DownloadSnapshotMode>(() =>
    this.hasDeadline() ? this.snapshotMode() : DownloadSnapshotMode.Head);

  /** Opens the step of the field an issue is about and puts the cursor in it. */
  protected goToIssue(issue: Issue): void {
    this.step.set(issue.field === 'title' ? 0 : issue.field === 'url' || issue.field === 'archive' ? 1 : 2);
    setTimeout(() => {
      // Before a ZIP is chosen there is no confirm box yet: the drop field is where it goes.
      const element = document.getElementById(`field-${issue.field}`) ?? document.getElementById('field-url');
      element?.scrollIntoView({ block: 'center' });
      element?.focus();
    });
  }

  /** The save button is always enabled; it points at the first thing that is wrong. */
  protected async handleSaveClicked(): Promise<void> {
    const issues = this.issues();
    if (issues.length > 0) {
      this.goToIssue(issues[0]);

      return;
    }

    // The bar stays on through the copies into other courses and the navigation, so it never blinks off midway.
    this.saving.set(true);
    try {
      await this.save();
    } finally {
      this.saving.set(false);
    }
  }

  private async save(): Promise<void> {
    // the dates of other courses are checked on their own step, before anything is created
    const wrongCourse = this.courseErrors().keys().next();
    if (!wrongCourse.done) {
      this.goTo(COURSES_STEP);
      setTimeout(() => document.getElementById(`course-dates-${wrongCourse.value}`)?.scrollIntoView({ block: 'center' }));

      return;
    }

    const body = this.buildWrite();
    const result = this.isEditMode()
      ? await this.service.update(Number(this.id()), body)
      : await this.service.create({
        ...body,
        courseId: Number(this.courseId()),
        starterArchiveUploadId: this.usesArchiveUpload() ? this.archivePreview()?.uploadId ?? null : null
      });

    if (result === 'forbidden') {
      this.snackbar.show('You are not allowed to save this assignment');

      return;
    }
    if (result === null || result === 'not-found' || result === 'conflict') {
      this.snackbar.show('Could not save the assignment');

      return;
    }
    const others = this.alsoIn();
    const dates = others.flatMap(id => {
      const own = this.courseDates().get(id);

      return own === undefined ? [] : [this.shareDatesOf(id, own)];
    });
    const shared = others.length === 0 ? 'ok' : await this.service.share(result.id, others, dates);
    this.snackbar.show(shared === 'ok'
      ? 'Assignment saved'
      : 'Saved here, but not in the other courses. Share it again from this page.');
    await this.router.navigate(['assignments', result.id, 'students']);
  }

  private buildWrite(): AssignmentWrite {
    return {
      title: this.title().trim(),
      description: this.emptyToNull(this.description()),
      hintsInstructions: this.emptyToNull(this.hints()),
      deadline: this.buildDeadline(),
      deadlineKind: this.deadlineKind(),
      hardDeadlineRevokesRead: this.hardRevokesRead(),
      starterSourceKind: this.starterSource(),
      starterRepoUrl: this.needsRepoUrl() && !this.usesArchiveUpload()
        ? this.emptyToNull(this.starterRepoUrl())
        : null,
      readmeMarkdown: this.isCopyRepo() ? this.emptyToNull(this.readme()) : null,
      autoDeleteEnabled: this.autoDeleteEnabled(),
      autoDeleteOn: this.emptyToNull(this.autoDeleteOn()),
      downloadSnapshotMode: this.effectiveSnapshot(),
      isPublished: this.alreadyPublished() || this.visibility() === 'now',
      publishAt: this.buildPublishAt()
    };
  }

  private buildDeadline(): string | null {
    if (!this.hasDeadline() || this.deadlineError() !== null) {
      return null;
    }

    const [year, month, day] = this.deadlineDate().split('-').map(Number);
    const [hours, minutes] = this.deadlineTime().split(':').map(Number);

    return new Date(year, month - 1, day, hours, minutes).toISOString();
  }

  private buildPublishAt(): string | null {
    if (this.alreadyPublished() || this.visibility() !== 'date') {
      return null;
    }

    return this.parseLocal(this.publishDate(), this.publishTime())?.toISOString() ?? null;
  }

  /** A local date and time from the two inputs, or null while either is empty or impossible. */
  private parseLocal(date: string, time: string): Date | null {
    if (date === '' || time === '') {
      return null;
    }

    const [year, month, day] = date.split('-').map(Number);
    const [hours, minutes] = time.split(':').map(Number);
    const at = new Date(year, month - 1, day, hours, minutes);

    return Number.isNaN(at.getTime()) ? null : at;
  }

  private apply(a: Assignment): void {
    this.title.set(a.title);
    this.description.set(a.description ?? '');
    this.hints.set(a.hintsInstructions ?? '');
    const parsed = a.deadline === null ? null : new Date(a.deadline.toString());
    if (parsed !== null && !Number.isNaN(parsed.getTime())) {
      this.deadlineDate.set(this.formatDate(parsed));
      this.deadlineTime.set(this.formatTime(parsed));
    }
    this.deadlineKind.set(a.deadlineKind);
    this.hardRevokesRead.set(a.hardDeadlineRevokesRead);
    this.starterSource.set(a.starterSourceKind);
    this.starterRepoUrl.set(a.starterRepoUrl ?? '');
    this.archiveConfigured.set(a.hasStarterArchive);
    this.archiveHasTemplate.set(a.starterTemplateRepoUrl !== null);
    this.readme.set(a.readmeMarkdown ?? '');
    this.autoDeleteEnabled.set(a.autoDeleteEnabled);
    this.autoDeleteOn.set(a.autoDeleteOn?.toString() ?? '');
    this.snapshotMode.set(a.downloadSnapshotMode);
    // a scheduled time that has passed already counts as published: students can see it
    const hidden = isHiddenNow(a, Instant.now());
    this.alreadyPublished.set(!hidden);
    if (hidden) {
      const publishAt = a.publishAt === null ? null : new Date(a.publishAt.toString());
      if (publishAt !== null && !Number.isNaN(publishAt.getTime())) {
        this.visibility.set('date');
        this.publishDate.set(this.formatDate(publishAt));
        this.publishTime.set(this.formatTime(publishAt));
      } else {
        this.visibility.set('manual');
      }
    }
  }

  private formatDate(date: Date): string {
    return `${date.getFullYear()}-${(date.getMonth() + 1).toString().padStart(2, '0')}-${date.getDate().toString().padStart(2, '0')}`;
  }

  // Messages read like the form does in Europe: 18.11.2026, not 2026-11-18.
  private messageDate(date: Date): string {
    return `${date.getDate().toString().padStart(2, '0')}.${(date.getMonth() + 1).toString().padStart(2, '0')}.${date.getFullYear()}`;
  }

  private formatTime(date: Date): string {
    return `${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
  }

  private emptyToNull(value: string): string | null {
    const trimmed = value.trim();

    return trimmed === '' ? null : trimmed;
  }
}
