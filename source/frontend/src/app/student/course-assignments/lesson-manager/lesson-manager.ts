import { DatePipe } from '../../../../core/pipes/date-pipe';
import { Component, computed, inject, input, OnInit, signal, WritableSignal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DateTimeFormatter, Instant, LocalDateTime, ZoneId } from '@js-joda/core';
import { MatButton } from '@angular/material/button';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { LoadingBar } from '../../../shared/loading-bar/loading-bar';
import { CourseLesson, LessonManagerService, LessonParticipant } from '../../../../core/services/lesson-manager-service';
import { SnackbarService } from '../../../../core/services/snackbar-service';
import { TranslatePipe } from '../../../../core/pipes/translate-pipe';
import { SteadyLabel } from '../../../shared/steady-label/steady-label';

// The date field is typed and read as "dd/mm/yyyy HH:mm", the order the school uses. The seconds are
// optional because the picker behind the field can hand over either form.
const whenFormatter = DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm[:ss]");
const localTimeZone = ZoneId.systemDefault();

/** Turns the picker's "2026-12-10T09:30" into the text the field shows. */
function toWhenText(pickerValue: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(pickerValue);
  return parts === null ? '' : `${parts[3]}/${parts[2]}/${parts[1]} ${parts[4]}:${parts[5]}`;
}

/** How the student cards are laid out: two columns, three columns, or one row each. */
type StudentView = 'big' | 'mid' | 'list';

const STUDENT_VIEW_KEY = 'lesson-manager-view';

/** The chosen layout survives leaving the page, like the course grid's own switch. */
function readStudentView(): StudentView {
  try {
    const stored = localStorage.getItem(STUDENT_VIEW_KEY);
    return stored === 'big' || stored === 'mid' || stored === 'list' ? stored : 'big';
  } catch {
    return 'big';
  }
}

@Component({
  selector: 'app-lesson-manager',
  imports: [SteadyLabel, DatePipe, FormsModule, MatButton, MatFormField, MatIcon, MatInput, MatLabel, LoadingBar, TranslatePipe],
  templateUrl: './lesson-manager.html',
  styleUrl: './lesson-manager.scss'
})
export class LessonManager implements OnInit {
  private readonly lessonService = inject(LessonManagerService);
  private readonly snackbar = inject(SnackbarService);

  public readonly courseId = input.required<number>();

  protected readonly lessons: WritableSignal<CourseLesson[]> = signal([]);
  protected readonly participants: WritableSignal<LessonParticipant[]> = signal([]);
  protected readonly selectedLessonId: WritableSignal<number | null> = signal(null);
  protected readonly loading: WritableSignal<boolean> = signal(false);
  protected readonly savingLesson: WritableSignal<boolean> = signal(false);
  protected readonly savingStudentId: WritableSignal<number | null> = signal(null);
  protected readonly editing: WritableSignal<boolean> = signal(false);
  protected readonly creating: WritableSignal<boolean> = signal(false);
  protected readonly studentSearch: WritableSignal<string> = signal('');
  protected readonly view: WritableSignal<StudentView> = signal(readStudentView());
  private readonly openRemarks: WritableSignal<ReadonlySet<number>> = signal(new Set<number>());

  /** The lesson whose title and date the header shows. */
  protected readonly selectedLesson = computed(() => {
    const id = this.selectedLessonId();

    return this.lessons().find(lesson => lesson.id === id) ?? null;
  });

  /** Only the students the search kept, in the order the server sent them. */
  protected readonly visibleParticipants = computed(() => {
    const term = this.studentSearch().trim().toLowerCase();
    if (term === '') {
      return this.participants();
    }

    return this.participants().filter(participant =>
      `${participant.firstName} ${participant.lastName} ${participant.class ?? ''}`
        .toLowerCase()
        .includes(term));
  });

  protected readonly newTitle: WritableSignal<string> = signal('');
  protected readonly newHeldAt: WritableSignal<string> = signal('');
  protected readonly newNotes: WritableSignal<string> = signal('');
  protected readonly title: WritableSignal<string> = signal('');
  protected readonly heldAt: WritableSignal<string> = signal('');
  protected readonly notes: WritableSignal<string> = signal('');

