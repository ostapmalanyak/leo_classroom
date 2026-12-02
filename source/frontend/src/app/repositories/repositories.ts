import { Component, computed, inject, OnInit, signal, WritableSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatProgressBar } from '@angular/material/progress-bar';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { ChronoUnit, Instant, LocalDate, Period, ZoneId } from '@js-joda/core';
import { OwnedRepository, RepositoryService, StarterRetention } from '../../core/services/repository-service';
import { SnackbarService } from '../../core/services/snackbar-service';
import { NowService } from '../../core/services/now-service';

/** How close a deletion has to be before the row turns amber and then red. */
const WARN_DAYS = 90;
const DANGER_DAYS = 30;

const zone = ZoneId.systemDefault();
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type StarterRepository = OwnedRepository & { starter: StarterRetention };

@Component({
  selector: 'app-repositories',
  imports: [RouterLink, MatProgressBar, MatIconModule, MatTooltip],
  templateUrl: './repositories.html',
  styleUrl: './repositories.scss'
})
export class Repositories implements OnInit {
  private readonly service = inject(RepositoryService);
  private readonly snackbar = inject(SnackbarService);
  private readonly clock = inject(NowService);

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
      this.snackbar.show('The repository could not be extended. Try again later.');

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
    this.snackbar.show(`${repo.fullName} is kept until ${this.dateLabel(result.deleteOn)}.`);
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

  protected urgency(repo: StarterRepository): 'danger' | 'warning' | 'info' {
    const days = this.daysLeft(repo.starter.deleteOn);
    if (days <= DANGER_DAYS) {
      return 'danger';
    }

    return days <= WARN_DAYS ? 'warning' : 'info';
  }

  /** "in 1 year, 4 months" / "in 23 days" / "today" - the distance people plan by. */
  protected countdown(deleteOn: Instant): string {
    const today = LocalDate.now(zone);
    const day = deleteOn.atZone(zone).toLocalDate();
    if (!day.isAfter(today)) {
      return 'tonight';
    }

    const period = Period.between(today, day);
    const parts: string[] = [];
    if (period.years() > 0) {
      parts.push(plural(period.years(), 'year'));
    }
    if (period.months() > 0) {
      parts.push(plural(period.months(), 'month'));
    }
    if (parts.length === 0) {
      parts.push(plural(period.days(), 'day'));
    }

    return `in ${parts.join(', ')}`;
  }

  /** "1 Mar 2028" */
  protected dateLabel(instant: Instant): string {
    const day = instant.atZone(zone).toLocalDate();

    return `${day.dayOfMonth()} ${months[day.monthValue() - 1]} ${day.year()}`;
  }

  protected lastUsedLabel(starter: StarterRetention): string {
    return starter.lastUsedAt === null ? 'Never used yet' : `Last used ${this.dateLabel(starter.lastUsedAt)}`;
  }

  protected studentsLabel(starter: StarterRetention): string {
    return plural(starter.studentCount, 'student');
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
