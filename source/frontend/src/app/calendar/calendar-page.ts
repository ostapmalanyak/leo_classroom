import { Component } from '@angular/core';
import { HomeworkCalendar } from '../shared/homework-calendar/homework-calendar';

@Component({
  selector: 'app-calendar-page',
  imports: [HomeworkCalendar],
  template: `
    <h1 class="page-title">Calendar</h1>
    <app-homework-calendar />
  `,
  styles: `
    :host {
      display: block;
    }

    .page-title {
      margin: 0 0 var(--space-4);
    }
  `
})
export class CalendarPage {}
