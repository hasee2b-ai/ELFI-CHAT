# ELFI CHAT

Phase 11B.3 adds local synthetic verification of authenticated remote ingress, same-origin streaming, and bounded private uploads. The existing pilot keeps nine applied migrations. See the [relay and upload record](docs/PHASE11B3_SECURE_RELAY_AND_UPLOADS.md).

Phase 10 verifies the local release candidate through authenticated browser, accessibility, migration, and synthetic restore and load checks. The owner accepted it, including the workspace refresh correction. See the [Phase 10 QA record](docs/PHASE10_QUALITY_ASSURANCE.md).

Phase 10.1 adds the public homepage at `/`, a shared split-screen account layout, and a borderless workspace with an account footer and a fully collapsible desktop sidebar. In the account composition, `/login` signs users in and `/app` opens their protected workspace. Registration remains conditional on the existing server policy. See the [Phase 10.1 audit record](docs/PHASE10_1_LANDING_PAGE.md).

Phase 09 is complete and owner-accepted. It strengthens credential rate limiting, production configuration, database maintenance and executor shutdown. Read the [security and scalability audit](docs/PHASE09_SECURITY_SCALABILITY.md) before configuring ingress.

The opt-in Phase 07 account workspace uses a PostgreSQL-backed NestJS session. Follow the [Windows startup and manual acceptance guide](docs/PHASE07_OPERATIONS.md).

