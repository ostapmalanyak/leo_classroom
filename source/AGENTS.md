# LEO Classroom

GitHub-Classroom-style assignment handling for HTL Leonding, built on a self-hosted Forgejo. A teacher
creates a course and an assignment; every student who accepts it gets their own private repository, seeded
from the starter material; the deadline is enforced by taking write access away rather than by trusting a
timestamp; the teacher pulls every submission down as one archive and answers with a feedback pull request.

**Read this file first, then the guide for the part you are touching.** The backend has considerably more
detail of its own in `backend/AGENTS.md` - it is binding for everything under `backend/`, and this file does
not repeat it. Choices that are deliberate but not readable from the code are in `DECISIONS.md`, newest
first:  consult it before re-litigating a design, and add to it when you make one.

## Layout

| Path | What it is |
|---|---|
| `backend/` | ASP.NET Core 10 minimal API, four projects plus two test projects. Own rules in `backend/AGENTS.md`. |
| `frontend/` | Angular 21 SPA (Material, Keycloak, zod). `frontend/CHANGELOG.md` is the user-facing changelog and the app version. |
| `cli/` | `leoclassroom`, a single-file teacher CLI that does what the web app does for teachers. |
| `tests/OfflineChecks/` | Cross-cutting regression checks that compile production sources directly and need no packages or network. |
| `compose.yaml`, `Caddyfile`, `init-secrets.sh`, `select-auth.sh`, `bundle.sh` | The Podman/compose deployment. Caddy publishes web traffic; Forgejo publishes its SSH Git port. |
| `DEPLOY.md`, `TROUBLESHOOTING.md`, `RESTORE.md`, `SECRETS.md`, `DECISIONS.md` | Operating and decision documentation. |

Three systems sit behind the application and none of them may be assumed reachable in a test: **Forgejo**
(git hosting, the source of truth for repositories), **Keycloak** (authentication; the school's LDAP is
behind it), and **Moodle** (optional grade-item sync, per course).

## Rules that hold everywhere

### Expected alternatives are a union, and a union is read by matching

An operation that can legitimately end more than one way returns `OneOf<...>` - never an exception, a
`null`, a `bool`, or a magic value. Every one of those outcomes is then read with **`Match`** (it produces a
value) or **`Switch`** (it only has side effects).

**Positional accessors - `IsT0`, `IsT1`, `AsT2` and friends - are not used anywhere in this repository,
including tests.** They keep compiling when a case is inserted into a union and silently name a different
case from then on, which is exactly how a failure gets handled as a success. `Match` and `Switch` force
every case to be named, so the same change becomes a compile error at each place that has to decide about
it. `backend/AGENTS.md` has the section **Reading a `OneOf` outcome** with the supporting helpers
(`Outcome.Failure`, `Util/Outcomes`, and `ShouldBe<TCase>()` for tests) and worked examples.

### The identity is the IF number

`preferred_username` from Keycloak - the IF number - is the caller's identity everywhere: backend
ownership checks, Forgejo account names, CLI authorization. Never fall back to a display name.

### Nothing outside the process is assumed to work

Every call to Forgejo, Moodle, LDAP, SMTP or `git` returns a domain error type instead of throwing, is
retried or recorded rather than rolled back, and reaches the client as a 502 with no internal detail in it.
A transaction never spans one of those calls.

### Secrets are files, never arguments

Secrets arrive as files under `/run/secrets` (created by `init-secrets.sh`). A credential never goes on a
command line - `/proc/<pid>/cmdline` is world-readable - and never into a URL, a log line, or a stored
error string.

### Time is NodaTime

Domain time is NodaTime with an injected `IClock`; the school's zone is `Const.TimeZone`
(`Europe/Vienna`). The frontend uses `@js-joda/core` for the same reason. No `DateTime.Now`.

### Documentation is part of the change

A behaviour change that a reader could not infer from the code belongs in `DECISIONS.md`; a rule that a
future agent must follow belongs in the relevant `AGENTS.md`. Comments explain *why*, not *what*.

## Backend (`backend/`)

`backend/AGENTS.md` is the authority. The short version: `LeoClassroom` is transport and composition,
`LeoClassroom.Services` holds the workflows and the integrations, `LeoClassroom.Persistence` holds EF
entities and repositories, `LeoClassroom.Shared` holds small cross-layer primitives, and dependencies only
ever point inward. Endpoints own validation, the transaction boundary and the HTTP mapping; services own
the business rules and the data-level authorization; repositories only query and stage.

