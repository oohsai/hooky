# Hooky

Hooky runs automation pipelines. A pipeline is a graph (DAG) of steps: a trigger (webhook, cron, inbound email, RSS, API polling) starts it, and actions (email, HTTP, Slack, Discord, Telegram, outbound webhook) run after it, in parallel where the graph allows, and join. Every run keeps its logs and timing.

- **App:** React + TypeScript, served by Bun
- **API, auth and queue:** Bun + Postgres (no Redis, no Kafka)
- **Worker:** a separate Bun process that claims steps from the Postgres queue

## Quick start

You need [Bun](https://bun.sh) 1.3 or newer and Docker.

```sh
bun install
cp .env.example .env      # local settings; never commit .env
bun run db:up             # Postgres 17 on 127.0.0.1:5433
bun run dev               # app and API on http://localhost:3000
bun run worker            # in a second terminal: runs queued steps
```

The server applies database migrations at start. Open http://localhost:3000, then **Log in** or **Start free**.

### Try each role

With `DEMO_ACCOUNTS=true` (the default in `.env.example`) the server creates a **Demo workspace** with one user per role, and the log-in page shows a button for each:

| Role | Demo user | What it can do |
| --- | --- | --- |
| **Admin** | Ada Admin | Everything: pipelines, runs, the team, the plan, resetting data |
| **Editor** | Eli Editor | Builds, edits and runs pipelines |
| **Viewer** | Vic Viewer | Opens pipelines, runs and logs. The editor is view-only |

Demo users have random passwords that are never shown, so the demo buttons are the only way in. **Set `DEMO_ACCOUNTS=false` in production**; the demo endpoint then answers 404.

To use your own account instead, click **Start free**. The person who signs up becomes the **admin** of a new workspace, and adds teammates on **Team** (`/app/team`) with a role and a first password to hand over.

## Pages

| Path | Page | Who |
| --- | --- | --- |
| `/` | Landing page | Everyone |
| `/login` | Log in, with demo roles when they are on | Everyone |
| `/signup` | Create a workspace | Everyone |
| `/app` | Home: greeting, stats, recent runs, quick actions, your access | Signed in |
| `/app/pipelines`, `/app/pipelines/:id` | Pipelines and the graph editor | Signed in (edit: admin, editor) |
| `/app/runs`, `/app/runs/:id` | Runs with step timing and logs | Signed in (run again: admin, editor) |
| `/app/team` | Members and roles | Signed in (change: admin) |
| `/app/usage` | Plan usage | Signed in (reset data: admin) |

App pages send signed-out visitors to `/login?next=…` and back after they sign in.

## How sign-in works

- Passwords are hashed with Bun's `Bun.password` (argon2id). The minimum length is 10.
- A session is a random 256-bit token in an `HttpOnly`, `SameSite=Lax` cookie (`hooky_session`, plus `Secure` when `NODE_ENV=production`). The database stores only its SHA-256 hash, so a database leak does not leak sessions. Sessions last 30 days.
- Scripts can send the token as `Authorization: Bearer <token>`.
- Writes with a cookie must come from the same origin (CSRF check).
- Log-in, sign-up and demo sign-in are limited to 10 tries a minute per IP and per email (in memory; one process).
- Unknown emails take as long as wrong passwords, so the log-in form does not reveal who has an account.
- The role is read from the database on every request, so a role change or a removal applies at once. A workspace always keeps at least one admin.
- Roles and their permissions live in `src/lib/roles.ts`. The API enforces them (`403` otherwise), and the UI uses the same table to hide what a role cannot do.

## API

All routes take and return JSON. Auth routes set or clear the session cookie.

| Method | Route | Role | |
| --- | --- | --- | --- |
| `POST` | `/api/auth/signup` | — | `{ name, workspace, email, password }` → the user |
| `POST` | `/api/auth/login` | — | `{ email, password }` → the user |
| `POST` | `/api/auth/demo` | — | `{ role }`, only with `DEMO_ACCOUNTS=true` |
| `POST` | `/api/auth/logout` | — | Ends the session |
| `GET` | `/api/auth/me` | any | The user, role and workspace |
| `GET` | `/api/auth/config` | — | Password rule and the demo roles on offer |
| `GET` | `/api/team` | any | Members and the seat limit |
| `POST` | `/api/team` | admin | `{ name, email, role, password }` |
| `PATCH` / `DELETE` | `/api/team/:id` | admin | Change a role, or remove a member |
| `GET` | `/api/pipelines`, `/api/pipelines/:id` | any | |
| `PUT` / `DELETE` | `/api/pipelines/:id` | admin, editor | Each save is a new version |
| `POST` | `/api/pipelines/:id/runs` | admin, editor | Start a run by hand |
| `GET` | `/api/runs`, `/api/runs/:id` | any | Runs with steps and logs |
| `POST` | `/h/:pipelineId/:path` | webhook | Starts a run; send `Idempotency-Key` to dedupe |
| `GET` | `/api/health` | — | Database check |

> The pipeline editor in the browser still keeps its pipelines and runs in local storage, as a preview. The API above is the server side the editor will move to.

## Scripts

| Command | What it does |
| --- | --- |
| `bun run dev` | App and API with hot reload on `PORT` (3000) |
| `bun run worker` | Claims and runs queued steps; fires cron triggers |
| `bun run migrate` | Applies migrations in `server/migrations` without starting the app |
| `bun run db:up` | Starts Postgres in Docker |
| `bun test` | Unit and API tests. Database tests use a `hooky_test` database on the same Postgres and are skipped when it is down |
| `bun run typecheck` | TypeScript |
| `bun run build` | Production bundle of the app in `dist/` |

## Settings

| Variable | Default | |
| --- | --- | --- |
| `DATABASE_URL` | — | Required. The server will not start without it |
| `PORT` | `3000` | |
| `DEMO_ACCOUNTS` | off | `true` adds the demo workspace and demo sign-in. Off in production |
| `NODE_ENV` | — | `production` sets `Secure` cookies and turns off hot reload |
| `SLACK_WEBHOOK_URL`, `TELEGRAM_BOT_TOKEN`, `RESEND_API_KEY`, `EMAIL_FROM` | — | Optional action credentials for the worker |

## Production

Hooky runs on one VPS with Docker Compose and a TLS proxy (Caddy or Traefik) in front:

1. Run Postgres with a strong password and a private network. Do not publish its port.
2. Set `DATABASE_URL`, `NODE_ENV=production`, and leave `DEMO_ACCOUNTS` unset.
3. Run `bun src/server.ts` and `bun server/worker.ts` as two services. Run more workers when the queue grows.
4. Terminate TLS at the proxy and forward `X-Forwarded-For`, which the rate limiter reads.

## Project layout

```
src/
  server.ts        Bun server: API routes and the app
  main.tsx         Routes and the sign-in gate
  auth/            Log-in and sign-up pages
  app/             Home, pipelines, editor, runs, team, usage
  landing/         Landing page and hero demo
  lib/             DAG rules, roles, auth client, local store
  kit/             Vendored UI kit for marketing demos
server/
  api.ts           HTTP routes and role checks
  auth.ts          Passwords, sessions, team and demo accounts
  worker.ts        Queue worker with leases and retries
  migrations/      SQL migrations, applied in order
```
