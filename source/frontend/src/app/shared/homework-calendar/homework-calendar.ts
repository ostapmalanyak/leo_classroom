import { Component, computed, inject, input, OnInit, signal, WritableSignal } from '@angular/core';
import { MatCard, MatCardContent } from '@angular/material/card';
import { RouterLink } from '@angular/router';
import { LocalDate, ZoneId } from '@js-joda/core';
import { CalendarEntry, AssignmentService } from '../../../core/services/assignment-service';
import { CourseService } from '../../../core/services/course-service';
import { SessionService } from '../../../core/auth/session-service';
import { Role } from '../../../core/auth/roles';
import { LoadingBar } from '../loading-bar/loading-bar';
import { LanguageService } from '../../../core/services/language-service';

interface CalendarDay {
  date: LocalDate;
  entries: CalendarEntry[];
}

@Component({
  selector: 'app-homework-calendar',
  imports: [MatCard, MatCardContent, RouterLink, LoadingBar],
  templateUrl: './homework-calendar.html',
  styleUrl: './homework-calendar.scss'
})
export class HomeworkCalendar implements OnInit {
  private readonly service = inject(AssignmentService);
  private readonly courseService = inject(CourseService);
  private readonly session = inject(SessionService);
  public readonly compact = input(false);
  protected readonly loading: WritableSignal<boolean> = signal(true);
  protected readonly entries: WritableSignal<CalendarEntry[]> = signal([]);
  private readonly allCourses: WritableSignal<{ id: number; title: string }[]> = signal([]);
  protected readonly courseFilter: WritableSignal<number | 'all'> = signal('all');
  protected readonly selectedDate: WritableSignal<LocalDate | null> = signal(null);

  private readonly zone = ZoneId.systemDefault();
  private readonly lang = inject(LanguageService);
  protected readonly month: WritableSignal<LocalDate> =
    signal(LocalDate.now(this.zone).withDayOfMonth(1));

  protected readonly monthLabel = computed(() => {
    const month = this.month();

    return new Intl.DateTimeFormat(this.lang.dateLocale(), { month: 'long', year: 'numeric' })
      .format(new Date(month.year(), month.monthValue() - 1, 1));
  });

  /** Monday to Sunday, short, in the language of the app. */
  protected readonly weekdays = computed(() => {
    const format = new Intl.DateTimeFormat(this.lang.dateLocale(), { weekday: 'short' });

    // 5 January 2026 is a Monday
    return [5, 6, 7, 8, 9, 10, 11].map(day => format.format(new Date(2026, 0, day)));
  });

  protected readonly courses = computed(() => {
    const found = new Map<number, string>();
    for (const course of this.allCourses()) {
      found.set(course.id, course.title);
    }
    for (const entry of this.entries()) {
      found.set(entry.courseId, entry.courseTitle);
    }

    return [...found.entries()]
      .map(([id, title]) => ({ id, title }))
      .sort((left, right) => left.title.localeCompare(right.title));
  });

  protected readonly filteredEntries = computed(() => {
    const courseId = this.courseFilter();

    return courseId === 'all'
      ? this.entries()
      : this.entries().filter(entry => entry.courseId === courseId);
  });

  protected readonly days = computed<(CalendarDay | null)[]>(() => {
    const month = this.month();
    const entries = this.filteredEntries();
    const result: (CalendarDay | null)[] = Array.from(
      { length: month.dayOfWeek().value() - 1 },
      () => null
    );

    for (let dayOfMonth = 1; dayOfMonth <= month.lengthOfMonth(); dayOfMonth += 1) {
      const date = month.withDayOfMonth(dayOfMonth);
      result.push({
        date,
        entries: entries.filter(entry =>
          entry.deadline.atZone(this.zone).toLocalDate().equals(date))
      });
    }

    while (result.length % 7 !== 0) {
      result.push(null);
    }

    return result;
  });

  protected readonly selectedEntries = computed(() => {
    const date = this.selectedDate();
    if (date === null) {
      return [];
    }

    return this.filteredEntries().filter(entry =>
      entry.deadline.atZone(this.zone).toLocalDate().equals(date));
  });

  protected readonly isTeacher = computed(() =>
    this.session.roles().includes(Role.Teacher) || this.session.roles().includes(Role.Admin));

  public async ngOnInit(): Promise<void> {
    const [entries, courses] = await Promise.all([
      this.service.getCalendar(),
      this.courseService.getCourses()
    ]);
    this.entries.set(entries ?? []);
    this.allCourses.set((courses ?? []).map(course => ({ id: course.id, title: course.title })));
    this.loading.set(false);
  }

  protected previousMonth(): void {
    this.month.update(value => value.minusMonths(1));
    this.selectedDate.set(null);
  }

  protected nextMonth(): void {
    this.month.update(value => value.plusMonths(1));
    this.selectedDate.set(null);
  }

  protected selectDay(day: CalendarDay): void {
    this.selectedDate.set(day.date);
  }

  protected setCourseFilter(value: string): void {
    this.courseFilter.set(value === 'all' ? 'all' : Number(value));
  }

  protected isToday(date: LocalDate): boolean {
    return date.equals(LocalDate.now(this.zone));
  }

  protected assignmentRoute(entry: CalendarEntry): readonly string[] {
    return this.isTeacher()
      ? ['/assignments', String(entry.assignmentId), 'students']
      : ['/my-assignments', String(entry.assignmentId)];
  }
}
