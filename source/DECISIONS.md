# Decisions

Choices that are not readable from the code, with the reasoning and what would change them. Newest first.

---

## 2026-12-14 — The CLI has no Moodle commands

**Status:** accepted.

The Moodle link per course is managed in the web app only; the CLI dropped `moodle show/link/unlink`.
**What would change this:** teachers asking to manage the link from the terminal.

---

## 2026-12-12 — The teacher CLI logs in with the web app's client and is built with the web app

**Status:** accepted.

The CLI was written for a Keycloak device login with a client of its own. The school's realm offers neither: the
device flow is disabled for `htlleonding-service`, and we do not run that realm. What the client does allow is
the implicit flow with a loopback redirect. So `leoclassroom login` opens the browser, serves a page on 127.0.0.1
that reads the token from the URL fragment, and accepts only the answer carrying the random `state` of that
login. There is no refresh token, so an expired login goes through the browser again, without typing while the
Keycloak session lives. **What would change this:** a public client with the code flow and PKCE.

Assignments from a folder are uploaded as a ZIP through the web app's own endpoint. The old way pushed to a
Forgejo repository that nobody had created.

The downloads are compiled while the frontend image is built, so a deployment always offers the CLI that matches
its backend. The image's context is now the folder above `frontend/`, with an allowlist `.dockerignore`.
Native AOT was dropped for this: it can only compile on the platform it targets, while a trimmed single file for
every platform comes out of one Linux container. That costs about 15 MB per file.

---

## 2026-12-09 — Forgejo login falls back to its own form without an SSO client

**Status:** accepted.

The oauth2-proxy integration put Keycloak in front of every Forgejo browser page, but it needs a second,
confidential Keycloak client that this deployment does not run. `DEPLOY.md` still says the scaffolded
`Keycloak__ForgejoClientSecret` placeholder is fine and that an operator can stay at step 3, so a stack
deployed exactly as documented ended at Keycloak with `Client not found` and no way into Forgejo's web UI.

Caddy cannot conditionally include a site block, so `select-auth.sh` runs before it: if the mounted
`Keycloak__ForgejoClientSecret` is empty or still contains `REPLACE_ME`, it exports
`FORGEJO_AUTH_MODE=forgejo_native`; otherwise `forgejo_sso`. The Caddyfile defines both as snippets and
imports the chosen one. `FORGEJO_AUTH_MODE` in `.env` overrides the detection, so an operator can force either
mode without editing a secret. Git over HTTPS, the REST API and SSH take the same path in both modes; only
browser pages differ.

**What would change it:** a deployment where every Keycloak client is provisioned before the stack starts
could drop the detection and always use SSO. Keeping the fallback costs one small shell script and one extra
snippet, and it means a first deployment cannot lose its only route into Forgejo.

---

## 2026-12-03 — The changelog is the version

**Status:** accepted.

The footer used to show a version number typed into the shell template, and it went untouched while the app
changed a lot. Now `frontend/CHANGELOG.md` holds both the version and what changed. The SPA imports the file
as text at build time (the `.md` loader in `angular.json`), takes its newest heading as the app version, and
shows the whole file in the "What's new" dialog. Since there is only one place to write the version, it
can't disagree with itself. Every user-visible change bumps it (rules in `AGENTS.md`), so the number in
the footer tells a teacher reporting a problem exactly which release they are on. The dialog, Material's
dialog service and the markdown renderer load on the first click, so the initial bundle only grows by the
changelog text.

Entries are grouped by audience (Everyone, Teachers, Students). Students only see Everyone and Students,
because most changes are teacher tooling, and a student's "What's new" full of course-management news is
noise that teaches them to ignore it. Releases with nothing for the user are hidden, and they don't light
the footer dot. The grouping uses the SPA's derived roles, so it is a display choice only. The whole file
is in the bundle.

The file sits in `frontend/` rather than at the repository root because the frontend image is built with
`./frontend` as its context. Moving it would mean widening that context. The version is separate from the
API contract version the CLI checks.

---

## 2026-12-03 — One delete dialog; one loading bar at the top of the page

**Status:** accepted.

Five delete/remove dialogs had grown apart (a red-filled button here, an outlined one there, the labels free to
wrap), and the course settings tab deleted a course on the first click with no question at all. There is now one
`ConfirmDeleteDialog`, opened through `ConfirmDeleteService`: Cancel on the left, the red button on the right,
Cancel focused first so Enter does nothing. The labels never wrap; when the dialog is too narrow for both buttons
they stack at full width, and only a label longer than the screen is cut, with an ellipsis. Checked with
Playwright from 320 to 1280 px with long names, long labels, a running and a failing `action`.

Waits used to show wherever their bar sat in the template: a page load at the top, a save or Accept along the
bottom edge of its card or button row, squeezed against the next element, so the bar jumped between the top and
the bottom of the page. Now every `page` bar only reports its wait to `LoadingService`, and the shell draws
one bar at the top of the page: in the middle of the page's top padding (10 px to the navigation, 10 px to the
page), sticky so it stays there while the page scrolls, over a strip of page background so scrolled content does
not show around it. A dialog covers that bar, so its wait runs along the dialog's top, in the middle of the
dialog's top padding in the same way. The `edge`-on-a-card, `inline` and `compact` placements are gone. The cost
is that a card's wait no longer shows on the card itself; its button still says what is happening.

One exception: accepting on the assignment page. The wait there is the page's whole next step, so its bar
(`slot`) runs under the Accept button, as wide as the clone instructions that replace it, 20 px below the
button. Its row is kept while idle, so nothing moves when it starts. The submissions page dropped its 300 ms bar
delay (a quick load showed no bar at all) and stays hidden until its first load is done, so it no longer flashes
"0 of 0 accepted".

My Assignments asked for the course icons after its list had loaded, so its page bar was followed by the global
bar. Both now load under the page bar. Lazy pages are preloaded (`PreloadAllModules`), so a first visit no longer
shows the global bar for the download before the page shows its own.

---

## 2026-12-02 — One account can always see the steps the app hides once they are done

**Status:** accepted.

Two pieces of the interface are one-time by design: the git login block on an assignment page disappears once
the backend has seen a successful git operation, and the git notice stays folded once a student closes it. That is
right for everyone using the app, and wrong for the person who has to look at those steps again while working on
them.

The backend names those accounts in `Ui:AlwaysShow` (compose: `FULL_VIEW_STUDENT`), and `GET /api/me` reports it as
`fullView`. The SPA then keeps the git step rendered in its `configured` phase instead of switching to "Git login
works", never auto-folds it, ignores the `hideWhenDone` input, and shows the notice although it was hidden.

