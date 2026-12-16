import { Component, inject, input, InputSignal, OnInit, signal, WritableSignal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { LoadingBar } from '../../shared/loading-bar/loading-bar';
import { MatCardModule } from '@angular/material/card';
import { AssignmentService, CommitAnalytics } from '../../../core/services/assignment-service';
import { SnackbarService } from '../../../core/services/snackbar-service';
import { timestampLabel } from '../../../core/util/assignment-state';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';

@Component({
  selector: 'app-assignment-analytics',
  imports: [LoadingBar, MatCardModule, DecimalPipe, TranslatePipe],
  templateUrl: './assignment-analytics.html',
  styleUrl: './assignment-analytics.scss'
})
export class AssignmentAnalytics implements OnInit {
  private readonly service = inject(AssignmentService);
  private readonly snackbar = inject(SnackbarService);

  protected readonly timestampLabel = timestampLabel;

  public readonly acceptanceId: InputSignal<string> = input.required<string>();

  protected readonly analytics: WritableSignal<CommitAnalytics | null> = signal(null);
  protected readonly loading: WritableSignal<boolean> = signal(false);

  public async ngOnInit(): Promise<void> {
    this.loading.set(true);
    const result = await this.service.getAnalytics(Number(this.acceptanceId()));
    this.loading.set(false);
    if (result === 'forbidden' || result === null) {
      this.snackbar.show('Could not load analytics');

      return;
    }
    this.analytics.set(result);
  }
}
