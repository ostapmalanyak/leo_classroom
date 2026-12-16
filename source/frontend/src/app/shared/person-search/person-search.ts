import { Component, input, model, output } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';
import { ScrollHint } from '../scroll-hint/scroll-hint';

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
 * wherever it appears. The first line is what someone is called: the name, or the school id when the directory
 * has no name for them. The second, quieter line is how to tell two people apart: the class and id, or the
 * email when that is all a staff row carries.
 *
 * The search box belongs to the caller when the list is a fixed one: pass `searchable: false` and the rows
 * render on their own.
 */
@Component({
  selector: 'app-person-search',
  imports: [ScrollHint, MatButton, MatIcon, MatIconButton, TranslatePipe],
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

  /** An icon instead of the button text, for actions as plain as adding someone: pass `add`. */
  public readonly actionIcon = input<string | null>(null);

  /** The person whose row is mid-flight, so only that button goes quiet. */
  public readonly pending = input<string | null>(null);

  /** False hides the box where the list is a fixed one, such as the students already punished. */
  public readonly searchable = input(true);

  /** Draws the person's initials in front of the name, for pickers with room for a face. */
  public readonly avatar = input(false);

  /** People already picked: their row shows a tick instead of the action. */
  public readonly chosenIds = input<readonly string[]>([]);

  public readonly picked = output<Person>();

  protected actionText(person: Person): string {
    const action = this.action();

    return typeof action === 'function' ? action(person) : action;
  }

  protected isPending(person: Person): boolean {
    return this.pending() === person.studentId;
  }

  protected isChosen(person: Person): boolean {
    return this.chosenIds().includes(person.studentId);
  }

  /** Up to two initials: from the name when there is one, otherwise from the id or address. */
  protected initials(person: Person): string {
    const parts = this.who(person).split(/[.\s_-]+/).filter(part => part.length > 0);
    const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : this.who(person).slice(0, 2);

    return letters.toUpperCase();
  }

  /** A steady colour per person, so the same face keeps the same disc wherever it is listed. */
  protected hue(person: Person): number {
    let hash = 0;
    for (const character of person.studentId) {
      hash = (hash * 31 + character.charCodeAt(0)) % 360;
    }

    return hash;
  }

  /** The first line: the name, or the school id when the directory has no name - never the email. */
  protected who(person: Person): string {
    return person.name.trim() || person.studentId;
  }

  /** The quieter second line: class and id, or the email when that is the only handle a row has. */
  protected details(person: Person): string {
    if (!person.name.trim() && person.email) {
      return person.email;
    }

    return person.schoolClass ? `${person.studentId} · ${person.schoolClass}` : person.studentId;
  }
}
