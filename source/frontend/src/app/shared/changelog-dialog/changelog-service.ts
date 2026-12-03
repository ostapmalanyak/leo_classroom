import { computed, inject, Injectable, Injector, signal } from '@angular/core';
import { SessionService } from '../../../core/auth/session-service';
import { Role } from '../../../core/auth/roles';
import { appVersion, isNewerVersion, releasesFor } from '../../../core/util/changelog';
import type { ChangelogDialogData } from './changelog-dialog';

const SEEN_KEY = 'changelog-seen-version';

/**
 * Opens the changelog and remembers, per browser, which version the user has seen, so the footer can point
 * out a release they have not looked at yet. The dialog, Material's dialog service and the markdown renderer
 * load on the first click, so the shell only carries the changelog text.
 */
@Injectable({ providedIn: 'root' })
export class ChangelogService {
  private readonly injector = inject(Injector);
  private readonly session = inject(SessionService);

  private readonly seenVersion = signal(this.readSeen());

  /** Teachers (and admins) also see the Teachers group; everybody else only Everyone and Students. */
  private readonly isTeacher = computed(() => {
    const roles = this.session.roles();

    return roles.includes(Role.Teacher) || roles.includes(Role.Admin);
  });

  /** True while a release this user would see is newer than the last one this browser opened. */
  public readonly hasUnseen = computed(() => {
    const seen = this.seenVersion();

    return releasesFor(this.isTeacher()).some(release => seen === null || isNewerVersion(release.version, seen));
  });

  public async open(): Promise<void> {
    const data: ChangelogDialogData = { seenVersion: this.seenVersion(), isTeacher: this.isTeacher() };
    const [{ MatDialog }, { ChangelogDialog }] =
      await Promise.all([import('@angular/material/dialog'), import('./changelog-dialog')]);
    this.injector.get(MatDialog).open(ChangelogDialog, {
      width: '40rem',
      maxWidth: 'calc(100vw - 2rem)',
      ariaLabelledBy: 'changelog-title',
      ariaModal: true,
      autoFocus: 'dialog',
      data
    });
    this.writeSeen(appVersion);
    this.seenVersion.set(appVersion);
  }

  private readSeen(): string | null {
    try {
      return localStorage.getItem(SEEN_KEY);
    } catch {
      // Without storage the dot shows on every visit, which only costs a click.
      return null;
    }
  }

  private writeSeen(version: string): void {
    try {
      localStorage.setItem(SEEN_KEY, version);
    } catch {
      // Private mode or a blocked storage: the dot comes back next visit.
    }
  }
}
