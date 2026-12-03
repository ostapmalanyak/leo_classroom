import { Component, computed, inject, OnInit, signal, WritableSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LoadingBar } from '../shared/loading-bar/loading-bar';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { Instant } from '@js-joda/core';
import { HttpErrorResponse } from '@angular/common/http';
import { catchError, of } from 'rxjs';
import { ZodError } from 'zod';
import { MatDialog } from '@angular/material/dialog';
import { Assignment, AssignmentService } from '../../core/services/assignment-service';
import { SessionService } from '../../core/auth/session-service';
import { isHiddenNow } from '../../core/util/assignment-state';
import { SearchPaletteService } from '../../core/services/search-palette-service';
import { CourseOverview, CourseService } from '../../core/services/course-service';
import { CourseManagementService } from '../../core/services/course-management-service';
import { SnackbarService } from '../../core/services/snackbar-service';
import { NowService } from '../../core/services/now-service';
import { CreateCourseDialog } from './create-course-dialog/create-course-dialog';
import { ConfirmDeleteService } from '../shared/confirm-delete-dialog/confirm-delete-dialog';


interface CourseTile {
  id: number;
  title: string;
  avatarUrl: string;
  /** The seed of the icon the backend draws for this course. */
  iconSeed: string | null;
  /** The deadlines of the visible assignments; which are still open is worked out when shown. */
  deadlines: (Instant | null)[];
}

@Component({
  selector: 'app-my-courses',
  imports: [RouterLink, LoadingBar, MatButtonModule, MatIconModule, MatMenuModule],
  templateUrl: './my-courses.html',
  styleUrl: './my-courses.scss'
})
export class MyCourses implements OnInit {
  private readonly assignmentService = inject(AssignmentService);
  private readonly courseService = inject(CourseService);
  private readonly courseManagementService = inject(CourseManagementService);
  private readonly snackbar = inject(SnackbarService);
  private readonly session = inject(SessionService);
  private readonly dialog = inject(MatDialog);
  private readonly confirmDelete = inject(ConfirmDeleteService);
  private readonly palette = inject(SearchPaletteService);

  protected readonly loading: WritableSignal<boolean> = signal(false);
  protected readonly courses: WritableSignal<CourseTile[]> = signal([]);

  private assignmentsFailureNotified = false;
  private readonly clock = inject(NowService);

  protected openCount(course: CourseTile): number {
    const now = this.clock.now();

    return course.deadlines.filter(deadline => deadline === null || !deadline.isBefore(now)).length;
  }

  public async ngOnInit(): Promise<void> {
    await this.loadCourses();
  }

  /** The field on the page opens the palette of the shell. */
  protected openSearch(): void {
    this.palette.open();
  }

  /** The hint on the field says which shortcut opens the palette. */
  protected readonly searchShortcut = computed(() =>
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? 'Cmd K' : 'Ctrl K');

  protected openCreateDialog(): void {
    const dialogRef = this.dialog.open(CreateCourseDialog, {
      width: 'min(56rem, 92vw)',
      maxWidth: '92vw',
      maxHeight: '92vh',
      ariaLabelledBy: 'create-course-title',
      ariaModal: true,
      data: { titleId: 'create-course-title' }
    });
    dialogRef.afterClosed().subscribe(created => {
      if (created) {
        this.snackbar.show('Course created');
        void this.loadCourses();
      }
    });
  }

  protected canManageCourses(): boolean {
    return this.session.isTeacher();
  }

  protected courseRoute(course: CourseTile): readonly string[] {
    return ['/my-assignments/course', String(course.id)];
  }

  protected stopCardNavigation(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
  }

  protected async openDeleteDialog(event: Event, course: CourseTile): Promise<void> {
    this.stopCardNavigation(event);
    const deleted = await this.confirmDelete.confirm({
      name: course.title,
      course: { id: course.id, iconSeed: course.iconSeed },
      message: 'The course and its assignments are deleted. This cannot be undone.',
      busyMessage: 'Deleting the course and its repositories',
      action: async () => {
        const result = await this.courseManagementService.deleteCourse(course.id);
        if (result.kind === 'deleted') {
          return null;
        }
        if (result.status === 403 || result.status === 404) {
          this.snackbar.show(result.message);
        }

        return result.message;
      }
    });
    if (deleted) {
      this.snackbar.show('Course deleted');
      await this.loadCourses();
    }
  }

  private async loadCourses(): Promise<void> {
    this.assignmentsFailureNotified = false;
    this.loading.set(true);
    const courses = await this.courseService.getCourses();
    if (courses === null) {
      this.loading.set(false);
      this.snackbar.show('Could not load your courses');

      return;
    }

    const now = Instant.now();
    const tiles = courses.map(course => this.toTile(course, [], now));
    this.courses.set(tiles);
    this.loading.set(false);

    if (!this.session.isTeacher()) {
      const mine = await this.assignmentService.listMine();
      if (mine === null) {
        this.snackbar.show('Could not load your assignments');

        return;
      }

      const assignments = [...mine.accepted, ...mine.unaccepted];
      this.courses.update(current => current.map(tile => ({
        ...tile,
        deadlines: assignments.filter(assignment => assignment.courseId === tile.id)
                              .map(assignment => assignment.deadline)
      })));

      return;
    }

    for (const course of courses) {
      this.assignmentService.listForCourse$(course.id).pipe(
        catchError(error => {
          if (error instanceof HttpErrorResponse) {
            console.error(`GET /api/assignments/course/${course.id} failed with status ${error.status}.`, error);
          } else if (error instanceof ZodError) {
            console.error(`GET /api/assignments/course/${course.id} returned an invalid response.`, error);
          } else {
            throw error;
          }

          if (!this.assignmentsFailureNotified) {
            this.assignmentsFailureNotified = true;
            this.snackbar.show('Could not load course assignments');
          }

          return of([]);
        })
      ).subscribe(assignments => {
        this.courses.update(current => current.map(tile =>
          tile.id === course.id ? this.toTile(course, assignments, now) : tile));
      });
    }
  }

  private toTile(course: CourseOverview, assignments: Assignment[], now: Instant): CourseTile {
    return {
      id: course.id,
      title: course.title,
      avatarUrl: this.courseManagementService.avatarUrl(course.iconSeed ?? `legacy-${course.id}`),
      iconSeed: course.iconSeed ?? null,
      deadlines: assignments.filter(assignment => !isHiddenNow(assignment, now))
                            .map(assignment => assignment.deadline)
    };
  }
}