Long-running work is a `BackgroundService` or a Quartz job and an endpoint answers 202. `IDeletionCascade`
is the only thing that deletes a course, an assignment or an acceptance, because each of those rows names
something in Forgejo that becomes unreachable once the row is gone.

Build and test with `dotnet build backend/LeoClassroom.slnx`; unit tests are `LeoClassroom.Test`,
HTTP/database integration tests are `LeoClassroom.TestInt` (Testcontainers, so they need Docker/Podman).

`Microsoft.Bcl.Cryptography` and `System.Security.Cryptography.Pkcs` are pinned to fix vulnerabilities; don't
change or remove them without asking. Without the pin, NuGet's audit fails the build (NU1902/NU1903).

## Frontend (`frontend/`)

Angular 21, standalone components, Angular Material, `keycloak-angular` for the session. Feature folders
under `src/app/`, cross-cutting code under `src/core/` (`auth/`, `services/`, `util/`).

- HTTP services extend `BackendServiceBase` and expose one method per endpoint; they do not build URLs by
  hand elsewhere.
- Every element that scrolls on its own carries `data-scroll-hint` (`core/services/scroll-hints.ts`): the edge
  with more content behind it fades and its faint scrollbar is always shown, so a cut-off list never looks complete.
- Responses are validated with **zod** (`core/util/zod-schemas.ts`) before they reach a component - the
  backend contract is checked at the boundary, not assumed.
- Markdown is rendered through `core/util/markdown.ts`, which sanitises with DOMPurify. Never bind
  untrusted HTML directly.
- Dates in a template use `DatePipe` from `core/pipes/date-pipe.ts`, never Angular's from `@angular/common`, which
  is fixed to German at startup. Elsewhere, format with `LanguageService.dateLocale()`.
- Every wait on the backend shows `<app-loading-bar>` (`app/shared/loading-bar`), never a raw
  `mat-progress-bar` or a spinner in a button; spinners are only for type-ahead searches. Showing it must
  never move the layout. On a page every wait - loading, saving, accepting, searching, a card's action - is
  the default `page` bar: put it anywhere in the template, the shell draws it at the top of the page. The one
  exception is a wait that is the point of its section (setting up the repository under Accept): `slot` keeps
  a row of its own there, as wide as the section. A dialog uses `edge`, first in its `.loading-edge` root. Put the status on the button
  ("Accepting…"), not a message that pushes content down. A background poll
  passes `silentRequest()` (`core/services/loading-service.ts`) so it does not keep the global bar lit.
- **Nothing jumps.** A change of state never moves what is already on screen:
  - A label that switches text ("Save"/"Saving…", "Copy"/"Copied", "Show"/"Hide") is
    `<app-steady-label [alt]="…" label="…" altLabel="…" />` (`app/shared/steady-label`), which keeps the
    width of the longer text. Never a `{{ (x ? 'A' : 'B') | t }}` inside a button.
  - A validation message under a field keeps its line while empty (hide it with `visibility`, reserve
    `min-block-size: 1lh`), or takes the place of the hint under the field. Never an `@if` that inserts it.
  - A box that scrolls and shows its scrollbar has `scrollbar-gutter: stable` (dialogs get it globally).
  - Content that refreshes keeps showing the old data until the new data arrives; it is not cleared first.
  - Images have a fixed size; hover and selected states change colors, never size, border width or weight
    of something inline.
- Every delete or remove confirmation is `ConfirmDeleteService.confirm()` (`app/shared/confirm-delete-dialog`):
  heading, message, labels, icon and an optional `action` that runs while the dialog stays open. Do not add
  another delete dialog. A red button elsewhere is `.btn .btn--danger`; its label never wraps.
- Every option of a multiple choice (more than one can be picked) carries the global `.choice-box`
  (`styles/components/_patterns.scss`): `[class.choice-box--on]` from the template, or placed after a real
  checkbox, which fills it when checked. Do not draw another box or use a lone tick for this.
- Roles derived in the SPA (`core/auth/leo-roles.ts`, from `ldap_entry_dn`) exist **only** to render the
  shell before `/api/me` answers. They authorise nothing; the backend's own derivation does.
- Every user-visible string added or changed in templates and TypeScript (headings, labels, buttons,
  placeholders, tooltips, empty states, snackbar/error messages, `aria-label`s) **must** go through
  `TranslatePipe` (`| t`) or `translate(...)` and have a matching German entry in
  `src/core/services/language-service.ts` in the same commit. Keep English technical/git terms commonly used
  in German (e.g. Commit, Push, Repository, Branch, Pull Request, Deadline, Forgejo) as-is.
