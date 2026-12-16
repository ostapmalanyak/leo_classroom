import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { CourseOverview } from '../../../core/services/course-service';
import { CoursePicker } from '../../shared/course-picker/course-picker';
import { ScrollHint } from '../../shared/scroll-hint/scroll-hint';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';

export interface ShareAssignmentDialogData {
  readonly title: string;
  readonly courses: CourseOverview[];
}

/** Asks which other courses get a copy of the assignment; closes with their ids. */
@Component({
  selector: 'app-share-assignment-dialog',
  imports: [ScrollHint, MatButtonModule, MatDialogModule, CoursePicker, TranslatePipe],
  template: `
    <div class="share-dialog">
      <h2 mat-dialog-title>{{ 'Share to other courses' | t }}</h2>

      <mat-dialog-content appScrollHint>
        @if (data.courses.length === 0) {
          <p>{{ 'You have no other course to share this assignment with.' | t }}</p>
        } @else {
          <p>{{ 'Each course gets its own copy. Editing one later does not change the others.' | t }}</p>
          <app-course-picker [courses]="data.courses" [(selected)]="selected" />
        }
      </mat-dialog-content>

      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>{{ 'Cancel' | t }}</button>
        <button class="btn btn--primary" type="button" [disabled]="selected().length === 0"
                [mat-dialog-close]="selected()">{{ 'Share' | t }}</button>
      </mat-dialog-actions>
    </div>
  `,
  styles: `
    .share-dialog {
      background-color: var(--color-bg-surface);
      border-radius: var(--course-card-radius);
      padding: var(--space-5);

      h2 {
        color: var(--color-text-strong);
        font-size: var(--font-size-h2);
        margin: 0 0 var(--space-3);
        padding: 0;
      }

      mat-dialog-content {
        color: var(--color-text);
        max-height: 22rem;
        padding: 0;
      }

      app-course-picker {
        margin-top: var(--space-3);
      }

      mat-dialog-actions {
        gap: var(--space-2);
        margin: var(--space-4) 0 0;
        min-height: 0;
        padding: 0;
      }
    }
  `
})
export class ShareAssignmentDialog {
  protected readonly data = inject<ShareAssignmentDialogData>(MAT_DIALOG_DATA);
  protected readonly selected = signal<number[]>([]);
}
