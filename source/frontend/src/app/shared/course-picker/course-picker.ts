import { Component, input, model } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { CourseOverview } from '../../../core/services/course-service';
import { CourseIcon } from '../course-icon/course-icon';

/** Picks any number of courses, one tile each. */
@Component({
  selector: 'app-course-picker',
  imports: [MatIcon, CourseIcon],
  templateUrl: './course-picker.html',
  styleUrl: './course-picker.scss'
})
export class CoursePicker {
  readonly courses = input.required<CourseOverview[]>();
  readonly selected = model<number[]>([]);

  protected toggle(id: number): void {
    this.selected.update(ids => ids.includes(id) ? ids.filter(other => other !== id) : [...ids, id]);
  }
}