Named by student id rather than by role: this is one account checking the app, not a staff privilege. Nothing about
permissions changes - every screen still shows exactly the data it did before, only the pieces that would have been
gone are still there. It would become a role if the whole team needed it, and it would move into the database if it
had to be changed without a restart.

---

## 2026-12-02 — Git HTTPS authenticates against the school LDAP directory

**Status:** accepted.

Forgejo's browser reverse-proxy authentication is not Git authentication. Git over HTTPS uses Forgejo's LDAP
authentication source, configured from the same directory connection used by the backend's LDAP sync. One
source searches from `LDAP_BASE_DN` with the IF-number username filter so both students and teachers use the
same Forgejo source id. The LDAP bind password is entered through Forgejo's HTTPS administration UI, never
passed as a command-line argument or through Leo Classroom.

`FORGEJO_AUTH_SOURCE_ID` switches the backend away from app-generated passwords. During each LDAP sync,
existing Forgejo users are explicitly patched to that source id as well as having their directory-derived
name updated; new accounts are created against it. Setting the id back to zero and syncing rebinds them to
local Forgejo accounts.

The initial source setup and id selection are a deployment operation (DEPLOY.md §7), because the source id
is assigned by Forgejo and the bind password must not be exposed in a command line. The application never
receives a student's school password.

**What would change it:** the school no longer exposing the shared LDAP directory to this deployment, or a
Forgejo version that supports direct integration with the existing Keycloak client without a second client.

---

## 2026-12-02 — Forgejo supports both HTTPS and SSH for user Git operations

**Status:** accepted.

Forgejo's built-in SSH server is enabled and published directly on `FORGEJO_SSH_PORT` (2222 by default).
SSH is a TCP protocol, so it does not pass through Caddy; HTTPS web traffic remains behind Caddy. Forgejo's
SSH domain is the same public host as its web origin, while the port is separately configurable. The student
assignment page offers both clone methods and links to Forgejo's SSH-key settings. Users register a public
key with Forgejo; the private key stays on their own computer.

The backend's Forgejo integration deliberately remains on HTTPS with its service credentials. This feature
only changes the Git transport available to users; it does not route server-side operations through a
student's key or broaden the backend's accepted clone URL schemes.

**What would change it:** a requirement to use a separately hosted SSH gateway or an SSH domain distinct
from Forgejo's web host.

---

## 2026-12-02 — Lesson participation is recorded against each lesson

**Status:** accepted.

Each course lesson stores its own title, held-at instant and teacher notes. Student participation is a separate
row keyed by lesson and student, with that lesson's thumbs-up count, thumbs-down count and remark. Participant
summaries use the course's explicit members and add their marks across the lessons, rather than treating the
course's source roster as its current participant list. Course owners, co-teachers and administrators can
manage and read these records; the lesson endpoints are not student-facing.

Lessons and participation rows have no external-system side effects, so their relational rows are removed by
database cascades when their course or referenced student is deleted.

**What would change it:** a requirement to keep lesson remarks as part of a separate school record-retention
policy after a student or course is deleted.

---

## 2026-12-02 — Removing a course participant asks first and is audited

**Status:** accepted.

On 2026-11-24 a teacher emptied a course in two minutes, 49 students one click at a time. The remove button on
the *Participants* tab acted on the first click, and the list closes up after every removal, so the next student
sits under the cursor and repeated clicking on one spot takes them out in turn. The removal was not audited, and
the application log named each student only by row id.

The button now opens a confirmation dialog, which focuses *Cancel* first, so a stray click or Enter does nothing.
Each removal writes a `CourseParticipantRemoved` audit row with the course as target and the student's IF number
as `participant`. The IF number, not the row id, because audit history outlives the user row (see the backend's
*Deletion* rules); the name is deliberately not stored, for the same reason. Adding a participant is not audited:
it destroys nothing, and the log line is enough to trace it.

Removing a participant still leaves their repositories, acceptances and Forgejo access as they were, so adding
them back restores everything.

---

## 2026-12-02 — Unused starter repositories delete themselves after two years

**Status:** accepted.

A **starter** is the Forgejo repository an assignment seeds student repositories from: the linked repository of a
*Copy repository* or *Fork own repository* assignment, or the template generated from an *Archive* ZIP. Only
starters on this application's Forgejo count (`ForgejoRepoUrl`, which accepts the internal and the public base
URL); a starter on GitHub or anywhere else is never touched. The clock belongs to the repository, not to an
assignment, so copies of an assignment in several courses share one clock (`StarterRepoRetention`, keyed by
lower-case owner and name).

A starter is deleted two calendar years after a student last accepted any assignment seeded from it. A starter
nobody used counts from when the nightly `StarterRepoRetentionJob` first saw it, which also means that starters
older than this feature get two full years from its deployment rather than being due on the first night.
Teachers of an assignment that uses it (its owner and co-teachers, and the owner and co-teachers of its course)
can extend it by a year at a time on the *Repositories* page, up to three years from today. They are mailed
30 days before the date, once per date, so a later extension that runs out warns again; the mail is mandatory,
because the alternative is losing the repository.

Deleting a starter leaves its assignments in place: a student accepting one afterwards gets a provisioning
failure, which is right for an assignment nobody accepted in two years. The deletion restarts the clock instead
of dropping the row, so a repository re-created under the same name gets a full period again, and the job drops
the row only once no assignment uses the repository any more - from then on it is an ordinary repository and is
never deleted automatically.

The *Repositories* page also lists every repository in the teacher's own Forgejo account with its fork count,
without a clock. Students do not get the page and their repositories are never deleted by this. From the same
page a teacher can delete a repository at once: one in their own account, or a starter they teach with, with
the same effect on its assignments as the automatic deletion.

The assignment form no longer offers the per-assignment *Auto-delete* switch, which deleted the students'
repositories; cleaning up is now the starters' clock. The stored setting and its job are untouched, so an
assignment that had it switched on keeps it.

**What would change it:** courses needing a starter kept regardless of use (a per-course exemption), or Forgejo
storage pressure calling for a shorter period.

---

## 2026-11-29 — Sharing an assignment makes one copy per course

**Status:** accepted.

`POST /api/assignments/{id}/share` puts a copy of an assignment into each of the given courses. The caller has to
teach the source assignment and every target course, and owns the copies. It is all or nothing: one failing course
rolls back the others. A copy keeps the source's settings, deadline and visibility, but not its co-teachers. A
source whose deadline has passed is refused, like creating an assignment that is born expired.

