# ELFI CHAT engineering instructions

Phase 11B.3 remote ingress requires a server-only relay credential and keeps user sessions and ownership independently enforced. Use the disposable upload profiles to exercise the remote topology and the two pending migrations. Keep both migrations pending on the Windows pilot and keep hosted identity trust disabled until its provenance is verified.

Phase 11B.2 request-scoped execution is synthetic-only. Use its disposable PostgreSQL profiles and sealed local provider. Keep the persistent Windows pilot on its existing migration count until a separate developer database upgrade is approved. Never release uncertain dispatch based on lease expiry alone.

Phase 09 account credential throttles use PostgreSQL across restarts and instances. Leave forwarded client address headers untrusted until a reviewed ingress exists. Keep production registration and paid inference disabled. Run performance checks on disposable synthetic databases.

Phase 07 account routes are opt-in. NestJS is the session authority. Derive private request ownership from a live account session. Keep the protected-local cookie, development principal, execution lock, and recovery partition separate. Use disposable PostgreSQL and deterministic providers for authentication tests.

Product name: ELFI CHAT. Technical identifier: `elfi-chat`; packages use `@elfi-chat`. Phase 07 Gate B implementation is authorized. Every live provider request requires separate approval. The repository is a pnpm workspace with `apps/web` and `apps/api`; PostgreSQL is configured in `compose.yaml`. Do not commit or push without authorization.

Phase 04 generation code lives under `apps/api/src/modules/generation`. Keep fixture providers in test files or disposable fixture compositions. Keep the account catalog empty unless the authenticated executor is available and the session account is entitled. The separately configured local catalog may expose only a documented candidate. Never expose a generation route without a trusted server-side access boundary and ownership checks.

Phase 05 local inference runs only through the separate loopback composition and short-lived protected local session. The normal production API remains health-only. Never put provider keys or local access secrets in browser bundles; do not run live inference without separate request authorization. Expose reasoning options only through documented model and region capabilities. The international 6.8 Flash-Lite wire mapping is fixture-verified. The owner confirmed all five options on the configured international account. New live requests still require separate authorization.

The protected local SenseNova adapter requires an explicit server-side `SENSENOVA_REGION` matching the key-issuing platform (`international` or `mainland_china`), and accepts only the documented 6.8 Flash-Lite preview candidate. Never infer a key's region, send one key to both regions, accept client-controlled upstream URLs, or revive the retired 6.7 identifier without new official evidence.

Phase 03 interface contract: keep drafts and ephemeral generation state local to `features/chat`. The normal app passes no `ChatService`; only isolated tests and the protected local composition provide one. Never show fixture assistant messages or a fake model/thinking control in the normal application. Do not persist chat text in local storage or expose unauthenticated live inference. Preserve the product-owner-approved order in `docs/ROADMAP.md`.

Phase 01 manual review confirmed desktop, light/dark themes, mobile layout and Menu navigation, API liveness, and PostgreSQL health. Phase 02 Playwright checks verified theme persistence, system preference, mobile keyboard drawer behavior, console/page errors, and reflow at five widths. Continue manual accessibility and visual review; automated browser checks alone do not establish WCAG compliance.

Phase 02 design work: use semantic CSS tokens from `apps/web/src/app/globals.css`, preserve the ELFI mark and warm neutral/copper identity, keep interface text in the system sans and editorial display type limited to headings. Keep 44px control targets, visible focus, reduced motion, and honest empty states. Run `pnpm test:e2e` for the normal app and `pnpm test:e2e:local` for the fixture-only opt-in browser flow; review screenshots and keyboard behavior manually before claiming WCAG compliance.

The assistant generation indicator is a message-local status view. Measure submission, first answer text, and terminal duration with `performance.now()`; never call the waiting interval provider reasoning time. Keep elapsed updates inside the loader DOM, stop them on first text or terminal outcome, and preserve reduced-motion behavior. The React Bits adaptation is covered by `docs/third-party/REACT_BITS_LICENSE.md`.

Keep streamed failure explanations adjacent to the failed assistant message. Map only allowlisted application error codes to safe text; never echo unknown codes or raw provider responses. The intermittent historical failure has no confirmed root cause.

Phase 06 protected local persistence uses the stable server-configured `LOCAL_PRINCIPAL_ID`; never trust a browser owner ID. Keep private conversation routes out of production `AppModule`. Review migration SQL before applying it; run `pnpm test:db` only against a loopback PostgreSQL server, where it creates and drops its own disposable database. The dedicated PostgreSQL advisory-lock session guards startup recovery and local run admission. Keep streaming provider calls outside database transactions. Preserve the distinction between durable terminal results and uncheckpointed streamed text that a crash can lose. Phase 07 must replace the local session with real authenticated identity before public private-conversation access.

Use Node.js 24 LTS and pnpm 12.29.0. Run `pnpm install --frozen-lockfile`, `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm db:validate`, `pnpm db:generate`, and `pnpm build` before declaring Phase 01 complete. Use `pnpm dev` for both apps after local `.env` files and PostgreSQL are prepared. Keep one root lockfile and exact package versions; review registry peers before updating.

Read `docs/PRODUCT_REQUIREMENTS.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, and relevant ADRs before implementation. Work only within the approved roadmap phase. Preserve user changes.

Build a modular monolith. Dependencies point from presentation/infrastructure into application/domain; domain imports no framework, ORM, or provider SDK. Keep modules cohesive; add interfaces only at actual external boundaries. Never expose server secrets or server-only packages to the web build.

Use strict TypeScript; avoid `any`, unchecked assertions, silent catches, and lint suppression. Validate every external input and provider response. Treat user and AI text as untrusted. Apply ownership checks on every conversation resource. Do not infer SenseNova parameters or model capabilities; update the capability registry only from documented or verified evidence. A thinking selector must be hidden when there is no verified control parameter.

Use small, reviewable migrations and document operational impact. Add focused tests for authorization, stream lifecycle, idempotency, quota accounting, and provider parsing. Run lint, typecheck, relevant tests, and build before claiming a phase complete; do not weaken a failing gate. Keep dependencies pinned through a lockfile and review security advisories.

Prefer descriptive names, explicit error types, and stable API contracts. Use conventional commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`). Do not log prompts, completions, tokens, credentials, cookies, or raw upstream errors. Update docs and ADRs when decisions change.
