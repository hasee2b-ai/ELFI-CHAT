# ELFI CHAT

ELFI CHAT is an AI conversation workspace under phased development. The current Next.js app has a responsive chat layout, an editable multiline composer, and safe Markdown and code presentation. AI generation is unavailable: Send is disabled, drafts remain editable, and the normal app shows no fabricated conversation or response. The NestJS API currently provides liveness and PostgreSQL-backed readiness only.

Phase 03 is approved and includes the centered empty conversation composition, separate scrollable active transcript, bottom composer, and right-aligned send action. Phase 04 adds a provider-independent backend engine and SSE writer behind an unmounted access boundary. The running API still exposes only health endpoints; Phase 05 requires separate approval.

## Architecture and status

`apps/web` owns the interface and a typed `ChatService` boundary used only by isolated tests. `apps/api/src/modules/generation` contains the run lifecycle, request/provider validation, streaming engine, process-local safeguards, and SSE transport. It is not imported by production `AppModule`. PostgreSQL and Prisma remain configured without application tables. Phase 05 investigates documented SenseNova capabilities; later phases add persistence and identity. See [architecture](docs/ARCHITECTURE.md), [API design](docs/API_DESIGN.md), [security](docs/SECURITY.md), and the [approved roadmap](docs/ROADMAP.md).

## Prerequisites

Use Node.js 24 LTS, pnpm 12.29.0, Git, and Docker Desktop with Compose (WSL 2 on Windows). Quote the project path in shell commands because it contains a space. No SenseNova key is needed for the current app.

## Local setup and development

1. Copy `.env.example` to ignored `.env` and set a local PostgreSQL password. Copy `apps/api/.env.example` to ignored `apps/api/.env` and use the same password in `DATABASE_URL`. The web app requires no public environment variable.
2. Run `pnpm install --frozen-lockfile`.
3. Run `docker compose config --quiet`, then `docker compose up -d postgres` and `docker compose ps`. PostgreSQL 17.12 is exposed only on `127.0.0.1:55432` by default. Do not reset an existing volume casually.
4. Run `pnpm db:validate` and `pnpm db:generate`, then `pnpm dev`.

The web app is at `http://localhost:3000` and the API at `http://127.0.0.1:4000`. `GET /health/live` reports process liveness; `GET /health/ready` verifies a database query. The chat draft is ephemeral and is not saved to browser storage.

## Quality checks

Run `pnpm peers:check`, `pnpm audit --prod`, `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm test:e2e`. The Playwright suite uses installed Microsoft Edge, starts a built web app, and captures ignored screenshots under `test-results/`. It checks theme persistence, system mode, keyboard drawer behavior, unavailable composer behavior, responsive reflow at five widths, browser errors, and an isolated populated transcript fixture. Browser automation does not establish full WCAG 2.2 AA compliance; manual screen-reader and broader accessibility review remain open.

For built apps, use `pnpm --filter @elfi-chat/web start` and `pnpm --filter @elfi-chat/api start`. `pnpm format` applies Prettier. GitHub Actions is configured but requires a remote run to verify it in CI.

## Windows troubleshooting

If PowerShell refuses a `.ps1` shim, invoke the corresponding `.cmd`. If pnpm or Docker is absent from `PATH`, verify the installed executable and adjust only the current shell session. If Docker reports a missing `dockerDesktopLinuxEngine` pipe, start Docker Desktop and wait for its daemon. Do not put machine-specific paths in project configuration.

## Current limitations

There is no live inference, authentication, saved conversation, billing, or model/thinking selector. The test-only provider and HTTP harness are not available in the normal app. Local run, idempotency, concurrency, and request-window controls are process-local, reset on restart, and are not durable quotas or cost accounting. Provider-supported thinking controls remain a product requirement, but they will appear only after the exact SenseNova parameters and model capabilities are verified. Identity provider, deployment region, retention, subscriptions, user budgets, and reasoning-data policy remain deferred. Phase 05 requires separate approval.
