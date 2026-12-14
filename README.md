# ELFI CHAT

ELFI CHAT is an AI conversation workspace under phased development. The normal Next.js app has a responsive chat layout, an editable multiline composer, and safe Markdown and code presentation. Public AI generation is unavailable: Send is disabled, drafts remain editable, and the normal app shows no fabricated conversation or response. The NestJS API currently provides liveness and PostgreSQL-backed readiness only.

Phase 03 is approved and includes the centered empty conversation composition, separate scrollable active transcript, bottom composer, and right-aligned send action. Phase 04 adds a provider-independent backend engine and SSE writer behind an unmounted access boundary. The running production API still exposes only health endpoints.

Phase 05 adds a documented SenseNova adapter and a separately launched protected local inference path. The normal app and production API remain unchanged unless the local development flags are explicitly enabled. One authorized live request verified authentication, model access, and streaming for the international 6.8 Flash-Lite Preview configuration; thinking controls remain unverified. See [provider evidence](docs/SENSENOVA_EVIDENCE.md).
Two earlier separately authorized Gate B requests ended with `PROVIDER_AUTH_FAILED`. After the regional compatibility correction, one further authorized request using the international endpoint and 6.8 Flash-Lite Preview model streamed a real answer and completed. No provider usage event was received. This verifies access for that configuration, but the cause of the earlier 401s and exact thinking controls remain unverified; see the provider evidence record.

## Architecture and status

`apps/web` owns the interface and a typed `ChatService` boundary used by isolated fixtures and the opt-in protected local transport. `apps/api/src/modules/generation` contains the run lifecycle, request/provider validation, streaming engine, process-local safeguards, and SSE transport. It is not imported by production `AppModule`. PostgreSQL and Prisma remain configured without application tables. Phase 05 investigates documented SenseNova capabilities; later phases add persistence and identity. See [architecture](docs/ARCHITECTURE.md), [API design](docs/API_DESIGN.md), [security](docs/SECURITY.md), and the [approved roadmap](docs/ROADMAP.md).

## Prerequisites

Use Node.js 24 LTS, pnpm 12.29.0, Git, and Docker Desktop with Compose (WSL 2 on Windows). Quote the project path in shell commands because it contains a space. No SenseNova key is needed for the current app.

## Local setup and development

1. Copy `.env.example` to ignored `.env` and set a local PostgreSQL password. Copy `apps/api/.env.example` to ignored `apps/api/.env` and use the same password in `DATABASE_URL`. The web app requires no public environment variable.
2. Run `pnpm install --frozen-lockfile`.
3. Run `docker compose config --quiet`, then `docker compose up -d postgres` and `docker compose ps`. PostgreSQL 17.12 is exposed only on `127.0.0.1:55432` by default. Do not reset an existing volume casually.
4. Run `pnpm db:validate` and `pnpm db:generate`, then `pnpm dev`.

The web app is at `http://localhost:3000` and the API at `http://127.0.0.1:4000`. `GET /health/live` reports process liveness; `GET /health/ready` verifies a database query. The chat draft is ephemeral and is not saved to browser storage.

## Protected local inference setup — only after live-request approval

This path is for one developer on one device. It is disabled by default, binds only `127.0.0.1:4100`, and is absent from the normal API. Do not expose the port through a tunnel, proxy, or public network.

1. Copy `apps/api/.env.local-inference.example` to the ignored `apps/api/.env.local-inference`. Open the ignored file locally and replace the access-secret placeholder with a randomly generated value of at least 32 characters. Replace the API-key placeholder with your SenseNova key **manually in that file**; never paste it into a chat, command argument, browser developer console, or tracked file. Set `SENSENOVA_REGION=international` for a key issued at `platform.sensenova.ai`, or `SENSENOVA_REGION=mainland_china` for a key issued at `platform.sensenova.cn`. Set `SENSENOVA_MODEL=sensenova-6.8-flash-lite`. The older 6.7 identifier is rejected. The adapter derives the exact official HTTPS host from the region; no custom upstream URL is accepted. A documented model does not prove account entitlement.
2. Copy `apps/web/.env.local.example` to the ignored `apps/web/.env.local`. It contains only `NEXT_PUBLIC_ELFI_LOCAL_INFERENCE=true`, never a provider credential or access secret.
3. In separate PowerShell windows from the repository root, run `pnpm --filter @elfi-chat/api build`, then `pnpm --filter @elfi-chat/api start:local-inference`; run `pnpm --filter @elfi-chat/web exec next dev --hostname 127.0.0.1` for the web app.
4. Visit `http://127.0.0.1:3000`, enter the local access secret into the local unlock form, and use only the separately approved minimal live-test plan. Stop the local API process when finished.

The local access secret is exchanged for a 30-minute HttpOnly, SameSite=Strict cookie. The server applies exact-Origin and custom-header checks, one concurrent run, and five request admissions per hour. These process-local controls reset on restart; they are not production authentication or billing quotas. Stop aborts the local fetch and passes cancellation upstream but does not prove provider billing stopped. Conversation state is in memory and disappears on reload. The thinking selector remains hidden until an official parameter and accepted values are verified.

The protected local conversation shows a compact animated generation status in the active assistant message. Its monotonic timer measures submission to first non-empty response text, then freezes as real text streams. A separate total duration appears on completion; interruption and failure keep distinct states. Failed messages show a safe explanation beside the indicator; only allowlisted application error codes are displayed. This visual status does not measure provider reasoning or imply verified thinking controls. Reduced-motion preference disables the repeating lattice animation. The component is adapted from React Bits with its [license notice](docs/third-party/REACT_BITS_LICENSE.md); no UI package was added.

The region is required and is never inferred from the key. Do not send a key to both regions as a diagnostic. The two prior 401 results used the China host and retired 6.7 identifier; they do not establish whether region or model caused the failures. A later 1.1-second generation failure was intermittent, with no retained terminal code; subsequent real generation succeeded. Another live request requires separate approval.

## Quality checks

Run `pnpm peers:check`, `pnpm audit --prod`, `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm test:e2e`, and `pnpm test:e2e:local`. Both Playwright suites use installed Microsoft Edge, start a built web app, and capture ignored screenshots under `test-results/`. The standard suite checks theme, navigation, responsive reflow, browser errors, and an isolated populated transcript. The local suite uses a fixture server and never contacts SenseNova. Browser automation does not establish full WCAG 2.2 AA compliance; manual screen-reader and broader accessibility review remain open.

For built apps, use `pnpm --filter @elfi-chat/web start` and `pnpm --filter @elfi-chat/api start`. `pnpm format` applies Prettier. GitHub Actions is configured but requires a remote run to verify it in CI.

## Windows troubleshooting

If PowerShell refuses a `.ps1` shim, invoke the corresponding `.cmd`. If pnpm or Docker is absent from `PATH`, verify the installed executable and adjust only the current shell session. If Docker reports a missing `dockerDesktopLinuxEngine` pipe, start Docker Desktop and wait for its daemon. Do not put machine-specific paths in project configuration.

## Current limitations

There is no public live inference, authentication, saved conversation, billing, or verified thinking selector. The test-only providers and HTTP harness are not available in the normal app. The protected local path requires separate live-request approval before use. Local run, idempotency, concurrency, and request-window controls are process-local, reset on restart, and are not durable quotas or cost accounting. Provider-supported thinking controls remain a product requirement, but they will appear only after the exact SenseNova parameters and model capabilities are verified. Identity provider, deployment region, retention, subscriptions, user budgets, and reasoning-data policy remain deferred. Phase 06 requires separate approval.
