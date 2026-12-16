# Leo Classroom

**A self-hosted GitHub Classroom replacement for HTL Leonding, built on Forgejo.**

Teachers create courses and assignments; every student who accepts an assignment gets their own private repository seeded with starter material. Deadlines are enforced by revoking write access rather than trusting commit timestamps, and teachers can download all submissions as a single archive and respond with feedback pull requests.

## Key Features

### For Teachers
- **Course & Roster Management** — Organize courses, enroll students across classes, and track student counts at a glance.
- **Flexible Assignment Creation** — Seed assignments from a starter repository, a ZIP archive, or directly from a local folder with `leo-cli`.
- **Scheduled Publishing & Enforced Deadlines** — Schedule when assignments go live and enforce hard deadlines by automatically revoking write access.
- **Bulk Grading & Feedback PRs** — Download all student submissions as a single archive, inspect per-student commit history and activity charts, and reply with feedback pull requests.
- **Lesson Manager & Course Reuse** — Track participation with a three-way lesson layout and share assignments across your other courses.

### For Students
- **One-Click Assignment Acceptance** — Accept an assignment to automatically get your own private Forgejo repository pre-seeded with starter material.
- **My Assignments Dashboard** — See active, closing-soon, and past-due assignments with a visual deadline urgency bar.
- **Built-In Git Setup** — Configure and remember your Git credentials directly from the Account page without leaving the app.
- **Direct Repository & Feedback Access** — Jump straight to your Forgejo repositories and review teacher feedback pull requests.

## Stack & Layout

- `source/backend/` — ASP.NET Core minimal API + EF Core
- `source/frontend/` — Angular 21 SPA (Angular Material, Keycloak)
- `source/cli/` — `leo-cli` native teacher CLI for publishing assignments from a local folder
- `source/compose.yaml` — Full Docker/Podman Compose deployment (Caddy, Forgejo, PostgreSQL, backend, frontend)

## Running Locally

```bash
cd source
docker compose up -d
```

Then open `http://localhost`. See [source/DEPLOY.md](source/DEPLOY.md) for configuration and secret setup.
