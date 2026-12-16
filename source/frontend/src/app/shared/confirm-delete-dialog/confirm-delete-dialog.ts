import { Component, computed, inject, Injectable, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';
import { CourseIcon } from '../course-icon/course-icon';
import { LoadingBar } from '../loading-bar/loading-bar';
import { translate } from '../../../core/services/language-service';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';

/**
 * Everything the delete dialog can be told. Only `message` is required; the rest falls back to a plain
 * "Delete" question.
 */
export interface ConfirmDeleteDialogData {
  /** What is deleted. The heading reads `Delete “name”` unless `heading` replaces it. */
  readonly name?: string;
  /** The whole heading, for a question that is not "Delete …" ("Remove Max Muster?"). */
  readonly heading?: string;
  /** What happens if the user goes ahead. Several strings become several paragraphs. */
  readonly message: string | readonly string[];
  /** The label of the red button. Defaults to "Delete". */
  readonly confirmLabel?: string;
  /** The label of the red button while `action` runs. Defaults to "Deleting…". */
  readonly busyLabel?: string;
  /** The label of the button that backs out. Defaults to "Cancel". */
  readonly cancelLabel?: string;
  /** A Material icon in front of the confirm label; `null` leaves it out. Defaults to "delete". */
  readonly icon?: string | null;
  /** Shows the course's own icon next to the heading. */
  readonly course?: { readonly id: number; readonly iconSeed: string | null };
  /**
   * Does the deletion while the dialog stays open, so a failure is shown where the user is looking.
   * Resolve with `null` when it worked, or with the message to show. Without it the dialog only asks.
   */
  readonly action?: () => Promise<string | null>;
  /** What the loading bar tells a screen reader while `action` runs. */
  readonly busyMessage?: string;
}

/**
 * The one delete confirmation of the app: the question, what it costs, Cancel on the left and the red
 * button on the right. Closes with true when the user confirmed (and `action`, if given, succeeded).
 */
@Component({
  selector: 'app-confirm-delete-dialog',
  imports: [MatButtonModule, MatDialogModule, MatIcon, LoadingBar, CourseIcon, TranslatePipe],
  template: `
    <div class="confirm-delete loading-edge">
      <!-- A dialog covers the page and its bar, so its own wait runs along its top edge. -->
      @if (data.action) {
        <app-loading-bar variant="edge" [loading]="busy()" [message]="(data.busyMessage ?? 'Deleting') | t" />
      }
      <header class="confirm-delete__head">
        @if (data.course; as course) {
          <app-course-icon size="md" [courseId]="course.id" [iconSeed]="course.iconSeed" [name]="data.name ?? ''" />
        }
        <h2 mat-dialog-title id="confirm-delete-title">{{ heading() }}</h2>
      </header>

      <mat-dialog-content class="confirm-delete__body">
        @for (paragraph of paragraphs(); track $index) {
          <p>{{ paragraph | t }}</p>
        }
        @if (error()) {
          <p class="confirm-delete__error" role="alert">{{ error() | t }}</p>
        }
      </mat-dialog-content>

      <mat-dialog-actions class="confirm-delete__actions">
        <button class="btn confirm-delete__cancel" type="button" [disabled]="busy()" (click)="cancel()">
          {{ (data.cancelLabel ?? 'Cancel') | t }}
        </button>
        <button class="btn btn--danger confirm-delete__confirm" type="button"
                [disabled]="busy()" (click)="confirm()">
          @if (icon(); as name) {
            <mat-icon aria-hidden="true">{{ name }}</mat-icon>
          }
          <span>{{ (busy() ? (data.busyLabel ?? 'Deleting…') : (data.confirmLabel ?? 'Delete')) | t }}</span>
        </button>
      </mat-dialog-actions>
    </div>
  `,
  styleUrl: './confirm-delete-dialog.scss'
})
export class ConfirmDeleteDialog {
  protected readonly data = inject<ConfirmDeleteDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(MatDialogRef<ConfirmDeleteDialog, boolean>);

  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected readonly heading = computed(() =>
    this.data.heading ? translate(this.data.heading) : (this.data.name ? translate('Delete “{{name}}”', { name: this.data.name }) : translate('Delete?')));
  protected readonly paragraphs = computed(() =>
    typeof this.data.message === 'string' ? [this.data.message] : this.data.message);
  protected readonly icon = computed(() => this.data.icon === undefined ? 'delete' : this.data.icon);

  protected cancel(): void {
    if (!this.busy()) {
      this.dialogRef.close(false);
    }
  }

  protected async confirm(): Promise<void> {
    if (this.busy()) {
      return;
    }
    if (this.data.action === undefined) {
      this.dialogRef.close(true);

      return;
    }

    this.busy.set(true);
    this.dialogRef.disableClose = true;
    this.error.set('');
    try {
      const failure = await this.data.action();
      if (failure === null) {
        this.dialogRef.close(true);

        return;
      }
      this.error.set(failure);
    } finally {
      this.dialogRef.disableClose = false;
      this.busy.set(false);
    }
  }
}

/** Opens {@link ConfirmDeleteDialog} with the app's dialog settings and answers whether it was confirmed. */
@Injectable({ providedIn: 'root' })
export class ConfirmDeleteService {
  private readonly dialog = inject(MatDialog);

  public async confirm(data: ConfirmDeleteDialogData): Promise<boolean> {
    const ref = this.dialog.open<ConfirmDeleteDialog, ConfirmDeleteDialogData, boolean>(ConfirmDeleteDialog, {
      width: '30rem',
      maxWidth: 'calc(100vw - 2rem)',
      ariaLabelledBy: 'confirm-delete-title',
      ariaModal: true,
      autoFocus: 'first-tabbable',
      data
    });

    return (await firstValueFrom(ref.afterClosed())) === true;
  }
}
