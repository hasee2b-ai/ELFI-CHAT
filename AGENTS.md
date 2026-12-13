# ELFI CHAT engineering instructions

Product name: ELFI CHAT. Technical identifier: `elfi-chat`; packages use `@elfi-chat`. Phase 04 is completed locally; Phase 05 and later require explicit approval. The repository is a pnpm workspace with `apps/web` and `apps/api`; PostgreSQL is configured in `compose.yaml`. Do not commit or push without authorization.

Phase 04 generation code lives under `apps/api/src/modules/generation` and is not registered in production `AppModule`. Keep test providers in test files, model catalogs empty until evidence is verified, and the frontend's Send action unavailable. Treat local idempotency, quotas, and concurrency as bounded process-local safeguards only. Never expose a generation route without a trusted server-side access boundary and ownership checks.

Phase 03 interface contract: keep drafts and ephemeral generation state local to `features/chat`, inject `ChatService` only in isolated tests until secured backend services exist, and never show fixture assistant messages or a fake model/thinking control in the normal application. Do not persist chat text in local storage or expose unauthenticated live inference. Preserve the product-owner-approved order in `docs/ROADMAP.md`.

Phase 01 manual review confirmed desktop, light/dark themes, mobile layout and Menu navigation, API liveness, and PostgreSQL health. Phase 02 Playwright checks verified theme persistence, system preference, mobile keyboard drawer behavior, console/page errors, and reflow at five widths. Continue manual accessibility and visual review; automated browser checks alone do not establish WCAG compliance.

Phase 02 design work: use semantic CSS tokens from `apps/web/src/app/globals.css`, preserve the ELFI mark and warm neutral/copper identity, keep interface text in the system sans and editorial display type limited to headings. Keep 44px control targets, visible focus, reduced motion, and honest empty states. Run `pnpm test:e2e` for appearance, navigation, console, and responsive browser checks; review screenshots and keyboard behavior manually before claiming WCAG compliance.

Use Node.js 24 LTS and pnpm 12.29.0. Run `pnpm install --frozen-lockfile`, `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm db:validate`, `pnpm db:generate`, and `pnpm build` before declaring Phase 01 complete. Use `pnpm dev` for both apps after local `.env` files and PostgreSQL are prepared. Keep one root lockfile and exact package versions; review registry peers before updating.

Read `docs/PRODUCT_REQUIREMENTS.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, and relevant ADRs before implementation. Work only within the approved roadmap phase. Preserve user changes.

Build a modular monolith. Dependencies point from presentation/infrastructure into application/domain; domain imports no framework, ORM, or provider SDK. Keep modules cohesive; add interfaces only at actual external boundaries. Never expose server secrets or server-only packages to the web build.

Use strict TypeScript; avoid `any`, unchecked assertions, silent catches, and lint suppression. Validate every external input and provider response. Treat user and AI text as untrusted. Apply ownership checks on every conversation resource. Do not infer SenseNova parameters or model capabilities; update the capability registry only from documented or verified evidence. A thinking selector must be hidden when there is no verified control parameter.

Use small, reviewable migrations and document operational impact. Add focused tests for authorization, stream lifecycle, idempotency, quota accounting, and provider parsing. Run lint, typecheck, relevant tests, and build before claiming a phase complete; do not weaken a failing gate. Keep dependencies pinned through a lockfile and review security advisories.

Prefer descriptive names, explicit error types, and stable API contracts. Use conventional commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`). Do not log prompts, completions, tokens, credentials, cookies, or raw upstream errors. Update docs and ADRs when decisions change.
