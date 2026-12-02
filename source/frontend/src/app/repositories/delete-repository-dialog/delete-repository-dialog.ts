import { Component, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { RepositoryService } from '../../../core/services/repository-service';

export interface DeleteRepositoryDialogData {
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
  /** How many of the caller's assignments seed from it; students can no longer accept those afterwards. */
  readonly assignmentCount: number;
}

/** Asks before a repository is deleted for good, and deletes it. Closes with true once it is gone. */
@Component({
  selector: 'app-delete-repository-dialog',
  imports: [MatButtonModule, MatDialogModule, MatProgressSpinnerModule],
  templateUrl: './delete-repository-dialog.html',
  styleUrl: './delete-repository-dialog.scss'
})
export class DeleteRepositoryDialog {
  protected readonly data = inject<DeleteRepositoryDialogData>(MAT_DIALOG_DATA);
  private readonly service = inject(RepositoryService);
  private readonly dialogRef = inject(MatDialogRef<DeleteRepositoryDialog, boolean>);
  protected readonly deleting = signal(false);
  protected readonly error = signal('');

  protected close(): void {
    if (!this.deleting()) {
      this.dialogRef.close(false);
    }
  }

  protected async delete(): Promise<void> {
    if (this.deleting()) {
      return;
    }

    this.deleting.set(true);
    this.dialogRef.disableClose = true;
    this.error.set('');
    try {
      const result = await this.service.delete(this.data.owner, this.data.name);
      if (result === 'deleted') {
        this.dialogRef.close(true);

        return;
      }

      this.error.set(result === 'not-found'
        ? 'You can no longer delete this repository.'
        : 'Forgejo could not delete the repository. Try again later.');
    } finally {
      this.dialogRef.disableClose = false;
      this.deleting.set(false);
    }
  }
}