An assignment still belongs to exactly one course. Acceptances, rosters, access reconciliation, Moodle items and
downloads all hang off that, so each copy gets its own and no schema change was needed. The price is that the
copies are independent: editing one does not edit the others.

Copies do share the retained starter ZIP and the starter template repository, because the upload is gone once the
template exists. The deletion cascade therefore leaves both in place while a surviving assignment names them
(`GetExternalResourcesByIdsAsync`). A template lives in the organisation of the course that created it, so
deleting that course while a copy elsewhere survives leaves the organisation behind, which the cascade counts as a
Forgejo failure.

**What would change it:** teachers needing one edit to reach every course. That means a shared definition the
per-course assignments point at.

---

## 2026-11-26 — One loading bar for every wait, plus a global hairline

**Status:** accepted.

Every place that waits on the backend uses `app/shared/loading-bar` (`<app-loading-bar>`) instead of a bare
`mat-progress-bar` or a spinner inside a button. Spinners stay only for type-ahead searches (the roster and
teacher pickers in the create-course dialog): there the result list is the feedback.

A bar that appears and disappears must not move the layout. So `page` (the default) is a zero-high element
whose bar hangs over what follows, and `edge` pins the bar to the bottom of a `.loading-edge` container (a
card, row or dialog footer) while the button itself says what is happening ("Accepting…", "Saving…") and
keeps its width (`.assignment-action`, min widths). Only `inline` and `compact` take room, and they are used
only where they are the whole content of a section that is loading.

The shell renders one `global` bar at the top of the window, driven by `LoadingService`: an HTTP interceptor
counts every backend request and the shell counts lazy route loads. It waits 150 ms before showing so a fast
answer never flashes. Background polls must not keep it lit, so they pass `silentRequest()` (the provisioning,
export-job and git-setup polls do).

The global bar is only the fallback for waits nothing else shows. The request behind a page, card or button
bar counts towards it too, so both used to show the same wait. Now every other bar claims the wait while it
is loading (`LoadingService.claimLocal`), and the global bar stays hidden while any claim is held. A bar
claims from the moment it is loading, not from when its own `delay` lets it appear, so during that delay
neither bar shows. The cost is that an unrelated request running at the same time as a bar on the page shows
nothing at the top; the page is visibly busy either way. A page bar stays on until its content can be shown
(the student list of an assignment covers its three requests, not just the first); requests that only fill in
details afterwards, such as the counts on the dashboards, fall back to the global bar.

A student's repository is created in the background after Accept. The assignment page now keeps its page bar
until the submission is known, so opening it while the repository is still being created shows "Setting up
your repository…" instead of flashing an Accept button. The lists that offer Accept (Home, My Assignments, the
course page) show the same bar on the card and poll `/assignments/mine` silently every 3 s
(`core/util/provisioning-poll.ts`) until nothing is provisioning.

---

## 2026-11-26 — The overview numbers are links into one assignments page

**Status:** accepted.

The teacher home shows four numbers: courses, open assignments, work closing within a day, and closed work
waiting for review. A number you cannot open is a dead end - you read "3 to review" and then hunt for which
three - so every tile now leads to a list, and the two state numbers carry their filter in the URL
(`/assignments?filter=closing`, `?filter=review`).

There is one page for all four states instead of four pages, because they are the same rows read through
different filters, and one page keeps the counts, the tabs and the link from home from ever disagreeing.
The filter lives in the URL so a list can be sent to somebody, and the tab strip shows each count so nobody
opens a tab to find it empty.

To review has no age limit: unread work does not become read by waiting, and a week-old push is exactly
as unreviewed as a fresh one.

Past due means nobody handed anything in. One push counts as a hand-in, so closed work that arrived is
either waiting for review or already reviewed - and a review can be finished, a missed deadline cannot.
The teacher home and this page both read the same submissions before deciding, so the "To review" and
"Past due" numbers describe the same rows the tabs show.

**What would change it:** if a teacher needs to sort or search across all courses in a way the four states
cannot express, the page grows a query rather than the home growing more tiles.

---

## 2026-11-25 — Any teacher may set the prank interface, nobody else

**Status:** accepted.

A boolean on the user row (`User.UglyUi`) is the whole feature: the shell reads it from `/api/me` and puts one
class on `<html>`, which is where every deliberately broken colour and layout rule lives. Nothing about
permissions, data or lessons changes for the person who has it on.

Who may switch it on: teachers, checked with the same directory-derived `Role.Teacher` that decides everything
else. There is deliberately no owner list in configuration - a second list would drift from the staff directory
the first time somebody joins or leaves.

Everyone who is not a teacher gets **404**, not 403, from `/api/prank`, and never sees the panel: a feature that
answers "forbidden" still tells the school it exists. The preview button flips the class locally for the teacher
and is never sent anywhere, so looking costs nothing and punishes nobody.

**What would change it:** a complaint from a class, or a decision that the joke does not belong in a school tool
at all - then the boolean and the stylesheet go, and nothing else has to.

---

## 2026-11-24 — The git login step shows the commands instead of a script piped into a shell

**Status:** accepted.

`app/shared/git-login-step` used to offer one line, `curl -fsSL …/git-setup/<token> | sh`, and the backend
served that script anonymously. It now shows the setup itself, behind a copy button: a distribution choice
(Fedora / Ubuntu / Arch) that selects the install line, one `Copy the setup commands` button that copies the
install line plus the five `git config` lines, and a `Show the commands` disclosure that renders exactly what
was copied. The install is the only part that prompts for sudo.

The commands are collapsed by default on purpose. Six lines of `git config` on the page read as homework and
bury the one thing to do; the button is the step, and the disclosure keeps it honest — nothing is downloaded,
nothing is hidden that a user cannot read before pasting.

Two reasons. First, piping a downloaded script into a shell is exactly the shape of thing students are taught
not to run, and the school's own handout already spells the commands out — the page now matches it instead of
hiding it. Second, the script only ever reported "configured", a fact the page had to be told anyway: the
`Done, I ran it` button posts the same per-user token callback, while `authorized` still requires a real git
operation to reach Forgejo. So the script, `IGitSetupService.GetScriptAsync` and the anonymous
`GET /git-setup/{token}` route are gone; the done route stays.

The distribution list is static and lives in the component. It covers what the school runs; a missing
distribution falls back to the "Still asked?" note rather than to a guess.

