import { Component, computed, inject, input, InputSignal, OnInit, signal, WritableSignal } from '@angular/core';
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

  public readonly id: InputSignal<string> = input.required<string>();
  public readonly acceptanceId: InputSignal<string | undefined> = input<string>();

  /** The student's own route names no acceptance; the backend looks theirs up. */
  protected readonly own = computed(() => this.acceptanceId() === undefined);

  protected readonly analytics: WritableSignal<CommitAnalytics | null> = signal(null);
  protected readonly loading: WritableSignal<boolean> = signal(false);

  public async ngOnInit(): Promise<void> {
    this.loading.set(true);
    const result = this.own()
      ? await this.service.getOwnCommits(Number(this.id()))
      : await this.service.getAnalytics(Number(this.acceptanceId()));
    this.loading.set(false);
    if (result === 'forbidden' || result === null) {
      this.snackbar.show(this.own() ? 'Could not load your commits' : 'Could not load analytics');

      return;
    }
    this.analytics.set(result);
  }
}