  public async ngOnInit(): Promise<void> {
    await this.loadLessons();
  }

  protected async createLesson(): Promise<void> {
    const title = this.newTitle().trim();
    const heldAt = this.toInstant(this.newHeldAt());
    if (title === '') {
      this.snackbar.show('Enter a lesson title');

      return;
    }
    if (heldAt === null) {
      this.snackbar.show('Pick the date and time of the lesson');

      return;
    }

    this.savingLesson.set(true);
    const result = await this.lessonService.createLesson(
      this.courseId(), title, heldAt, this.newNotes().trim() || null);
    this.savingLesson.set(false);

    if (result.kind !== 'saved') {
      this.showWriteError(result.kind, 'Could not create the lesson');

      return;
    }

    const lesson = result.value;
    this.lessons.update(lessons => [lesson, ...lessons]);
    this.newTitle.set('');
    this.newHeldAt.set('');
    this.newNotes.set('');
    await this.selectLesson(lesson);
    this.snackbar.show('Lesson added');
  }

  protected async selectLesson(lesson: CourseLesson): Promise<void> {
    this.editing.set(false);
    this.studentSearch.set('');
    this.selectedLessonId.set(lesson.id);
    this.title.set(lesson.title);
    this.heldAt.set(this.toLocalInput(lesson.heldAt));
    this.notes.set(lesson.notes ?? '');

    const participants = await this.lessonService.getLessonParticipants(this.courseId(), lesson.id);
    if (participants === null) {
      this.snackbar.show('Could not load lesson participants');

      return;
    }
    this.participants.set(participants);
  }

  protected async saveLesson(): Promise<void> {
    const lessonId = this.selectedLessonId();
    const title = this.title().trim();
    const heldAt = this.toInstant(this.heldAt());
    if (lessonId === null) {
      return;
    }
    if (title === '') {
      this.snackbar.show('Enter a lesson title');

      return;
    }
    if (heldAt === null) {
      this.snackbar.show('Pick the date and time of the lesson');

      return;
    }

    this.savingLesson.set(true);
    const result = await this.lessonService.updateLesson(
      this.courseId(), lessonId, title, heldAt, this.notes().trim() || null);
    this.savingLesson.set(false);

    if (result.kind !== 'saved') {
      this.showWriteError(result.kind, 'Could not save the lesson');

      return;
    }

    this.lessons.update(lessons => lessons.map(lesson =>
      lesson.id === result.value.id ? result.value : lesson));
    this.snackbar.show('Lesson saved');
  }

  protected toggleEdit(): void {
    this.editing.update(open => !open);
  }

  protected show(view: StudentView): void {
    this.view.set(view);
    try {
      localStorage.setItem(STUDENT_VIEW_KEY, view);
    } catch {
      // A browser with storage switched off still gets the layout for this visit.
    }
  }

  protected toggleCreate(): void {
    this.creating.update(open => !open);
  }

  /** Two letters, so the rows keep a face without loading a picture for everyone. */
  protected initials(participant: LessonParticipant): string {
    const letters = `${participant.firstName[0] ?? ''}${participant.lastName[0] ?? ''}`;

    return letters === '' ? '?' : letters.toUpperCase();
  }

  protected isRemarkOpen(participant: LessonParticipant): boolean {
    return this.openRemarks().has(participant.studentId);
  }

  protected toggleRemark(studentId: number): void {
    this.openRemarks.update(open => {
      const next = new Set(open);
      if (!next.delete(studentId)) {
        next.add(studentId);
      }

      return next;
    });
  }

  /** A step on a counter is a whole action: it is written straight away, so nothing waits for a save button. */
  protected bump(participant: LessonParticipant, kind: 'up' | 'down', delta: number): void {
    const field = kind === 'up' ? 'thumbsUpCount' : 'thumbsDownCount';
    const current = kind === 'up' ? participant.thumbsUpCount : participant.thumbsDownCount;
    this.updateParticipant(participant.studentId, field, Math.max(0, current + delta));

    const updated = this.participants().find(item => item.studentId === participant.studentId);
    if (updated !== undefined) {
      void this.saveParticipant(updated, true);
    }
  }

