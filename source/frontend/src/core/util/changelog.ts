import changelogSource from '../../../CHANGELOG.md';

/** Who a group of changes is for, in the order the dialog shows them. */
export type Audience = 'Everyone' | 'Teachers' | 'Students';

/** The kinds of change a group lists, in the order the dialog shows them. */
export type ChangeKind = 'Added' | 'Changed' | 'Fixed' | 'Removed';

const audiences: readonly Audience[] = ['Everyone', 'Teachers', 'Students'];
const changeKinds: readonly ChangeKind[] = ['Added', 'Changed', 'Fixed', 'Removed'];

export interface ChangeSection {
  readonly kind: ChangeKind;
  /** One markdown line per change. */
  readonly items: readonly string[];
}

export interface AudienceGroup {
  readonly audience: Audience;
  readonly sections: readonly ChangeSection[];
}

export interface Release {
  readonly version: string;
  /** ISO date (`2026-12-03`), as written in the heading. */
  readonly date: string;
  /** Free text under the heading that is not a list of changes. Everyone sees it. */
  readonly note: string;
  readonly groups: readonly AudienceGroup[];
}

const versionHeading = /^## \[(\d+\.\d+\.\d+)\]\s*[-–]\s*(\d{4}-\d{2}-\d{2})\s*$/;
const audienceHeading = /^### (\w+)\s*$/;
const kindHeading = /^#### (\w+)\s*$/;
const listItem = /^[-*] (.*)$/;

interface Draft {
  version: string;
  date: string;
  note: string[];
  groups: Map<Audience, Map<ChangeKind, string[]>>;
}

/**
 * Reads `CHANGELOG.md` into releases, newest first. Anything before the first version heading is the file's
 * own introduction and is skipped. An unknown `###` or `####` heading is skipped with its items, so a typo
 * hides a group instead of breaking the dialog - or showing teachers' changes to students.
 */
export function parseChangelog(source: string): Release[] {
  const releases: Release[] = [];
  let draft: Draft | null = null;
  // Where list items go right now; null before the first heading of a release, or under an unknown one.
  let audience: Audience | null = null;
  let items: string[] | null = null;
  let inGroups = false;

  const finish = () => {
    if (draft === null) {
      return;
    }
    const groups = audiences.flatMap(name => {
      const kinds = draft!.groups.get(name);
      const sections = changeKinds
        .map(kind => ({ kind, items: kinds?.get(kind) ?? [] }))
        .filter(section => section.items.length > 0);

      return sections.length > 0 ? [{ audience: name, sections }] : [];
    });
    releases.push({ version: draft.version, date: draft.date, note: draft.note.join(' '), groups });
  };

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trimEnd();

    const version = versionHeading.exec(line);
    if (version) {
      finish();
      draft = { version: version[1], date: version[2], note: [], groups: new Map() };
      audience = null;
      items = null;
      inGroups = false;
      continue;
    }
    if (draft === null) {
      continue;
    }

    const audienceMatch = audienceHeading.exec(line);
    if (audienceMatch) {
      audience = audiences.find(known => known === audienceMatch[1]) ?? null;
      items = null;
      inGroups = true;
      if (audience !== null && !draft.groups.has(audience)) {
        draft.groups.set(audience, new Map());
      }
      continue;
    }

    const kindMatch = kindHeading.exec(line);
    if (kindMatch) {
      const kind = changeKinds.find(known => known === kindMatch[1]);
      const kinds = audience === null ? undefined : draft.groups.get(audience);
      if (kind === undefined || kinds === undefined) {
        items = null;
      } else {
        items = kinds.get(kind) ?? [];
        kinds.set(kind, items);
      }
      inGroups = true;
      continue;
    }

    const item = listItem.exec(line);
    if (item) {
      items?.push(item[1].trim());
    } else if (/^\s+\S/.test(line)) {
      // A long entry continues on an indented line.
      if (items !== null && items.length > 0) {
        items[items.length - 1] += ' ' + line.trim();
      }
    } else if (line.trim() !== '' && !inGroups) {
      draft.note.push(line.trim());
    }
  }
  finish();

  return releases;
}

/** Every release in `CHANGELOG.md`, newest first. */
export const releases: readonly Release[] = parseChangelog(changelogSource);

/** The version of the app: the newest release in the changelog. */
export const appVersion: string = releases[0]?.version ?? '0.0.0';

/**
 * The releases as one user sees them: a student gets Everyone and Students, a teacher gets every group.
 * A release with nothing left for that user (and no note) is left out. This only decides what is shown;
 * the whole file is in the bundle, so nothing in it may be secret.
 */
export function releasesFor(isTeacher: boolean): Release[] {
  return releases
    .map(release => ({
      ...release,
      groups: release.groups.filter(group => isTeacher || group.audience !== 'Teachers')
    }))
    .filter(release => release.groups.length > 0 || release.note !== '');
}

/** True when `a` is a later version than `b`. */
export function isNewerVersion(a: string, b: string): boolean {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((left[i] ?? 0) !== (right[i] ?? 0)) {
      return (left[i] ?? 0) > (right[i] ?? 0);
    }
  }

  return false;
}