**What would change it:** a keychain helper that ships with git on every distribution (then the install line
disappears and only the config remains), or a client-side way to pick the distribution, which a browser does
not have.

---

## 2026-11-19 — ZIP starters distinguish downloads from repository sources

**Status:** accepted.

A teacher selects **Archive**, uploads a ZIP and reviews the safely inspected file list before confirming it.
This is download-only: the ZIP is retained on persistent storage and assigned students can download it without
accepting. Students may also accept the assignment to record participation, but acceptance does not create or
queue a Forgejo repository.

For **Copy repository** and **Fork own repository**, the teacher can instead upload a ZIP in place of a source
URL. The server creates a private repository in the course's Forgejo organisation from the checked ZIP, then
uses the existing copy/fork workflow to provision each student's repository when they accept. These uploads
are temporary and are removed after the source repository is seeded; students do not get a separate ZIP
download for these assignment types. The server uses the bounded archive extractor, so the browser never
extracts untrusted paths.

The persistent archive volume is included in backup and restore, and deleting an assignment removes any
downloadable ZIP or generated starter repository associated with it. Existing archive assignments that already
have a starter repository keep their current provisioning behavior.

**What would change it:** a need for a preview that shows rendered file contents rather than paths.

---

## 2026-11-18 — Hidden assignments: one flag, one transition

**Status:** accepted.

An assignment has `IsPublished` (default true, so every existing row stays visible) and an optional
`PublishAt`. Students see an assignment only while `IsPublished` is true; teachers always see it. The
student queries decide visibility when they run: visible means `IsPublished` is true, or `PublishAt` has
passed (`Assignment.IsVisibleAt`). So a scheduled assignment appears for students at exactly its time, with no job
involved, and a hidden assignment answers **404** to a student, including from an old accept link, so its existence does not leak.

Going live is a single transition: set `IsPublished`, clear `PublishAt`, then send the "new assignment"
e-mails and create the Moodle grade item. Creating a hidden assignment sends neither, and editing one does
not send deadline-changed mails. The transition has two triggers: the teacher's **Publish** button
(`POST /api/assignments/{id}/publish`) and `AssignmentPublishJob`, which runs every 5 minutes and publishes
anything whose `PublishAt` has passed. The job does not decide who sees what, only when the "new assignment"
e-mail and the Moodle item are sent, so those can trail the visible moment by up to about five minutes.
Teacher screens use the same rule on the client (`isHiddenNow`), so an assignment stops looking hidden the
moment students can see it.

A published assignment cannot be hidden again, because students may already have accepted it; the edit form
simply stops offering the choice, and the API ignores `IsPublished = false` for a published assignment.

**What would change it:** a need to unpublish (then acceptances would have to be hidden too), or a need for
publish times to the minute (then the job interval, or a per-assignment Quartz trigger).

---


## 2026-11-18 — Commit activity counts only the student's own work

**Status:** accepted.

**Which commits count.** A copied or forked starter brings the teacher's whole history into the student's
repository, so a commit counts only when it was committed after the student accepted, and not when its
Forgejo author is the bot or a teacher of the assignment. A commit whose e-mail Forgejo cannot link to any
account still counts: in a student repository that is almost always the student committing with a private
address, and dropping it would hide real work. Active days are the distinct Vienna dates of those commits,
so they are right for work done before pushes were tracked.

**Which pushes count.** Push webhooks only count when the pusher is the student - the bot seeding a
repository and a teacher pushing into it neither hand anything in, flag it late, nor add to its activity.
Pushes, and commits per push, exist only as webhook events and cannot be recovered for the time before
Forgejo delivered them.

**Forgejo has to be allowed to call the backend.** Forgejo refuses webhook targets on private networks
unless `webhook.ALLOWED_HOST_LIST` names them, which silently dropped every push event; compose allows
exactly the `backend` host. Changing the backend's service name means changing that setting too.

**The overview asks once.** The submissions page loads every submission's commit and late-commit counts in
one request (`/api/assignments/{id}/commit-summary`) instead of one analytics call per student. A repository
Forgejo cannot answer for leaves only its own row without counts.

---

## 2026-11-17 — The bar carries the work, the page carries the content

**Status:** accepted.

**The bar.** The navigation is a `<nav aria-label="Main">` that sticks to the top: a brand mark with the
letter of the app, the links as text only, and three icon buttons on the right - search, the bell of the
deadlines and the avatar. The links are text because an icon next to every link says less than the word
does; the icons are kept for the three buttons, where the picture is the whole message. The current page
wears the accent colour and an underline that touches the bottom edge of the bar, so the place in the app
is visible without reading the links. On a phone the links move into a panel behind a hamburger button.

**The search lives in the bar.** The palette is mounted in the shell and reads the courses and the
assignments of the signed in user itself, so the keyboard shortcut (Ctrl K, Cmd K on macOS) opens the same
search on every page and the field on the courses page opens the same palette. One palette, one place
that knows what can be found.

**The bell counts deadlines.** The bell shows how many assignments close within the next day - for a
student the ones they have not handed in, for a teacher the ones of their courses - and the menu lists the
next five with the urgency pill of the assignment cards. A deadline that has passed is not counted: the
bell is about what is still coming.

**The avatar is the account.** The round avatar with the initials opens the menu of the things that belong
to the person: the name with the role, the Forgejo links, the profile and the way out. The name next to
the avatar is gone - it is in the menu, where there is room for it.

What would change it: a bar with more than three icon buttons, which would need a group for them.

---

## 2026-11-17 — A teacher sees their own rosters first, and the teacher pages stay teacher pages

**Status:** accepted.

**The rosters of a teacher.** The rosters page starts with the rosters the teacher created and the form
to create another one, because that is what a teacher opens the page for. The list of every roster of the
school sits below it in a foldable section, and for now only administrators see it: a teacher does not
need the class lists of other classes, and a page full of rosters that are none of their business is
noise. The backend marks the rosters of the signed in user (`RosterOverview.IsOwner`), because the
browser knows the school user name of the teacher but not the local account that owns the roster.

**The teacher pages are the teacher's pages.** The home page of a teacher (`/home/teacher`), the course
lists (`/courses`, `/courses/:id`) and the roster pages require the teacher role; an administrator passes
every check, a student gets the forbidden page. The landing route sends a teacher to `/home/teacher` and
a student to `/home/student`, so the first page of the app is always the one that belongs to the role of
the signed in user.

What would change it: rosters that every teacher should see - then the foldable list comes back for
teachers as well.

---

## 2026-11-17 — A teacher gets a home page of their own