  protected updateParticipant(
    studentId: number,
    field: 'thumbsUpCount' | 'thumbsDownCount' | 'remark',
    value: number | string
  ): void {
    this.participants.update(participants => participants.map(participant => {
      if (participant.studentId !== studentId) {
        return participant;
      }

      if (field === 'remark') {
        return { ...participant, remark: String(value) };
      }

      return {
        ...participant,
        [field]: Number.isFinite(Number(value)) ? Math.max(0, Math.trunc(Number(value))) : 0
      };
    }));
  }

  protected async saveParticipant(participant: LessonParticipant, quiet = false): Promise<void> {
    const lessonId = this.selectedLessonId();
    if (lessonId === null) {
      return;
    }

    this.savingStudentId.set(participant.studentId);
    const result = await this.lessonService.saveParticipation(this.courseId(), lessonId, participant);
    this.savingStudentId.set(null);

    if (result.kind !== 'saved') {
      this.showWriteError(result.kind, 'Could not save student participation');

      return;
    }

    this.participants.update(participants => participants.map(item =>
      item.studentId === result.value.studentId ? result.value : item));
    if (!quiet) {
      this.snackbar.show(`Saved ${result.value.firstName} ${result.value.lastName}`);
    }
  }

  protected studentName(participant: LessonParticipant): string {
    return `${participant.firstName} ${participant.lastName}`;
  }

  protected displayDate(lesson: CourseLesson): Date {
    return new Date(lesson.heldAt.toEpochMilli());
  }

  private async loadLessons(): Promise<void> {
    this.loading.set(true);
    const lessons = await this.lessonService.getLessons(this.courseId());
    this.loading.set(false);

    if (lessons === null) {
      this.snackbar.show('Could not load lessons');

      return;
    }
    this.lessons.set(lessons);
    const first = lessons[0];
    if (first !== undefined) {
      await this.selectLesson(first);
    }
  }

  private toInstant(value: string): string | null {
    // Dots and dashes are what people reach for when typing a date; they mean the same as a slash.
    const text = value.trim().replace(/[.-]/g, '/').replace(/\s+/g, ' ');
    if (text === '') {
      return null;
    }
    try {
      return LocalDateTime.parse(text, whenFormatter)
        .atZone(localTimeZone)
        .toInstant()
        .toString();
    } catch {
      return null;
    }
  }

  private toLocalInput(instant: Instant): string {
    return instant.atZone(localTimeZone).toLocalDateTime().format(whenFormatter);
  }

  /** The date and the time are two boxes in one field, so each reads on its own. */
  protected whenPart(value: string, part: 0 | 1): string {
    const [date = '', time = ''] = value.split(/\s+/);
    return part === 0 ? date : time;
  }

  protected setWhenPart(target: WritableSignal<string>, part: 0 | 1, value: string): void {
    const [date = '', time = ''] = target().split(/\s+/);
    target.set(part === 0 ? `${value.trim()} ${time}` : `${date} ${value.trim()}`);
  }

  /** The calendar beside the field opens the browser's own date picker, then writes its answer as text. */
  protected openWhenPicker(picker: HTMLInputElement): void {
    try {
      picker.showPicker();
    } catch {
      // A browser without showPicker (or one that refuses it) still lets the field be typed into.
      picker.focus();
    }
  }

  protected pickWhen(target: WritableSignal<string>, picker: HTMLInputElement): void {
    const text = toWhenText(picker.value);
    if (text !== '') {
      target.set(text);
    }
  }

  private showWriteError(kind: 'forbidden' | 'not-found' | 'error', fallback: string): void {
    this.snackbar.show(kind === 'forbidden'
      ? 'You are not allowed to manage lessons for this course'
      : kind === 'not-found'
        ? 'The course, lesson, or student could not be found'
        : fallback);
  }
}
