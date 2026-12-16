import { Component, inject, input, InputSignal, OnInit, output, signal, WritableSignal } from '@angular/core';
import { Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { MatButton } from '@angular/material/button';
import { LoadingBar } from '../shared/loading-bar/loading-bar';
import { Course, CourseService } from '../../core/services/course-service';
import { SnackbarService } from '../../core/services/snackbar-service';
import { ConfirmDeleteService } from '../shared/confirm-delete-dialog/confirm-delete-dialog';
import { TranslatePipe } from '../../core/pipes/translate-pipe';
import { SteadyLabel } from '../shared/steady-label/steady-label';

@Component({
  selector: 'app-course-detail',
  imports: [SteadyLabel, 
    FormsModule,
    MatFormField,
    MatLabel,
    MatInput,
    MatSlideToggle,
    MatButton,
    LoadingBar,
    TranslatePipe
  ],
  templateUrl: './course-detail.html',
  styleUrl: './course-detail.scss'
})
export class CourseDetail implements OnInit {
  private readonly courseService = inject(CourseService);
  private readonly snackbar = inject(SnackbarService);
  private readonly router = inject(Router);
  private readonly confirmDelete = inject(ConfirmDeleteService);

  public readonly id: InputSignal<string> = input.required<string>();

  /** Lets the course page update its heading as soon as the title is saved. */
  public readonly courseUpdated = output<Course>();

  protected readonly course: WritableSignal<Course | null> = signal(null);
  protected readonly loading: WritableSignal<boolean> = signal(false);
  protected readonly saving: WritableSignal<boolean> = signal(false);

  protected readonly title: WritableSignal<string> = signal('');
  protected readonly isReadOnly: WritableSignal<boolean> = signal(false);
  protected readonly studentsRetainAccess: WritableSignal<boolean> = signal(true);

  public async ngOnInit(): Promise<void> {
    this.loading.set(true);
    const course = await this.courseService.getCourseById(Number(this.id()));
    this.loading.set(false);
    if (course === null) {
      this.snackbar.show('Course not found');
      await this.router.navigate(['courses']);

      return;
    }
    this.applyCourse(course);
  }

  protected async handleSaveClicked(): Promise<void> {
    const current = this.course();
    if (current === null) {
      return;
    }

    this.saving.set(true);
    const result = await this.courseService.updateCourse(current.id, this.title().trim(), this.isReadOnly(),
                                                         this.studentsRetainAccess());
    this.saving.set(false);

    if (result === 'conflict') {
      this.snackbar.show('Another course with this title exists for the roster');

      return;
    }
    if (result === 'not-found' || result === null) {
      this.snackbar.show('Could not update the course');

      return;
    }
    this.applyCourse(result);
    this.courseUpdated.emit(result);
    this.snackbar.show('Course saved');
  }

  protected async handleDeleteClicked(): Promise<void> {
    const current = this.course();
    if (current === null) {
      return;
    }

    // This button deleted the course on the first click; it now asks, like every other delete.
    const deleted = await this.confirmDelete.confirm({
      name: current.title,
      course: { id: current.id, iconSeed: current.iconSeed ?? null },
      message: 'The course and its assignments are deleted. This cannot be undone.',
      busyMessage: 'Deleting the course and its repositories',
      action: async () => (await this.courseService.deleteCourse(current.id)) ? null : 'Could not delete the course.'
    });
    if (!deleted) {
      return;
    }
    this.snackbar.show('Course deleted');
    await this.router.navigate(['courses']);
  }

  private applyCourse(course: Course): void {
    this.course.set(course);
    this.title.set(course.title);
    this.isReadOnly.set(course.isReadOnly);
    this.studentsRetainAccess.set(course.studentsRetainAccess);
  }
}