**Status:** accepted.

**The teacher home.** `/home/teacher` is its own page (`app/dashboards/teacher-dashboard`) and a teacher
lands there; the student page stays `/home/student`. The page answers three questions in a fixed order:
what can I do (four action cards), how much work is open (three tiles) and what closes next (the list of
the four nearest deadlines). A teacher who is not technical should be able to reach every task of the
app from the first screen, so the action cards are the largest elements on the page and only link to
pages that already exist - the course list, the create-assignment flow (the card asks which course the
assignment belongs to and then opens the existing form), the rosters and the CLI download. The tiles
count only work that is still open; the missed work is a list of its own at the bottom of the page, the
five most recent deadlines first, with a button for the rest. A teacher who is not technical should be
able to reach every task of the app from the first screen, and should still see what was missed without
the page opening with a wall of red.

**The shared home layout.** The grid, the panels, the tiles and the rows of the student home moved into
`styles/components/_patterns.scss`, so the teacher home reuses them instead of carrying a copy. The two
pages therefore cannot drift apart, and a change to the card style reaches both.

**Deadlines speak the same everywhere - except the marks.** The closing-soon pills use `dueUrgency` from
`core/util/assignment-state.ts`, the same function the student pages use, so the colour of a deadline
depends on the deadline and not on the page that shows it. The exclamation marks are the exception: they
are the student's way of saying "this is urgent", and a teacher reads the time itself, so the teacher page
shows "35 min" where the student page shows "35 min!!!!!". The teacher page adds a short form of the
remaining time ("22 h", "1 h 40 min", "1 day") because the list is about what is closing, not about the
date, and an aria-label spells the time out for a screen reader.

**A teacher counts work, not misses.** The tiles of the teacher page count what the teacher has to do:
courses, assignments that are still open, assignments that close within a day and assignments that closed
in the last week and are waiting to be looked at. The last one is called "To review", because an
assignment whose deadline passed is not something a teacher missed - it is something a teacher still has
to mark, and a count of misses would say the opposite.

What would change it: a teacher who should see a different set of actions, or a course overview that
replaces the tiles.

---

## 2026-11-17 — A search field that opens a palette, and deadlines that shout when they are close

**Status:** accepted.

**The search field on *My Courses*.** The page has a field-shaped trigger that spans the whole course grid
and opens a search palette (`app/shared/search-palette`) instead of filtering the grid in place. The
reason is that the grid is a map of the courses - it should show all of them - while searching is a
question with a single answer, and a palette can answer it with a jump instead of a filtered page. The
trigger carries the shortcut hint (`Ctrl K`, or `Cmd K` on macOS) because the palette can be opened from
anywhere on the page; the palette itself is one panel with a field, a list of courses and assignments and
keyboard navigation (arrows, enter, escape). The courses, their sizes, their spacing and the columns of
the grid are untouched by this.

**Deadlines that shout.** `urgencyMarks` in `core/util/assignment-state.ts` adds exclamation marks to a
deadline, and the count grows the closer the deadline gets: a deadline days away stays quiet, one inside
three days says `!`, one inside a day says `!!`, one inside twelve hours `!!!`, inside six hours `!!!!`
and inside the last hour `!!!!!`. A deadline that has passed shouts loudest of all (ten marks, capped
there so a deadline that is years old does not become a wall of punctuation): that is the state a
student has to act on, and the marks make it impossible to scroll past. The marks are part of the
text rather than a separate badge so they cannot drift away from the deadline they belong to.

What would change it: a search that has to filter the grid itself would need the inline field back.

---

## 2026-11-17 — One urgency ramp, one button design, and a temporary git notice

**Status:** accepted.

**The urgency ramp.** `dueUrgency` in `core/util/assignment-state.ts` is the single place that decides how
close a deadline is, and it ramps: quiet grey (`later`) while the deadline is days away, yellow (`soon`)
inside three days, orange (`warm`) inside a day, orange-red (`urgent`) inside six hours, a deeper
orange-red (`critical`) inside the last hour, and red (`overdue`) only once the deadline has passed. The
reason for the ramp rather than three coarse buckets is that a deadline that is one hour away and one that
is six hours away are not the same situation, and a flat "soon" hides that. Red is reserved for work that
was missed: a deadline that is still reachable must never wear the colour of one that is not, or students
learn to ignore red. The thresholds are minutes, not days, so the last hours are visible; `relativeDue`
prints minutes inside the last hour and whole hours inside the last day.

**One button design.** Every action in the student UI uses the shared `.btn` / `.btn--primary` /
`.btn--secondary` classes from `styles/components/_patterns.scss`. Earlier iterations had a hand-written
accept button on the home page and Material buttons on the assignment cards, which made the same action
look different depending on where it was. The rule now is that a component may not restyle a button; it
picks a variant and leaves the shape to the global class.

**The git notice.** `app/shared/git-credentials-notice` is a temporary banner on the home page: while git
asks for a username and password, students have to use the credentials from *Generate git password*.
The banner is a separate component that owns its own markup, styles and state so it can be removed by
deleting one component and one line in the home page. Its dismissed state lives in `localStorage` under
`git-credentials-notice-v1-hidden`; the version suffix is part of the key, so bumping it brings the notice
back for everyone. The banner links to the account page rather than generating a credential itself,
because the credential is shown exactly once and the account page is where that already happens.

What would change it: the git login problem being fixed, which removes the banner entirely.

---

## 2026-11-13 — A course's member count is its own membership, not the roster's

**Status:** accepted.

`CourseOverview.MemberCount` counts `Course.Members`, the students attached to that course, not
`Roster.Members`, the whole class roster the course was opened for. The two stopped being the same when
`CourseSpecificMembership` made course participation its own relation and the settings tab began adding and
removing participants; a roster-wide count would show students who never accepted the course. The merge
that brought that migration in left both projections side by side, so the roster count could silently win.
What would change it: a column that deliberately reports class size, which would then need its own field.

---

## 2026-11-17 — A forked starter cannot have a hard deadline

**Status:** accepted.

`ForkOwnRepo` creates the repository under the student's own Forgejo account, so the student is its owner. A hard
deadline is enforced by lowering collaborator permissions, which cannot be done to an owner, so the deadline would
silently not apply. `AssignmentRules` rejects `ForkOwnRepo` together with `DeadlineKind.Hard` on create and update
(400 on `deadlineKind`), and the edit form disables each option while the other is selected. `CopyRepo` gives the
same starter in a course-owned repository and supports hard deadlines. Assignments saved before this rule keep
working, but they cannot be saved again until one of the two settings is changed.