Phase 08 is complete and owner-accepted for the restricted loopback pilot. The authenticated workspace supports response copying and regeneration, conversation management, full-history search, edit-and-resend forks, text export, private image attachments, and mixed-model conversations. The desktop and mobile interface includes keyboard-operable controls, a compact search dialog, and independent workspace scrolling. Flash Lite is the initial default and supports images. Flash 6.9 requires explicit pilot activation and is temporarily text-only in ELFI CHAT pending multimodal verification. See the [roadmap](docs/ROADMAP.md#08--advanced-chat-features) and [provider evidence](docs/SENSENOVA_EVIDENCE.md#phase-08-acceptance-boundary).

ELFI CHAT is an AI conversation workspace under phased development. The public page uses clearly labeled synthetic interface previews. The authenticated workspace has a responsive layout, editable multiline composer, and safe Markdown and code presentation. Public inference remains unavailable. The default NestJS composition provides liveness and PostgreSQL-backed readiness.

Phase 03 is approved and includes the centered empty conversation composition, separate scrollable active transcript, bottom composer, and right-aligned send action. Phase 04 adds a provider-independent backend engine and SSE writer behind an unmounted access boundary. The running production API still exposes only health endpoints.

Phase 05 adds a documented SenseNova adapter and a separately launched protected local inference path. Phase 06 adds durable, owner-scoped PostgreSQL conversations to that protected path. The normal public-facing app and production API remain closed to private conversations and inference. One authorized live request verified authentication, model access, and streaming for the international 6.8 Flash-Lite Preview configuration; no paid request was made for Phase 06. See [provider evidence](docs/SENSENOVA_EVIDENCE.md).
Two earlier separately authorized Gate B requests ended with `PROVIDER_AUTH_FAILED`. After the regional compatibility correction, one further authorized request using the international endpoint and 6.8 Flash-Lite Preview model streamed a real answer and completed. No provider usage event was received. This verifies access for that configuration, but the cause of the earlier 401s remains unverified. The owner subsequently confirmed all five explicit reasoning options on the configured international account; see the provider evidence record.

## Architecture and status

Phase 11B.2 adds an owner-accepted request-scoped strategy for disposable PostgreSQL and synthetic providers. The Windows pilot uses its existing persistent strategy and remains at nine applied migrations. Use the isolated profiles in the [Phase 11B.2 record](docs/PHASE11B2_REQUEST_SCOPED_EXECUTION.md) to exercise the tenth migration.

`apps/web` owns the interface and a typed `ChatService` boundary used by isolated fixtures and the opt-in protected local transport. `apps/api/src/modules/generation` keeps the provider-independent runtime lifecycle; `apps/api/src/modules/conversations` owns durable persistence through an application repository boundary and a Prisma/PostgreSQL adapter. Neither feature is imported by production `AppModule`. See [database design](docs/DATABASE_DESIGN.md), [architecture](docs/ARCHITECTURE.md), [API design](docs/API_DESIGN.md), [security](docs/SECURITY.md), and the [approved roadmap](docs/ROADMAP.md).

## Prerequisites

Use Node.js 24 LTS, pnpm 12.29.0, Git, and Docker Desktop with Compose (WSL 2 on Windows). Quote the project path in shell commands because it contains a space. No SenseNova key is needed for the current app.

## Local setup and development

1. Copy `.env.example` to ignored `.env` and set a local PostgreSQL password. Copy `apps/api/.env.example` to ignored `apps/api/.env` and use the same password in `DATABASE_URL`. The web app requires no public environment variable.
2. Run `pnpm install --frozen-lockfile`.
3. Run `docker compose config --quiet`, then `docker compose up -d postgres` and `docker compose ps`. PostgreSQL 17.12 is exposed only on `127.0.0.1:55432` by default. Do not reset an existing volume casually.
4. Review the migrations and run `pnpm db:validate` and `pnpm db:generate`. For a fresh disposable database, apply the migrations with `pnpm --filter @elfi-chat/api exec prisma migrate deploy` and verify with `pnpm --filter @elfi-chat/api exec prisma migrate status`. For the existing Windows pilot, use its approved launcher and leave the request-execution and upload-session migrations pending.

For Phase 08E, see the [private image storage decision](docs/adr/0009-private-image-storage.md) and the [fixture and live verification boundaries](docs/TESTING_STRATEGY.md#phase-08e-fixtures). Use synthetic images in fixtures. A live image submission requires separate approval and consumes a normal admission.

The web app is at `http://localhost:3000` and the API at `http://127.0.0.1:4000`. `GET /health/live` reports process liveness; `GET /health/ready` verifies a database query. The chat draft is ephemeral and is not saved to browser storage.

## Protected local inference setup — only after live-request approval

This path is for one developer on one device. It is disabled by default, binds only `127.0.0.1:4100`, and is absent from the normal API. Do not expose the port through a tunnel, proxy, or public network.

1. Copy `apps/api/.env.local-inference.example` to the ignored `apps/api/.env.local-inference`. Open the ignored file locally and replace the access-secret placeholder with a randomly generated value of at least 32 characters. Generate a UUID once with `node -e "console.log(crypto.randomUUID())"` and set `LOCAL_PRINCIPAL_ID` to that value **in the ignored file**; keep it stable across restarts. It is an ownership identifier, not a credential. Changing it changes which locally owned conversations are accessible. The local process reads `DATABASE_URL` from the ignored `apps/api/.env`. Replace the API-key placeholder with your SenseNova key **manually in the ignored file**; never paste it into a chat, command argument, browser developer console, or tracked file. Set `SENSENOVA_REGION=international` for a key issued at `platform.sensenova.ai`, or `SENSENOVA_REGION=mainland_china` for a key issued at `platform.sensenova.cn`. Set `SENSENOVA_MODEL=sensenova-6.8-flash-lite`. The older 6.7 identifier is rejected. The adapter derives the exact official HTTPS host from the region; no custom upstream URL is accepted. A documented model does not prove account entitlement.
2. Copy `apps/web/.env.local.example` to the ignored `apps/web/.env.local`. It contains only `NEXT_PUBLIC_ELFI_LOCAL_INFERENCE=true`, never a provider credential or access secret.
3. In separate PowerShell windows from the repository root, run `pnpm --filter @elfi-chat/api build`, then `pnpm --filter @elfi-chat/api start:local-inference`; run `pnpm --filter @elfi-chat/web exec next dev --hostname 127.0.0.1` for the web app.
4. Visit `http://127.0.0.1:3000`, enter the local access secret into the local unlock form, and use only the separately approved minimal live-test plan. Stop the local API process when finished.

The local access secret is exchanged for a 30-minute HttpOnly, SameSite=Strict cookie. The server applies exact-Origin and custom-header checks, one concurrent run, and ten request admissions per rolling hour per local principal. These process-local controls reset on restart; they are not production authentication or billing quotas. PostgreSQL stores owned conversations, ordered messages, terminal runs, and actual usage when supplied; the sidebar and transcript restore after reload and session unlock. New chat creates no database row until generation is accepted. Stop aborts the local fetch and passes cancellation upstream but does not prove provider billing stopped. The international model offers Instant, Low, Medium, High, and Max. High is the initial default. A selection applies to the next submission and is kept in workspace memory. Existing run history keeps its original metadata.

The protected local conversation shows a compact animated generation status in the active assistant message. Its monotonic timer measures submission to first non-empty response text, then freezes as real text streams. A separate total duration appears on completion; interruption and failure keep distinct states. Failed messages show a safe explanation beside the indicator; only allowlisted application error codes are displayed. This visual status does not measure provider reasoning or imply verified thinking controls. Reduced-motion preference disables the repeating lattice animation. The component is adapted from React Bits with its [license notice](docs/third-party/REACT_BITS_LICENSE.md); no UI package was added.

The region is required and is never inferred from the key. Do not send a key to both regions as a diagnostic. The two prior 401 results used the China host and retired 6.7 identifier; they do not establish whether region or model caused the failures. A later 1.1-second generation failure was intermittent, with no retained terminal code; subsequent real generation succeeded. Another live request requires separate approval.

## Quality checks

Run `pnpm peers:check`, `pnpm audit --prod`, `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:db`, `pnpm build`, `pnpm test:e2e`, and `pnpm test:e2e:local`. `pnpm test:db` requires local PostgreSQL and creates and removes its own disposable database; it never resets the developer database. Both Playwright suites use installed Microsoft Edge and capture ignored screenshots under `test-results/`. The protected-local fixture suite verifies history and reload without SenseNova requests. Browser automation does not establish full WCAG 2.2 AA compliance; manual screen-reader and broader accessibility review remain open.

For built apps, use `pnpm --filter @elfi-chat/web start` and `pnpm --filter @elfi-chat/api start`. `pnpm format` applies Prettier. GitHub Actions is configured but requires a remote run to verify it in CI.

## Windows troubleshooting

If PowerShell refuses a `.ps1` shim, invoke the corresponding `.cmd`. If pnpm or Docker is absent from `PATH`, verify the installed executable and adjust only the current shell session. If Docker reports a missing `dockerDesktopLinuxEngine` pipe, start Docker Desktop and wait for its daemon. Do not put machine-specific paths in project configuration.

## Current limitations

There is no public private-conversation access, production authentication, or billing. The test-only providers and HTTP harness are unavailable in the normal app. Protected local history is durable, but the local session and quota/concurrency controls remain process-local; a crash before terminal persistence may lose uncheckpointed assistant text. No provider call is retried after restart. The reasoning control is implemented from owner-supplied international documentation and tested with fixtures. Account acceptance of explicit reasoning levels remains open. Identity provider, deployment region, retention, subscriptions, user budgets, and reasoning-data policy remain deferred.
