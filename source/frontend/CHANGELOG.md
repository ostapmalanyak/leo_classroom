# Changelog

Every change a user of LEO Classroom can notice, newest first, grouped by who notices it. The app shows this
file in its "What's new" dialog, and the version at the top is the version the app reports. Students only
see the Everyone and Students groups. The rules for adding to it are in `AGENTS.md`, section "Version and
changelog".

## [1.6.0] - 2026-12-17

### Everyone

#### Added
- Light mode.
- German language. Switch it in the footer.
- Get back to LEO Classroom from Forgejo.

#### Changed
- Dates are shown in the app's language.
- Revised git login setup, with steps for Linux, macOS and Windows.
- Revised calendar.
- Small UI improvements.

#### Fixed
- Buttons and messages no longer shift the page, also when you switch language.
- People without a name show their username instead of a blank.
- The git login step stays closed once you dismiss it.

### Teachers

#### Added
- Give each course its own dates when sharing a new assignment.
- See each issue to fix in the assignment editor, and jump to it.
- Sort submissions by whether and how much students committed.

#### Changed
- Renaming a course also renames its Forgejo organisation.

#### Fixed
- You can edit starter repositories made from a ZIP.

#### Removed
- Read-only courses.
- Reminder to set a default deadline time.

### Students

#### Changed
- Dashboard counts leave out old assignments.

## [1.5.0] - 2026-12-17

### Everyone

#### Added
- See assignment deadlines in monthly and dashboard calendars.

### Teachers

#### Added
- Set a default time for new assignment deadlines.
- See a reminder to set a default deadline time.
- Start assignments with the course's latest title selected.

## [1.4.1] - 2026-12-15

### Teachers

#### Changed
- New assignments start with the title field focused.

## [1.4.0] - 2026-12-12

### Teachers

#### Added
- Teacher CLI for Linux and Windows: manage courses, rosters, lessons and assignments from a terminal, hand out a folder
  as an assignment, and download the submissions. Get it on the Teacher CLI page.

#### Fixed
- Teacher CLI download and login, which did not work before.

#### Removed
- Moodle commands in the teacher CLI. Link Moodle in the web app.

## [1.3.0] - 2026-12-12

### Students

#### Added
- See your own commits on an assignment, with changed files and late commits marked.

## [1.2.1] - 2026-12-09

### Everyone

#### Fixed
- Forgejo login works without additional Keycloak setup.

## [1.2.0] - 2026-12-03

### Everyone

#### Added
- "What's new" in the footer.
- Deadline bar on assignments.
- Git can remember your login.

#### Changed
- Redesigned account page.
- Revised loading indicator; pages no longer jump while loading.
- "Classes" are now called "Courses".
- You stay logged in longer.

#### Fixed
- Late submissions are marked correctly.
- Logging in no longer gets stuck.
- "Go home" button on the "access denied" page.
- Spacing in the course list.

### Teachers

#### Added
- Share assignments with your other courses.
- Create assignments from a ZIP of starter files.
- Delete assignments.
- Schedule when an assignment is published.
- Commit history per student, with changed files and an activity chart.
- Repositories page.
- Unused starter repositories are cleaned up automatically.
- Student counts next to lists.

#### Changed
- Redesigned teacher pages.
- Removing someone from a course asks for confirmation.
- Revised delete buttons.
- Hard deadlines and forking can no longer be combined.

#### Fixed
- Uploading a ZIP of starter files.
- Commit activity counts.

### Students

#### Changed
- Redesigned student pages and "My Assignments".

## [1.1.5] - 2026-11-11

The version the app showed before this changelog existed.
