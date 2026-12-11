# ELFI CHAT controlled roadmap

Each phase starts only after explicit approval. Acceptance requires the listed artifacts, focused tests, and no failing quality gates. Commands below are planned commands after scripts exist.

## 00 — Product and architecture (completed)

Deliver planning documents and ADRs, repository inspection, verified provider evidence and gaps. Check: all required documents exist, no application scaffold/dependencies/credentials, unresolved questions identified. Verification: file inventory and content review; no build command applies.

## 01 — Workspace and design foundations (in progress)

Dependency: Phase 00 approval, granted. Authentication and deployment decisions are deferred; they do not block the foundation. Verify exact stable compatible versions before installation. Create pnpm workspace, Next/Nest strict TS shells, PostgreSQL local Compose, env placeholder/validation, lint/format/test/build scripts, CI, and design tokens with desktop/mobile browser review. No live provider integration. Acceptance: clean `pnpm install --frozen-lockfile`, `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm db:validate`, `pnpm db:generate`, `pnpm build`; database and health verification; no secret in client bundle. Automated technical checks passed in Phase 01F. User manual review confirmed desktop, light and dark themes, mobile layout and Menu navigation, API liveness, and PostgreSQL health. Theme persistence, keyboard accessibility, system theme behavior, and browser console/hydration checks are unverified and mandatory Phase 02 entry gates.

## 02 — Identity and persistent conversations

Dependency: 01. Implement session auth, owner-scoped CRUD/search, Prisma migrations, pagination, and branch-aware message schema. Acceptance: two-user IDOR tests, session/CSRF tests, migration round trip, search/pagination E2E. Verify `pnpm test:integration`, `pnpm test:e2e`, quality gates.

## 03 — SenseNova streaming core

Dependency: 02 and confirmed model entitlement/documentation. Implement provider port/adapter, capability registry, stream parser, run state machine, cancellation, quotas, idempotency, usage, and secured SSE API. Acceptance: documented frames parse, partial failure persists honestly, no duplicate charge/run, cancel aborts locally, no API key in browser/logs; deterministic provider-stub E2E. Live smoke test only with separate authorization and key.

## 04 — Complete chat interactions

Dependency: 03. Implement polished responsive UI, Markdown/code, edit/regenerate, errors/recovery, search, theme, accessible mobile navigation. Thinking control only if provider documents exact mapping; otherwise absent. Acceptance: keyboard and WCAG audit, reduced-motion, stream navigation/recovery, mobile browser review, Playwright flows and quality gates.

## 05 — Production hardening and release

Dependency: 04 and operational decisions. Add observability, backup/restore drill, load tests, security review, secret rotation procedure, deployment/runbooks, SLOs from measured baseline. Acceptance: threat model reviewed, restore proven, capacity and budget limits tested, CI green, rollback plan exercised. Deploy only with explicit authorization.

## Future, evidence-driven

Other AI providers, Redis, multimodal, tool calling, subscriptions, and service extraction require documented capability, product demand, and separate ADRs.
