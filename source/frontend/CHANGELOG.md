# Changelog

Every change a user of LEO Classroom can notice, newest first, grouped by who notices it. The app shows this
file in its "What's new" dialog, and the version at the top is the version the app reports. Students only
see the Everyone and Students groups. The rules for adding to it are in `AGENTS.md`, section "Version and
changelog".

## [1.6.0] - 2026-12-16

### Everyone

#### Added
- Language switch in the footer.

#### Changed
- Leo Classroom follows the language you pick in Forgejo.

#### Fixed
- Dates on English pages showing German day names.

### Teachers

#### Changed
- The assignment editor names each issue left to fix.

## [1.5.0] - 2026-12-16

### Everyone

#### Added
- See assignment deadlines in monthly and dashboard calendars.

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
