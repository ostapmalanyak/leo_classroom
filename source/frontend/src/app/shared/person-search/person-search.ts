import { Component, input, model, output } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatProgressSpinner } from '@angular/material/progress-spinner';

/**
 * One person a picker can offer. Only what a row needs: where the person comes from is the caller's business.
 */
export interface Person {
  readonly studentId: string;
  readonly name: string;
  readonly schoolClass: string | null;
  readonly email: string | null;
}

/**
 * The app's one way of finding and picking a person.
 *
 * Co-teachers, roster members and punished students are picked from the same list, so a row reads the same
 * wherever it appears: the name, then the school id, then the class. Staff rows in the directory frequently
 * carry no name at all, and for those the email stands in - it is the only handle they have.
 *
 * The search box belongs to the caller when the list is a fixed one: pass `searchable: false` and the rows
 * render on their own.
 */
@Component({
  selector: 'app-person-search',
  imports: [MatButton, MatIcon, MatProgressSpinner],
  templateUrl: './person-search.html',
  styleUrl: './person-search.scss'
})
export class PersonSearch {
  /** What is typed in the box; the caller decides what that means for its own list. */
  public readonly term = model('');

  /** The people to offer. Empty means nothing was found, which the caller may explain itself. */
  public readonly people = input<readonly Person[]>([]);

  /** True while the caller is still fetching, so the box shows it is working. */
  public readonly busy = input(false);

  public readonly label = input('Search people');
  public readonly placeholder = input('Name, school id or email');

  /** The row's button text. A function lets one row say Add and another Remove. */
  public readonly action = input<string | ((person: Person) => string)>('Add');

  /** The person whose row is mid-flight, so only that button goes quiet. */
  public readonly pending = input<string | null>(null);

  /** False hides the box where the list is a fixed one, such as the students already punished. */
  public readonly searchable = input(true);

  public readonly picked = output<Person>();

  protected actionText(person: Person): string {
    const action = this.action();

    return typeof action === 'function' ? action(person) : action;
  }

  protected isPending(person: Person): boolean {
    return this.pending() === person.studentId;
  }

  /** What the row calls the person: their name, or the directory address when staff rows carry no name. */
  protected who(person: Person): string {
    return person.name.trim() || person.email || person.studentId;
  }

  /** What follows the name: the school id, and the class when the person has one. */
  protected details(person: Person): string {
    return person.schoolClass ? `${person.studentId} · ${person.schoolClass}` : person.studentId;
  }
}
