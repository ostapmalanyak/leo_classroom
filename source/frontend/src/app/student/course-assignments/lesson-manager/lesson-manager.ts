import { DatePipe } from '@angular/common';
import { Component, inject, input, OnInit, signal, WritableSignal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DateTimeFormatter, Instant, LocalDateTime, ZoneId } from '@js-joda/core';
import { MatButton } from '@angular/material/button';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatProgressBar } from '@angular/material/progress-bar';
import { CourseLesson, LessonManagerService, LessonParticipant } from '../../../../core/services/lesson-manager-service';
import { SnackbarService } from '../../../../core/services/snackbar-service';

const localInputFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm");
const localTimeZone = ZoneId.systemDefault();

@Component({
  selector: 'app-lesson-manager',
  imports: [DatePipe, FormsModule, MatButton, MatFormField, MatInput, MatLabel, MatProgressBar],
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
    if (title === '' || heldAt === null) {
      this.snackbar.show('Enter a lesson title and date');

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
    if (lessonId === null || title === '' || heldAt === null) {
      this.snackbar.show('Enter a lesson title and date');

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

  protected async saveParticipant(participant: LessonParticipant): Promise<void> {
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
    this.snackbar.show(`Saved ${result.value.firstName} ${result.value.lastName}`);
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
    if (value === '') {
      return null;
    }
    try {
      return LocalDateTime.parse(value, localInputFormatter)
        .atZone(localTimeZone)
        .toInstant()
        .toString();
    } catch {
      return null;
    }
  }

  private toLocalInput(instant: Instant): string {
    return instant.atZone(localTimeZone).toLocalDateTime().format(localInputFormatter);
  }

  private showWriteError(kind: 'forbidden' | 'not-found' | 'error', fallback: string): void {
    this.snackbar.show(kind === 'forbidden'
      ? 'You are not allowed to manage lessons for this course'
      : kind === 'not-found'
        ? 'The course, lesson, or student could not be found'
        : fallback);
  }
}