---

## 2026-11-05 — Forgejo `full_name` is `FamilyGiven`, no space

**Status:** accepted.

`ForgejoNaming.UserDisplayName` builds the profile name as family name then given name with no separator
(`MukhinOleksandr`), used by the LDAP sync and by git-credential issuing so both write the same value.
Forgejo shows `full_name` in repo and commit views only for commits whose author e-mail matches the account's
e-mail; the author name inside a commit is set by the student's own git client and cannot be forced.

Forgejo only renders `full_name` instead of the login when `[ui] DEFAULT_SHOW_FULL_NAME` is on, so
`compose.yaml` sets `FORGEJO__ui__DEFAULT_SHOW_FULL_NAME=true`. Recreate the forgejo container to apply it.

---

## 2026-11-04 — Forgejo logins stay IF numbers; profile names come from the directory

**Status:** accepted.

The IF number remains the Forgejo login because it is the stable identity used for ownership, team membership,
and authorization. The Forgejo profile's `full_name` is a separate, human-facing field: set it from LDAP's given
and family names whenever the account is provisioned or reconciled. This changes neither usernames nor repository
paths and lets existing accounts acquire updated names on the next LDAP sync.

---

## 2026-09-01 — The entry point owns the transaction

**Status:** accepted; `TransactionProviderExtensions.ExecuteAsync` is the shape.

Endpoints already opened an explicit transaction and committed it. Nothing else did: the provisioning
middleware and every scheduled job and background worker relied on `SaveChangesAsync`'s implicit
transactions, so a run that failed halfway left its earlier saves committed.

The rule is now uniform: **whatever starts the work opens the transaction** - an endpoint, the provisioning
middleware, or a job - and the services it calls simply save as often as they need to. Those saves enlist in
the open transaction, so a service calling `SaveChangesAsync` twice is not a problem and never was.

### Where a transaction is deliberately absent

Three shapes make one wrong, and each carries a comment saying so at the class:

- **Remote calls in the loop.** `DeadlineReconciliationJob`, `AssignmentAutoDeleteJob`, `ProvisioningWorker`,
  `DownloadWorker`, `MoodleSyncWorker`, `NotificationWorker`. A transaction spanning a Forgejo call, an SMTP
  delivery or a multi-minute clone holds a database connection and its row locks for as long as that takes -
  so an unreachable Forgejo would block unrelated requests until it timed out. These are per-item units with
  a status column for recovery, and they are idempotent or retried.
- **Work that has already left the process.** A sent mail and a completed Moodle call cannot be rolled back.
  Rolling the row back would repeat the side effect, not undo it.
- **File deletion.** `DownloadCleanupJob` removes artifacts and then clears the paths. The files are gone
  before any commit, so a rollback would leave rows pointing at artifacts that no longer exist - worse than
  what it protects against.

`UserProvisioningPrimer` writes nothing at all.

### One asymmetry worth knowing

The provisioning middleware runs before the endpoints, so its transaction commits before the endpoint's even
begins. A user row and their class-roster membership therefore survive an endpoint that later rolls back.
That is correct - "this person exists and is in 5AHIF" is not part of whatever the request was doing - but it
is the one place where a write is not covered by the request's own transaction.

---

## 2026-09-01 — Class rosters are built from sign-ins until the LDAP sync exists

**Status:** a stopgap, and explicitly one.

A course needs a roster, and rosters of kind `Auto` are normally reconciled by the nightly LDAP sync, which
sees the whole school at once. Without directory credentials that sync never runs, which left the pilot with
**no rosters at all** and therefore no way to create a course — the feature simply looked broken.

`UserProvisioningService` now does incrementally what the sync does in bulk: a user who signs in is stored
with the class from their token, and joined to the `Auto` roster for that class, which is created the first
time somebody from it appears. Each class roster starts empty and fills as its students sign in.

Two bugs were in the way and are fixed with it: `ClaimUserData` carried the class and provisioning **never
wrote it to the user**, so `User.Class` was always null; and the membership work now shares the user's own
`SaveChangesAsync`, so a sign-in stays one transaction.

### What it is not

Not a replacement for the sync. A student who has never signed in does not exist here, so a roster is only
ever as complete as attendance, and **nobody is ever removed** — a user who leaves the class keeps their
membership until the real sync corrects it. When the sync is configured it adopts these same rosters,
matched on `ClassKey`, and its membership is authoritative from then on.

**What would change it:** LDAP credentials. See the app-managed-password entry below — the same credentials
also remove the second Forgejo account.

---

## 2026-09-01 — The interface is English, with no translation system

**Status:** accepted.

The shell carried a DE/EN switcher and the navigation held translation keys (`nav.home`, `nav.courses`)
against a translation system that was never built — so the navigation read `nav.home` on screen, while the
switcher changed nothing but date and number formatting. Every other label in the application is hardcoded
English.

Both are gone. Labels are plain English text where they are used, and `LOCALE_ID` is pinned to **de-AT**:
the interface language is English, but the users are at an Austrian school and dates, numbers and the euro
amounts should read the way they expect. It is one line in `app.config.ts` if that turns out to be wrong.

Adding real i18n later means a translation library and a pass over every template — not reviving these
keys, which covered only the eight navigation entries.

---

## 2026-09-01 — A 422 from Forgejo is not proof that the account exists

**Status:** accepted; the code enforces it.

`EnsureUserAsync` runs before every git-credential reset, so on all but the first call Forgejo answers
`422`/`409` — the account is already there. Treating those statuses as success was the obvious reading and
was wrong: Forgejo returns 422 for a **refused** request too, and the one that happens is a duplicate
e-mail, because addresses are `UNIQUE NOT NULL` across the whole instance.

The cost of guessing was not a wrong message but a wrong *place*: the create was reported as success, the
caller went on to `PATCH` a user that had never been created, and the operator saw a 404 against
`/admin/users/{name}` — with nothing logged, because neither response counted as a failure.

`EnsureUserAsync` now asks `GET /api/v1/users/{name}` before calling a 422 a success. One extra request on a
path that is not hot, in exchange for an error that names its own cause.

**The operational half of this**, which the code cannot enforce: operator accounts (`leo-admin`, the bot)
must hold role addresses, never a person's. Whatever address they hold is one no app user can be created
with. `DEPLOY.md` step 5 says so at the point where the mistake gets made.

---

## 2026-09-01 — Volumes holding unrecoverable data are `external`, the rest are not

**Status:** accepted.

