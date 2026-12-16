import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { LocalDate } from '@js-joda/core';
import { appVersion, Audience, ChangeKind, isNewerVersion, releasesFor } from '../../../core/util/changelog';
import { renderInlineMarkdown } from '../../../core/util/markdown';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const audienceLabels: Record<Audience, string> = {
  Everyone: 'For everyone',
  Teachers: 'For teachers',
  Students: 'For students'
};

export interface ChangelogDialogData {
  /** The version the user had seen before opening; releases after it are marked as new. */
  readonly seenVersion: string | null;
  /** Teachers also see the Teachers group; students only Everyone and Students. */
  readonly isTeacher: boolean;
}

/** A release as the dialog shows it: date readable, entries already rendered. */
interface ReleaseView {
  readonly version: string;
  readonly date: string;
  readonly note: string;
  readonly isNew: boolean;
  readonly groups: readonly {
    readonly audience: Audience;
    readonly label: string;
    readonly sections: readonly { readonly kind: ChangeKind; readonly items: readonly string[] }[];
  }[];
}

/** "What's new": the releases of `CHANGELOG.md` this user is meant to see, newest first. */
@Component({
  selector: 'app-changelog-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, TranslatePipe],
  template: `
    <div class="changelog">
      <header class="changelog__head">
        <h2 mat-dialog-title id="changelog-title">{{ "What's new" | t }}</h2>
        <span class="changelog__current">{{ 'Version {{version}}' | t: { version: version } }}</span>
      </header>

      <mat-dialog-content class="changelog__body">
        @for (release of releases; track release.version) {
          <section class="release" [attr.aria-labelledby]="'release-' + release.version">
            <div class="release__head">
              <h3 class="release__version" [id]="'release-' + release.version">{{ release.version }}</h3>
              @if (release.isNew) {
                <span class="release__new">{{ 'New' | t }}</span>
              }
              <time class="release__date" [attr.datetime]="release.date">{{ readableDate(release.date) }}</time>
            </div>

            @if (release.note) {
              <p class="release__note">{{ release.note }}</p>
            }

            @for (group of release.groups; track group.audience) {
              <div class="audience">
                <h4 class="audience__title">{{ group.label | t }}</h4>
                @for (section of group.sections; track section.kind) {
                  <div class="change-group">
                    <span class="change-group__label" [class]="'change-group__label--' + section.kind.toLowerCase()">
                      {{ section.kind }}
                    </span>
                    <ul class="change-group__list">
                      @for (item of section.items; track $index) {
                        <li [innerHTML]="item"></li>
                      }
                    </ul>
                  </div>
                }
              </div>
            }
          </section>
        }
      </mat-dialog-content>

      <mat-dialog-actions class="changelog__actions">
        <button class="btn btn--primary" type="button" mat-dialog-close>{{ 'Close' | t }}</button>
      </mat-dialog-actions>
    </div>
  `,
  styleUrl: './changelog-dialog.scss'
})
export class ChangelogDialog {
  private readonly data = inject<ChangelogDialogData>(MAT_DIALOG_DATA);

  protected readonly version = appVersion;

  protected readonly releases: readonly ReleaseView[] = releasesFor(this.data.isTeacher).map(release => ({
    version: release.version,
    date: release.date,
    note: release.note,
    isNew: this.data.seenVersion !== null && isNewerVersion(release.version, this.data.seenVersion),
    groups: release.groups.map(group => ({
      audience: group.audience,
      label: audienceLabels[group.audience],
      sections: group.sections.map(section => ({
        kind: section.kind,
        items: section.items.map(renderInlineMarkdown)
      }))
    }))
  }));

  protected readableDate(iso: string): string {
    const day = LocalDate.parse(iso);

    return `${day.dayOfMonth()} ${months[day.monthValue() - 1]} ${day.year()}`;
  }
}
