import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';

interface RemoveParticipantDialogData {
  readonly name: string;
  readonly course: string;
}

/**
 * Asks before a student is taken out of a course. The remove button had no confirmation, and because the list
 * closes up after each removal, clicking on the same spot took out one student after another.
 */
@Component({
  selector: 'app-remove-participant-dialog',
  imports: [MatButtonModule, MatDialogModule, MatIcon],
  template: `
    <div class="confirm-dialog">
      <h2 mat-dialog-title id="remove-participant-title">Remove {{ data.name }}?</h2>

      <mat-dialog-content>
        <p>
          {{ data.name }} will no longer see “{{ data.course }}” or its assignments. Their repositories are kept,
          and you can add them back from the student search.
        </p>
      </mat-dialog-content>

      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>Cancel</button>
        <button class="btn confirm-dialog__confirm" type="button" mat-dialog-close="remove">
          <mat-icon aria-hidden="true">person_remove</mat-icon>
          <span>Remove from course</span>
        </button>
      </mat-dialog-actions>
    </div>
  `,
  styles: `
    .confirm-dialog {
      background-color: var(--color-bg-surface);
      border-radius: var(--course-card-radius);
      padding: var(--space-5);

      h2 {
        color: var(--color-text-strong);
        font-size: var(--font-size-h2);
        margin: 0 0 var(--space-3);
        overflow-wrap: anywhere;
      }

      p {
        color: var(--color-text);
        margin: 0;
      }

      mat-dialog-actions {
        gap: var(--space-2);
        margin: var(--space-4) 0 0;
        min-height: 0;
        padding: 0;
      }
    }

    .confirm-dialog__confirm {
      border-color: var(--color-danger-border);
      color: var(--color-danger-text);

      &:hover {
        background-color: var(--color-danger-bg);
        color: var(--color-danger-text);
      }

      mat-icon {
        font-size: 1.125rem;
        height: 1.125rem;
        width: 1.125rem;
      }
    }
  `
})
export class RemoveParticipantDialog {
  protected readonly data = inject<RemoveParticipantDialogData>(MAT_DIALOG_DATA);
}