`forgejo_data`, `forgejo_db_data`, `backend_db_data` and `caddy_data` are declared `external: true`. Compose
neither creates nor deletes them; `DEPLOY.md` step 3b creates them once with `podman volume create`.

### Why

Two failure modes, both cheap to hit and both unrecoverable without a restore:

1. **`podman compose down -v`.** It is part of the normal working rhythm here, not a rare event — the stack
   gets torn down and brought back regularly, and the `-v` takes every compose-managed volume with it. On an
   external volume it is a no-op.
2. **The project name is the directory name.** Compose prefixes volumes with its project name, which it
   derives from the directory it runs in. Extracting a bundle into `/opt/leoclassroom` instead of
   `~/leoclassroom` — or into a dated directory — makes compose look for `leoclassroom_backend_db_data`,
   not find it, create it empty, and start a stack with no data in it. Nothing fails; the databases are
   simply new. An explicit `name:` removes the directory from the equation entirely.

The names default to `${VOLUME_PREFIX:-leoclassrooms}_<volume>`, which is exactly what compose had already
created, so the change binds to the existing volumes and nothing had to be migrated.

The failure mode when a volume is genuinely absent is compose refusing to start:
`volume … declared as external, but could not be found`. That is strictly better than a silently empty
database.

### Why not the other two

`caddy_config` and `backend_downloads` hold nothing that cannot be rebuilt: Caddy's autosaved config, and
download artifacts with a 24-hour TTL. Making them external would add manual setup for no protection.

`caddy_data` is external even though it is *currently* empty — plain HTTP issues no certificates. It holds
the ACME account key and the issued certificates the moment this deployment gets a hostname, and Let's
Encrypt rate-limits re-issuance. Promoting it now costs one `podman volume create` and removes a thing to
remember at the same moment `PUBLIC_SCHEME` changes.

### Not to be confused with external *secrets*

`compose.yaml` deliberately does **not** use `external: true` secrets: `podman compose` delegates to Docker
Compose, where external secrets are a Swarm feature and are rejected outright. External *volumes* are plain
Compose spec and work normally. Same keyword, unrelated support.

---

## 2026-09-01 — The backend logs to stdout *and* to a bind-mounted file

**Status:** accepted.

Production carried a single Serilog File sink writing to `Logs/LeoClassroom-.log`. That path is relative, so
it resolved to `/app/Logs` inside the container: no volume, invisible from the host, and discarded on every
`--force-recreate`. `AddLogging` calls `ClearProviders()` before handing over to Serilog, so with no console
sink configured for Production, `podman compose logs backend` was empty as well. The first deployment
therefore produced **no readable log of any kind**, which is why the 502 on `git-credential/reset` could not
be diagnosed from the server.

Both sinks are now on in Production:

- **Console**, because that is what `podman compose logs` reads and what every runbook here assumes.
- **File**, at the absolute `/var/log/leo-classroom/`, daily rolling, 100 MB per file, 30 files retained.

The file sink is a **bind mount to `./logs`**, not a named volume. A named volume would match
`backend_downloads`, but rootless podman stores it under the user's container storage where the files sit
behind `podman unshare` — and the whole point is to read them with `tail -f`. The backend image sets no
`USER`, so it runs as root, which rootless podman maps to the invoking user; the files land owned by
whoever runs `podman compose`.

The Dockerfile creates `/var/log/leo-classroom` so that the sink still works unmounted. Serilog drops a sink
whose directory does not exist without saying so, which is exactly the failure this entry is about.

**What would change it:** shipping logs to a collector. Then the console sink is the only one that matters
and the file sink can go, along with the bind mount.

---

## 2026-08-31 — Forgejo accounts get an app-managed password instead of SSO

**Status:** superseded by "Git HTTPS authenticates against the school LDAP directory" above.

### What we do

The backend is Forgejo administrator, so it creates each user's Forgejo account itself and sets a random
password on it (`IGitCredentialService`, `POST /api/me/git-credential/reset`). The password is shown to the
user **once**, on their account page, and is never stored — only `User.GitCredentialIssuedAt`, a timestamp.
Losing it means generating a new one, not recovering the old one. Users may change the password inside
Forgejo afterwards; nothing here tracks that, and generating a new one overrides it.

`Forgejo:AuthSourceId` stays `0`, which is what "local account, app-managed password" means to Forgejo.

### Why not SSO

Student repositories are private, so every user needs a credential for git over HTTPS. The original design
(see the `git-credential-oauth` note in `cli/README.md`) assumed Forgejo would delegate login to Keycloak,
so git would reuse the SSO session and nobody would manage a second password.

