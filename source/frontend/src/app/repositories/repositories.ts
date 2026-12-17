import { Component, computed, inject, OnInit, signal, WritableSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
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
import { LoadingBar } from '../shared/loading-bar/loading-bar';
import { ConfirmDeleteService } from '../shared/confirm-delete-dialog/confirm-delete-dialog';
import { TranslatePipe } from '../../core/pipes/translate-pipe';
import { SteadyLabel } from '../shared/steady-label/steady-label';

const zone = ZoneId.systemDefault();
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type StarterRepository = OwnedRepository & { starter: StarterRetention };

/**
 * The teacher's repositories. Starters wear the time left before they are deleted, coloured on the same ramp
 * as the deadlines on the home page, only stretched from hours to months.
 */
@Component({
  selector: 'app-repositories',
  imports: [SteadyLabel, RouterLink, LoadingBar, MatIconModule, MatTooltip, CourseIcon, TranslatePipe],
  templateUrl: './repositories.html',
  styleUrl: './repositories.scss'
})
export class Repositories implements OnInit {
  private readonly service = inject(RepositoryService);
  private readonly snackbar = inject(SnackbarService);
  private readonly clock = inject(NowService);
  private readonly confirmDelete = inject(ConfirmDeleteService);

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

  protected async deleteRepository(repo: OwnedRepository): Promise<void> {
    // Students who have not accepted an assignment that seeds from it can no longer do so afterwards.
    const assignmentCount = repo.starter?.assignments.length ?? 0;
    const message: string[] = [];
    if (assignmentCount === 1) {
      message.push('One of your assignments starts from this repository. Students who have not accepted it yet '
        + 'will no longer be able to.');
    } else if (assignmentCount > 1) {
      message.push(`${assignmentCount} of your assignments start from this repository. Students who have not `
        + 'accepted them yet will no longer be able to.');
    }
    message.push('The repository is deleted from Forgejo. This cannot be undone.');

    const deleted = await this.confirmDelete.confirm({
      name: repo.fullName,
      message,
      busyMessage: 'Deleting the repository',
      action: async () => {
        const result = await this.service.delete(repo.owner, repo.name);
        if (result === 'deleted') {
          return null;
        }

        return result === 'not-found'
          ? 'You can no longer delete this repository.'
          : 'Forgejo could not delete the repository. Try again later.';
      }
    });
    if (deleted) {
      this.repositories.update(repos => repos.filter(r => r.fullName !== repo.fullName));
      this.snackbar.show('Repository deleted');
    }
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
