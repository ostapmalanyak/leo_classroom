# Changelog

Every change a user of LEO Classroom can notice, newest first, grouped by who notices it. The app shows this
file in its "What's new" dialog, and the version at the top is the version the app reports. Students only
see the Everyone and Students groups. The rules for adding to it are in `AGENTS.md`, section "Version and
changelog".

## [1.2.0] - 2026-12-03

### Everyone

#### Added
- A "What's new" dialog: click "What's new" in the footer to see what changed.
- A due-date bar shows how much time is left on an assignment.
- A git password from the account page stays valid for a year, and the page shows the commands that save it,
  so git stops asking for a login every time.

#### Changed
- New design for the account page: profile, password and git login side by side.
- Waiting for the server shows one loading bar at the top of the page, and the page no longer jumps while it
  loads.
- "Class" is now called "Course" everywhere.
- A login session now lasts 3 hours.

#### Fixed
- Work handed in after the deadline is marked late reliably.
- Logging in no longer gets stuck failing until the browser's cookies are deleted.
- The "Go home" button on the "access denied" page works again.
- Spacing in the course list is even again.

### Teachers

#### Added
- Share an assignment with your other courses.
- Create an assignment from an uploaded archive of starter files.
- Delete an assignment.
- Keep an assignment hidden and have it published automatically at a set time.
- See each student's commits, the files they changed, and a chart of commit activity per assignment.
- A Repositories page lists your repositories and lets you delete the ones you no longer need.
- Starter repositories that have not been used for two years delete themselves.
- Lists of students show how many students they contain.

#### Changed
- New design for the teacher pages.
- Removing someone from a course asks for confirmation first, and the removal is recorded.
- Every delete or remove asks through the same dialog, including deleting a course.
- An assignment can no longer have both a hard deadline and forking.

#### Fixed
- Uploading a ZIP of starter files when creating an assignment works again.
- Commit activity shows the correct commits.

### Students

#### Changed
- New design for the student pages and "My Assignments".

## [1.1.5] - 2026-11-11

The version the app showed before this changelog existed. Changes up to here are in the git history.
