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
import { searchShortcutLabel } from '../../core/services/language-service';
import { TranslatePipe } from '../../core/pipes/translate-pipe';


type CourseView = 'compact' | 'cards' | 'list';

const VIEW_KEY = 'my-courses-view';
const VIEWS: readonly CourseView[] = ['compact', 'cards', 'list'];

/** The last layout the reader picked, or the classic cards on a first visit. */
function readView(): CourseView {
  try {
    const stored = localStorage.getItem(VIEW_KEY) as CourseView | null;

    return stored && VIEWS.includes(stored) ? stored : 'cards';
  } catch {
    return 'cards';
  }
}

function rememberView(view: CourseView): void {
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Storage can be refused (private mode, quota); the layout then simply resets next time.
  }
}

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
  imports: [RouterLink, LoadingBar, MatButtonModule, MatIconModule, MatMenuModule, TranslatePipe],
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

  /** How the courses are laid out. Cards are the default, as they always have been. */
  /**
   * How the courses are shown. Kept in local storage so opening a course and coming back, or
   * reloading, does not silently put the page back into the layout the reader did not choose.
   */
  protected readonly view: WritableSignal<CourseView> = signal(readView());

  private assignmentsFailureNotified = false;
  private readonly clock = inject(NowService);

  protected openCount(course: CourseTile): number {
    const now = this.clock.now();

    return course.deadlines.filter(deadline => deadline === null || !deadline.isBefore(now)).length;
  }

  public async ngOnInit(): Promise<void> {
    await this.loadCourses();
  }

  /** Switches the layout; the choice only lasts for this visit. */
  protected show(view: CourseView): void {
    this.view.set(view);
    rememberView(view);
  }

  /** The field on the page opens the palette of the shell. */
  protected openSearch(): void {
    this.palette.open();
  }

  /** The hint on the field says which shortcut opens the palette. */
  protected readonly searchShortcut = computed(() => searchShortcutLabel());

  protected openCreateDialog(): void {
    const dialogRef = this.dialog.open(CreateCourseDialog, {
      width: 'min(36rem, 94vw)',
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
