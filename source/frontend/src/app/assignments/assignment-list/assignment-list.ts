import { Component, inject, input, InputSignal, OnInit, signal, WritableSignal } from '@angular/core';
import { LocalDatePipe } from '../../../core/pipes/local-date-pipe';
import { RouterLink } from '@angular/router';
import { MatButton } from '@angular/material/button';
import { MatCard, MatCardContent } from '@angular/material/card';
import { LoadingBar } from '../../shared/loading-bar/loading-bar';
import { Assignment, AssignmentService } from '../../../core/services/assignment-service';
import { SnackbarService } from '../../../core/services/snackbar-service';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';

@Component({
  selector: 'app-assignment-list',
  imports: [RouterLink, MatButton, MatCard, MatCardContent, LoadingBar, LocalDatePipe, TranslatePipe],
  styles: `
    .assignments {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }

    mat-card {
      width: 100%;
    }

    mat-card-content {
      align-items: center;
      display: flex;
      gap: 1rem;
      justify-content: space-between;
    }
  `,
  template: `
    <h1>{{ 'Assignments' | t }}</h1>
    <a mat-flat-button color="primary" [routerLink]="['/courses', courseId(), 'assignments', 'new']">
      {{ 'Create new assignment' | t }}
    </a>

    <app-loading-bar [loading]="loading()" [label]="'Loading assignments' | t" /> @else if (assignments().length === 0) {
      <p>{{ 'No assignments yet.' | t }}</p>
    } @else {
      <div class="assignments">
        @for (assignment of assignments(); track assignment.id) {
          <mat-card>
            <mat-card-content>
              <strong>{{ assignment.title }}</strong>
              <span>
                @if (assignment.deadline; as deadline) {
                  <span>{{ 'Deadline' | t }}: {{ formatDeadline(deadline) | localDate: 'dd.MM.yy HH:mm' }}</span>
                }
                <a mat-button [routerLink]="['/assignments', assignment.id, 'edit']">{{ 'Edit' | t }}</a>
                <a mat-button [routerLink]="['/assignments', assignment.id, 'students']">{{ 'See submissions' | t }}</a>
              </span>
            </mat-card-content>
          </mat-card>
        }
      </div>
    }
  `
})
export class AssignmentList implements OnInit {
  private readonly service = inject(AssignmentService);
  private readonly snackbar = inject(SnackbarService);

  public readonly courseId: InputSignal<string> = input.required<string>();
  protected readonly assignments: WritableSignal<Assignment[]> = signal([]);
  protected readonly loading: WritableSignal<boolean> = signal(false);

  protected formatDeadline(deadline: Assignment['deadline']): Date | null {
    return deadline === null ? null : new Date(deadline.toEpochMilli());
  }

  public async ngOnInit(): Promise<void> {
    this.loading.set(true);
    let result: Assignment[] | null = null;
    try {
      result = await this.service.listForCourse(Number(this.courseId()));
    } finally {
      this.loading.set(false);
    }
    if (result === null) {
      this.snackbar.show('Could not load assignments');

      return;
    }
    this.assignments.set([...result].sort((left, right) => {
      if (left.deadline === null && right.deadline === null) {
        return left.title.localeCompare(right.title);
      }
      if (left.deadline === null) {
        return 1;
      }
      if (right.deadline === null) {
        return -1;
      }

      return left.deadline.compareTo(right.deadline);
    }));
  }
}
