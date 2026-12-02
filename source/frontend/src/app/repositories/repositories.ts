import { Component, computed, inject, OnInit, signal, WritableSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatProgressBar } from '@angular/material/progress-bar';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { MatDialog } from '@angular/material/dialog';
import { ChronoUnit, Instant, LocalDate, Period, ZoneId } from '@js-joda/core';
import {
  OwnedRepository,
  RepositoryService,
  StarterAssignment,
  StarterRetention
} from '../../core/services/repository-service';
import { SnackbarService } from '../../core/services/snackbar-service';
import { NowService } from '../../core/services/now-service';
import { DueUrgency } from '../../core/util/assignment-state';
import { CourseIcon } from '../shared/course-icon/course-icon';
import { DeleteRepositoryDialog, DeleteRepositoryDialogData } from './delete-repository-dialog/delete-repository-dialog';

const zone = ZoneId.systemDefault();
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type StarterRepository = OwnedRepository & { starter: StarterRetention };

/**
 * The teacher's repositories. Starters wear the time left before they are deleted, coloured on the same ramp
 * as the deadlines on the home page, only stretched from hours to months.
 */
@Component({
  selector: 'app-repositories',
  imports: [RouterLink, MatProgressBar, MatIconModule, MatTooltip, CourseIcon],
  templateUrl: './repositories.html',
  styleUrl: './repositories.scss'
})
export class Repositories implements OnInit {
  private readonly service = inject(RepositoryService);
  private readonly snackbar = inject(SnackbarService);
  private readonly clock = inject(NowService);
  private readonly dialog = inject(MatDialog);

  protected readonly loading: WritableSignal<boolean> = signal(true);
  protected readonly failed: WritableSignal<boolean> = signal(false);
  protected readonly repositories: WritableSignal<OwnedRepository[]> = signal([]);
  /** The starters an extension is being saved for, so their button cannot be pressed twice. */
  protected readonly extending: WritableSignal<ReadonlySet<string>> = signal(new Set());

  protected readonly starters = computed(() =>
    this.repositories().filter((repo): repo is StarterRepository => repo.starter !== null));
  protected readonly others = computed(() => this.repositories().filter(repo => repo.starter === null));

  public async ngOnInit(): Promise<void> {
    await this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    const repos = await this.service.getMine();
    this.loading.set(false);
    this.failed.set(repos === null);
    this.repositories.set(repos ?? []);
  }

  protected async extend(repo: StarterRepository): Promise<void> {
    if (this.extending().has(repo.fullName)) {
      return;
    }

    this.extending.update(set => new Set(set).add(repo.fullName));
    const result = await this.service.extend(repo.owner, repo.name);
    this.extending.update(set => {
      const next = new Set(set);
      next.delete(repo.fullName);

      return next;
    });

    if (result === null) {
      this.snackbar.show('Could not keep the repository. Try again later.');

      return;
    }
    if (result === 'not-found') {
      this.snackbar.show('This repository is no longer a starter of yours.');
      await this.load();

      return;
    }

    this.repositories.update(repos => repos.map(r => r.fullName === repo.fullName && r.starter !== null
      ? { ...r, starter: { ...r.starter, deleteOn: result.deleteOn, isExtended: true } }
      : r));
    this.snackbar.show(`Kept until ${this.dateLabel(result.deleteOn)}`);
  }

  protected confirmDelete(repo: OwnedRepository): void {
    const data: DeleteRepositoryDialogData = {
      owner: repo.owner,
      name: repo.name,
      fullName: repo.fullName,
      assignmentCount: repo.starter?.assignments.length ?? 0
    };
    const dialogRef = this.dialog.open(DeleteRepositoryDialog, {
      width: '28rem',
      maxWidth: '92%',
      ariaLabelledBy: 'delete-repository-title',
      ariaModal: true,
      autoFocus: true,
      data
    });

    dialogRef.afterClosed().subscribe(deleted => {
      if (deleted === true) {
        this.repositories.update(repos => repos.filter(r => r.fullName !== repo.fullName));
        this.snackbar.show('Repository deleted');
      }
    });
  }

  protected isExtending(repo: OwnedRepository): boolean {
    return this.extending().has(repo.fullName);
  }

  /**
   * An extension adds a year, but never past three years from today; a starter already that far out gains
   * nothing from another click.
   */
  protected canExtend(repo: StarterRepository): boolean {
    const ceiling = LocalDate.now(zone).plusYears(3).minusDays(1);

    return repo.starter.deleteOn.atZone(zone).toLocalDate().isBefore(ceiling);
  }

  /** The course whose icon stands for the starter: the first one it is used in. */
  protected course(repo: StarterRepository): StarterAssignment | null {
    return repo.starter.assignments[0] ?? null;
  }

  /** "Linked lists, Sorting · 2 forks" */
  protected starterMeta(repo: StarterRepository): string {
    const titles = repo.starter.assignments.map(a => a.title).join(', ');

    return titles === '' ? this.forksLabel(repo) : `${titles} · ${this.forksLabel(repo)}`;
  }

  /**
   * The home page's deadline ramp, stretched to fit a clock that runs for years: calm for most of it, warm in
   * the last three months, red in the last month, when the teachers are mailed.
   */
  protected urgency(repo: StarterRepository): DueUrgency {
    const days = this.daysLeft(repo.starter.deleteOn);
    if (days < 7) {
      return 'critical';
    }
    if (days <= 30) {
      return 'urgent';
    }
    if (days <= 90) {
      return 'warm';
    }

    return days <= 180 ? 'soon' : 'later';
  }

  /** "1 year 4 months" / "23 days" / "Tonight" - short enough for a pill. */
  protected remaining(deleteOn: Instant): string {
    const today = LocalDate.now(zone);
    const day = deleteOn.atZone(zone).toLocalDate();
    if (!day.isAfter(today)) {
      return 'Tonight';
    }

    const period = Period.between(today, day);
    if (period.years() > 0) {
      return period.months() > 0
        ? `${plural(period.years(), 'year')} ${plural(period.months(), 'month')}`
        : plural(period.years(), 'year');
    }
    if (period.months() > 0) {
      return plural(period.months(), 'month');
    }

    return plural(period.days(), 'day');
  }

  /** "1 Mar 2028" */
  protected dateLabel(instant: Instant): string {
    const day = instant.atZone(zone).toLocalDate();

    return `${day.dayOfMonth()} ${months[day.monthValue() - 1]} ${day.year()}`;
  }

  protected forksLabel(repo: OwnedRepository): string {
    return plural(repo.forkCount, 'fork');
  }

  private daysLeft(deleteOn: Instant): number {
    return Math.max(0, this.clock.now().until(deleteOn, ChronoUnit.DAYS));
  }
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
