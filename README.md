# ELFI CHAT

Phase 02 browser checks use `pnpm test:e2e` with installed Microsoft Edge. Playwright builds and starts the web app on `http://localhost:3000` when needed. Its tests cover appearance persistence, system mode, mobile drawer keyboard behavior, browser errors, and reflow at five widths; manual visual and screen-reader review remains necessary.

ELFI CHAT is a planned, secure AI conversation workspace. The repository contains the **Phase 01 foundation and Phase 02 design work**: a Next.js shell, a NestJS API foundation, a refined brand and design token system, local PostgreSQL Compose configuration, pinned dependency manifests, a single lockfile, and architecture documents. Browser checks cover themes, keyboard navigation, console errors, and responsive reflow. There is no live AI integration, authentication, conversation persistence, or billing.

## Architecture

`apps/web` is the Next.js presentation process. `apps/api` is the NestJS API process, with configuration, health checks, and a PostgreSQL readiness probe. PostgreSQL is the future source of truth. SenseNova integration belongs to Phase 03. See [architecture](docs/ARCHITECTURE.md), [security](docs/SECURITY.md), and [roadmap](docs/ROADMAP.md).

## Prerequisites and environment

Use Node.js 24 LTS, pnpm 12.29.0, Git, and Docker Desktop with Compose and WSL 2 on Windows. The project path contains a space; always quote it in shell commands. No global project tools beyond the already installed pnpm are required. Node 25 is not the selected production runtime.

Copy `.env.example` to ignored `.env` for local PostgreSQL and replace the placeholder password. Copy `apps/api/.env.example` to ignored `apps/api/.env`; use the same password in `DATABASE_URL`. `apps/web/.env.example` documents that the frontend requires no public variables. No SenseNova key is needed in Phase 01. Never put credentials under `NEXT_PUBLIC_`.

## Local database

From the repository root, after environment files are prepared, run `docker compose config`, then `docker compose up -d postgres`, then `docker compose ps`. The image is pinned to PostgreSQL 17.12 and binds only to `127.0.0.1:55432` by default (`POSTGRES_PORT` can override it). Do not run destructive database commands against an unidentified database. Prisma has no application models or migrations yet; those begin in Phase 02.

## Development

Run `pnpm install --frozen-lockfile`, `docker compose up -d postgres`, `pnpm db:validate`, `pnpm db:generate`, then `pnpm dev`. The web app uses `http://localhost:3000`; the API uses `http://127.0.0.1:4000`. `GET /health/live` checks process liveness; `GET /health/ready` verifies a database query. The shell intentionally has no message composer or fake model selector in Phase 01.

Run `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm peers:check`, `pnpm audit --prod`, and `pnpm build` before proposing changes. `pnpm format` applies Prettier. `pnpm --filter @elfi-chat/api db:validate` and `pnpm --filter @elfi-chat/api db:generate` address Prisma directly. Use `pnpm --filter @elfi-chat/web start` and `pnpm --filter @elfi-chat/api start` for built applications. See the final Phase 01 report for actual check results.

## Windows troubleshooting

If PowerShell refuses `npm.ps1`, use `npm.cmd`. If `pnpm` or Docker is missing from PATH, verify the installed executable and adjust only that shell session's PATH; do not put machine-specific paths in project files. If Docker reports a missing `dockerDesktopLinuxEngine` pipe, start Docker Desktop and wait for its daemon. If a local database volume already exists, do not reset it casually; this repository does not run destructive database commands.

## Current limitations

Identity provider, deployment region, retention, subscriptions, user budgets, and reasoning-data policy are deferred. The SenseNova thinking-level selector will appear only after official parameters are verified in the provider integration phase. GitHub Actions is configured but has not run without a remote and push authorization. Playwright verified Phase 02 browser entry gates in installed Microsoft Edge; manual screen-reader and broader WCAG review remain open. Phase 03 requires explicit approval.
