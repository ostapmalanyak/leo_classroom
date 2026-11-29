import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { CourseOverview } from '../../../core/services/course-service';

export interface ShareAssignmentDialogData {
  readonly title: string;
  readonly courses: CourseOverview[];
}

/** Asks which other courses get a copy of the assignment; closes with their ids. */
@Component({
  selector: 'app-share-assignment-dialog',
  imports: [MatButtonModule, MatDialogModule],
  template: `
    <div class="share-dialog">
      <h2 mat-dialog-title>Share to other courses</h2>

      <mat-dialog-content>
        @if (data.courses.length === 0) {
          <p>You have no other course to share this assignment with.</p>
        } @else {
          <p>Each course gets its own copy of “{{ data.title }}”. Editing one copy does not change the others.</p>
          <ul>
            @for (course of data.courses; track course.id) {
              <li>
                <label>
                  <input type="checkbox" [checked]="selected().includes(course.id)" (change)="toggle(course.id)">
                  <span>{{ course.title }} · {{ course.rosterName }}</span>
                </label>
              </li>
            }
          </ul>
        }
      </mat-dialog-content>

      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>Cancel</button>
        <button class="btn btn--primary" type="button" [disabled]="selected().length === 0"
                [mat-dialog-close]="selected()">Share</button>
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

      ul {
        display: flex;
        flex-direction: column;
        gap: var(--space-2);
        list-style: none;
        margin: var(--space-3) 0 0;
        padding: 0;
      }

      label {
        align-items: center;
        cursor: pointer;
        display: flex;
        gap: var(--space-2);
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

  protected toggle(id: number): void {
    this.selected.update(ids => ids.includes(id) ? ids.filter(other => other !== id) : [...ids, id]);
  }
}