- The container writes `/config.json` at boot, so one built image serves every environment and a hostname
  change needs no rebuild.

## CLI (`cli/`)

A self-contained, single-file teacher tool. It adds **no privileged capability**: every action is one
the teacher could already perform in the web app, authorized by the backend the same way.

- Browser login with the web app's own Keycloak client (implicit flow) and a loopback redirect. The address of
  the web app is all it is told; the rest comes from `/config.json`. The token cache is written with owner-only
  permissions.
- `BackendClient.ExpectedApiVersion` is checked against `/api/version` at login, and the CLI refuses to
  work with an incompatible backend. Bump both when the contract changes.
- A command's usage line is also its parser definition (`Args`), so help and behaviour cannot drift apart.
- Everything shown goes through `Ui`, which strips terminal escape sequences from other people's text.
  `Ui` is also the only place that writes colors (Forgejo's orange `#FF6600` and red `#D40000`), and it
  colors text only after cleaning it. Output that is not a terminal, or runs with `NO_COLOR`, stays plain,
  so scripts never see an escape code. Use `Ui.Done` for a result, `Ui.Note` for secondary text and
  `Ui.BusyAsync` around anything slow, not `Ui.Line` with symbols typed in.
- The frontend image builds the downloads, which is why its build context is the parent folder.

## Deployment

Podman/compose. Caddy publishes web traffic and Forgejo publishes its built-in SSH Git endpoint; every other
service is reachable only on the internal `leo` network. Startup order is enforced through healthchecks:
databases -> migrator -> forgejo + backend -> frontend + caddy. `SchemaGuard` refuses to serve traffic
against an unmigrated database, so a schema change needs its migration committed with it.

## Version and changelog

`frontend/CHANGELOG.md` is the only place the app's version is written. The footer shows the newest
heading as "LEO Classroom vX.Y.Z", and "What's new" shows the whole file as a dialog. Never type the version anywhere
else: `package.json` stays `0.0.0`. `BackendClient.ExpectedApiVersion` and `/api/version` are a separate
number that tracks the API contract.

**Pull requests never touch `frontend/CHANGELOG.md`.** The entry and the version bump come after the merge,
as their own change on top of `main`, for every merged pull request a user could notice. That includes
new features, changed behaviour, changed UI, fixes and removals, for teachers, students, admins or CLI
users. Refactors, tests, CI, internal docs and other changes nobody can see get no bump and no entry.

**Be strict about what is worth an entry.** The changelog is for things a user would care about, not a log
of every pixel. Minor polish - which way a menu or popup opens, spacing, alignment, sizes, colors, icons,
hover effects, wording tweaks - gets no entry and no bump on its own. If in doubt, leave it out. When a
change does get an entry, keep it to the one thing the reader notices; don't add a line for each detail.

- **How far to bump.** PATCH (`1.2.0` -> `1.2.1`) for a fix or a small tweak to something that already
  exists. MINOR (`1.2.1` -> `1.3.0`) for a new feature or a behaviour change users have to notice. MAJOR
  only after the user agrees, for a break: an old CLI stops working, or a workflow people rely on goes away.
  Take the largest bump any part of the change needs.
- **One bump per merged pull request, not per commit.** A pull request that is merged later gets its own
  release above the earlier ones.
- **Format.** Add a new block at the top, under the introduction:

  ```markdown
  ## [1.3.0] - 2026-12-04

  ### Everyone

  #### Fixed
  - Deadline bar showing the wrong day after midnight.

  ### Teachers

  #### Added
  - Export grades as CSV.

  ### Students

  #### Changed
  - Repository link shown right after accepting.
  ```

  The heading is exactly `## [X.Y.Z] - YYYY-MM-DD`, using today's date in Europe/Vienna. Under it come the
  audience groups `### Everyone`, `### Teachers` and `### Students`, in that order. Inside each group are the
  kinds `#### Added`, `#### Changed`, `#### Fixed` and `#### Removed`, in that order. Leave out any group or
  kind that is empty. The dialog parses this format (`core/util/changelog.ts`), so any other heading is
  silently dropped along with its entries.
- **Who sees what.** Students see Everyone and Students. Teachers and admins see all three groups. Choose the
  group by who *notices* the change:
  - **Teachers:** anything only a teacher can reach, such as creating, editing or sharing assignments, course
    and roster management, the Repositories page, the teacher CLI and admin pages.
  - **Students:** pages and behaviour only students get.
  - **Everyone:** the rest: shared pages, login, the account page, git access and fixes that affect both.
  - If a change looks different to each side, write one line in each group rather than one vague line in
    Everyone.
  - The whole file ships in the app bundle and anyone can read it. The grouping keeps the dialog relevant,
    but it is not access control. Nothing secret goes in any group.
- **Wording: what changed for the user, never how.** Each entry is a short line, usually under ten words,
  that names what the reader sees or can now do. Leave out everything about how it was built, why it was
  built that way, and what it replaced internally. The commit message and `DECISIONS.md` are where that
  goes.
  - Don't write about shared or merged components ("the same dialog", "one loading bar"), what runs in the
    background, the database, jobs, caching, tokens, retention periods, exact limits, or the reason for a
    rule.
  - A redesign or visual tweak is "Redesigned …" or "Revised …", with no list of what moved where.
  - A fix names what works again or the symptom that's gone ("Logging in no longer gets stuck"), not the
    cause.
  - Bad: "Every delete or remove asks through the same dialog, including deleting a course." Good: "Revised
    delete buttons."
  - Bad: "A git password stays valid for a year, and the page shows the commands that save it." Good: "Git
    can remember your login."
  - Teachers' lines can address the teacher directly ("Share assignments with your other courses"). Never
    name files, classes, endpoints or internal tools. Plain inline markdown is allowed.
- Never edit or renumber a release that is already on `main`, except to fix a typo.

## Merge conflicts

When merging (this repository merges and does not rebase branches that are already pushed), keep **what
both sides meant to do**. Never take one side of a whole file with `--ours`/`--theirs` without reading the
other side. If both sides changed the same behaviour in incompatible ways, stop and ask the user. Don't
pick a winner yourself.

- **`frontend/CHANGELOG.md`.** Both branches usually claim the same next version, so conflicts here are
  expected. Releases already on the branch you merge *into* (normally `main`) keep their numbers and text
  exactly. Your branch's releases that are not on that branch move above them, keep their entries and
  dates, and get renumbered: apply each one's own bump size (patch/minor/major) on top of the newest
  version below it. The result is newest first, has no duplicate versions, and loses no entry. Never fold
  two releases into one.
- **`DECISIONS.md`.** Keep both entries, ordered newest first by date. Same-day entries go in any order.
- **AGENTS.md files.** Keep both rules. If they contradict each other, ask.
- **EF migrations.** Never hand-edit a migration or its `.Designer.cs`, and never rename or re-create a
  migration that has been pushed, because someone's database may already have applied it under that id.
  When both sides added migrations, keep all of them. Resolve `DatabaseContextModelSnapshot.cs` so that it
  contains both sides' model changes, then run `LeoClassroom.TestInt`. `MigrateAsync` there fails when the
  model has changes no migration covers, so a pass shows the history is complete. If it fails, or if both
  migrations change the same table or column, add one new migration on top with
  `backend/ManageMigration.ps1` that reconciles them, and ask the user if they conflict in meaning.
- **`package-lock.json`.** Don't hand-merge it. Resolve `package.json`, take either lock file, then run
  `npm install` and commit the regenerated lock file.
- **Generated output** (`dist/`, `bin/`, `obj/`). Never resolved by hand. Delete it and rebuild.
- **Afterwards.** Make sure no conflict markers are left (`git diff --check`, and search for `<<<<<<<`,
  `=======` and `>>>>>>>`). Then run everything under "Before you finish" for every part either side
  touched. A merge commit is a change like any other. Don't commit it while the build or tests fail.

## Before you finish

- A user-visible change has bumped the version and added its entry in `frontend/CHANGELOG.md` (see
  "Version and changelog").
- Every new or changed user-visible frontend string uses `| t` / `translate(...)` and has a German
  translation in `frontend/src/core/services/language-service.ts`.
- `dotnet build backend/LeoClassroom.slnx` clean, with the warnings-as-errors and Leo analyzers intact -
  fix warnings, do not suppress them.
- Run the affected `LeoClassroom.Test` and, where the change touches routing, binding or persistence,
  `LeoClassroom.TestInt`.
- `cd frontend && npm run build` for frontend changes.
- The offline checks in `tests/OfflineChecks/` when you touch the CLI, the LDAP/OU parsing, or the
  repository path guards.
- Never weaken a production check or a test to get a green build.