That needs a **second, confidential Keycloak client** for Forgejo, from the administrators of the school's
shared realm at `auth.htl-leonding.ac.at` — which we do not run. The shared `htlleonding-service` client
looks like a public client (the school's own demos use it with no secret and the implicit flow), and
Forgejo's OIDC provider needs a client id *and* secret for a server-side code exchange. An LDAP source in
Forgejo would also have worked and needs nothing from Keycloak, but needs LDAP bind credentials we did not
have either.

For a proof of concept that will change a lot over the year, taking an external dependency on another
team's identity infrastructure was not worth it. Everything the school has to do for us today is
**one line**: allow this deployment's redirect URI on the existing client.

### What this costs

- Users hold a second credential. It behaves like a GitHub personal access token, which is a familiar
  shape, but it is a second thing to lose.
- We are responsible for its lifecycle: issue, reset, and revocation on soft-delete (the last one already
  happens through `SetUserActiveAsync`).
- The credential travels over whatever `PUBLIC_SCHEME` is. On `http` (see the IP-only decision below) it is
  shown over plain HTTP on the school LAN.

### One set of LDAP credentials removes all of this

**We do not have LDAP access today**, and that single missing thing costs us twice over:

1. The **nightly directory sync** (`LdapSyncService`) never runs, so no user data and no class rosters
   arrive on their own — see "Class rosters are built from sign-ins" below for the stopgap.
2. Forgejo has to keep **its own local account** for every user, with a password this application generates,
   shows once and cannot recover.

Both are the same missing dependency. Given a bind DN and password for the school's directory, Forgejo can
take its accounts straight from LDAP with `forgejo admin auth add-ldap` (`DEPLOY.md` step 7): accounts are
created on first login, users sign in to Forgejo and to git over HTTPS with **their ordinary school
password**, and the whole app-managed credential — the account page section, `GitCredentialIssuedAt`, the
reset endpoint, the once-only display — stops being needed. `GitCredentialService.ResetAsync` already
refuses to issue a password once `Forgejo:AuthSourceId` is non-zero, so the switch is configuration, not
code.

That makes LDAP credentials the highest-value thing to ask the school for. It is also a *smaller* ask than
the Keycloak alternative: an LDAP source needs nothing from the Keycloak administrators, no second
confidential client, and no coordination with another team's identity infrastructure.

### How to undo it

Deliberately a one-way door that is easy to walk back through:

1. Get either an LDAP source or an OIDC client, and add it with `forgejo admin auth add-ldap` /
   `add-oauth` (`DEPLOY.md` step 7).
2. Put the source id in `FORGEJO_AUTH_SOURCE_ID` and recreate the backend.
3. The next LDAP sync re-binds existing accounts to that source. The generated passwords simply stop being
   consulted; `GitCredentialService.ResetAsync` already refuses to issue one while a source is configured,
   and the account page tells users their password now comes from the school login.
4. Update the account page's instructions and the `git-credential-oauth` note in `cli/README.md`.

Nothing needs migrating and no data is orphaned — `GitCredentialIssuedAt` just stops advancing.

---

## 2026-08-31 — The SPA had never been run before this deployment

**Status:** note for whoever picks this up.

The Angular app compiled cleanly from the start, so it looked finished. It had never been **loaded in a
browser**, and the first attempt failed at bootstrap with `NG0201` — `withAutoRefreshToken` depends on
`AutoRefreshTokenService` and `UserActivityService`, which it does not provide itself; they must be listed
in `provideKeycloak({ providers: [...] })`. A compile-time-clean build says nothing about the injector
graph.

Treat "it builds" and "it runs" as separate claims for this project. The backend has real integration tests
(`LeoClassroom.TestInt`); the SPA has none, so the browser is currently the only thing that exercises it.
If it grows, a smoke test that bootstraps the app config would have caught this in CI.

---

## 2026-08-31 — Base image versions, audited

**Status:** current as of this date; re-check when the next LTS of each lands.

| Image | Pinned | Status |
|---|---|---|
| `codeberg.org/forgejo/forgejo` | `15` | LTS to 2027-07-15. Was `11`, EOL since 2026-07-16. |
| `docker.io/library/postgres` | `18-alpine` | Current major. Was `16`. |
| `mcr.microsoft.com/dotnet/*` | `10.0` | LTS to 2028-11-14. .NET 11 not released. |
| `docker.io/library/node` | `24-alpine` | Active LTS. Build-time only, never shipped. |
| `docker.io/library/caddy` | `2-alpine` | Major tag tracks 2.11.x, the current line. No Caddy 3. |
| `docker.io/library/alpine` | `3.23` | Supported to 2027-11-01. First release carrying `postgresql18-client`. |

Two dates to diary: **Node 26 becomes LTS on 2026-10-28** (bump then; Node 24 leaves active support
2026-10-20, though it only builds the bundle so the risk is low), and **Alpine 3.24** exists since
2026-06-09 — no reason to move while 3.23 is supported and carries the Postgres 18 client.

Floating major tags (`caddy:2-alpine`, `node:24-alpine`, `postgres:18-alpine`, `forgejo:15`) pick up patch
and security releases on `podman compose pull`. That is deliberate: pinning digests would mean a manual step
for every CVE, which nobody will do on a proof of concept.

---

## 2026-08-31 — Forgejo pinned to the LTS (v15), not to the newest release

**Status:** accepted; revisit each January when the next LTS appears.

`compose.yaml` pinned `forgejo:11`, which reached **end of life on 2026-07-16** and receives no security
fixes. It was bumped to **v15**, the current LTS, supported until **2027-07-15** — one school year of
coverage.

Not v16, even though it is newer. Forgejo ships a stable release every quarter with **three months** of
support, and an LTS in the first quarter of each year with **fifteen months**. v16.0 is supported only to
2026-10-29, so tracking stable means a forced major upgrade mid-term, during teaching. The LTS line is the
right cadence for a school deployment.

The tag is the major (`:15`), not a patch, so `podman compose pull forgejo` picks up security patches within
the line without another decision.

Upgrading was free here because it happened before any repositories existed. Once there is data, follow the
pre-upgrade procedure in `RESTORE.md`: Forgejo self-migrates its database on a version bump and there is no
automated rollback.

---

## 2026-08-31 — Roles come from `ldap_entry_dn`, admins from configuration

**Status:** forced by the shared realm; revisit only if we get our own.

The `htlleonding` realm carries **no roles claim**. A user's group is readable from `ldap_entry_dn`
(`OU=Students` / `OU=Teachers` / `OU=TestUsers`), which is what the school's own `LeoAuth` samples key on,
and `AuthClaims.ReadRoles` does the same. `OU=TestUsers` maps to Student — least privilege.

The realm has **no administrator concept at all**, so administrators are named by username in
`Keycloak:AdminUsers` (`ADMIN_USER_0`, `ADMIN_USER_1`, … in `.env`). Everyone listed there gets the audit
log, the LDAP sync trigger and permanent user deletion.

The realm also sets **no `aud`** on access tokens, so `Keycloak:ValidateAudience` is off — as in the school's
own sample. Issuer, signature and lifetime are still validated.

Consequence for the SPA: it must not read roles from the token either. `GET /api/me` returns the roles the
backend actually enforces with, and that is what the shell and the route guards use. The
`ldap_entry_dn` derivation in `core/auth/leo-roles.ts` exists only to render the shell before `/api/me`
answers — it never authorises anything.

---

## 2026-08-31 — Served over plain HTTP on a bare IP

**Status:** accepted for the proof of concept; fix before real use.

The server has an IP (`10.191.18.44`) and no hostname. No CA issues certificates for a bare address, so
`PUBLIC_SCHEME=http`. Combined with the implicit flow the realm requires, the access token comes back in the
URL fragment over plain HTTP on the school LAN, and the git password above is shown over the same.

Acceptable for a pilot on an internal network. **Not acceptable once this holds real submissions.**

The fix is a hostname — even a DDNS one. Then set `PUBLIC_SCHEME=https` and change nothing else: the
Caddyfile site addresses, `General:ClientOrigin`, Forgejo's `ROOT_URL` and the SPA's config all derive from
it. Caddy's internal CA is the other option but is worse here: browsers warn, and the backend's own
`git clone` would have to trust that CA too.

Forgejo needs its own entry point and there is no second hostname to give it, so it is on
`FORGEJO_PORT` (3000) rather than a name. With a hostname it can move back to 443.
