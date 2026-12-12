# ELFI CHAT controlled roadmap

Each phase starts only after explicit approval. Acceptance requires the listed artifacts, focused tests, and no failing quality gates. Commands below are planned commands after scripts exist.

## 00 — Product and architecture (completed)

Deliver planning documents and ADRs, repository inspection, verified provider evidence and gaps. Check: all required documents exist, no application scaffold/dependencies/credentials, unresolved questions identified. Verification: file inventory and content review; no build command applies.

## 01 — Workspace and design foundations (committed)

Dependency: Phase 00 approval, granted. Authentication and deployment decisions are deferred; they do not block the foundation. Verify exact stable compatible versions before installation. Create pnpm workspace, Next/Nest strict TS shells, PostgreSQL local Compose, env placeholder/validation, lint/format/test/build scripts, CI, and design tokens with desktop/mobile browser review. No live provider integration. Acceptance: clean `pnpm install --frozen-lockfile`, `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm db:validate`, `pnpm db:generate`, `pnpm build`; database and health verification; no secret in client bundle. Automated technical checks passed in Phase 01F. User manual review confirmed desktop, light and dark themes, mobile layout and Menu navigation, API liveness, and PostgreSQL health. Theme persistence, keyboard accessibility, system theme behavior, and browser console/hydration checks were carried into Phase 02 and verified by the Edge browser suite.

## 02 — Premium design system and visual identity (completed)

Dependency: Phase 01 foundation. Refine branding, semantic tokens, typography, responsive shell, appearance control, accessible desktop collapse and mobile drawer. Before acceptance, verify Phase 01 browser entry gates: theme persistence, system preference, keyboard accessibility, browser console, and hydration. Run all repository quality gates and inspect 1920, 1366, 768, 390, and 320px viewports. No backend feature changes or fake chat controls. This Phase 02 scope was explicitly authorized after the original roadmap was written.

Phase 02 browser results: Playwright in installed Edge passed theme persistence, system preference changes, mobile keyboard focus and Escape restoration, console/page error checks, desktop sidebar collapse, and reflow at all five specified widths. Light and dark desktop/mobile production screenshots were inspected. Full screen-reader and WCAG audit remain future release work; these automated results must not be described as full WCAG conformance.

## 03 — Identity and persistent conversations (requires separate authorization)

This sequence is a proposal pending separate approval. It follows the Phase 02 redesign authorization; it does not authorize implementation. Phase 03 should also carry the design refinements listed in `docs/DESIGN_SYSTEM.md` when the real chat workspace is introduced.

Dependency rationale: identity establishes a user boundary; authenticated ownership and session rules must precede durable conversation CRUD. The chat UI can be composed against stable contracts during that work, but sending and persistence require those owner-scoped APIs. Generation services then attach runs, quotas, and idempotency to persisted conversations. The SenseNova adapter is the final external boundary for streaming, after provider capabilities are verified. This order differs from a chat-interface-first plan because exposing a functional composer before ownership and run persistence would create misleading or unsafe behavior. The final implementation order still needs separate approval.

Dependency: Phase 02 acceptance and separate authorization. Implement session auth, owner-scoped CRUD/search, Prisma migrations, pagination, and branch-aware message schema. Acceptance: two-user IDOR tests, session/CSRF tests, migration round trip, search/pagination E2E. Verify `pnpm test:integration`, `pnpm test:e2e`, quality gates.

## 04 — SenseNova streaming core

Dependency: identity and persistent conversations plus confirmed model entitlement/documentation. Implement provider port/adapter, capability registry, stream parser, run state machine, cancellation, quotas, idempotency, usage, and secured SSE API. Acceptance: documented frames parse, partial failure persists honestly, no duplicate charge/run, cancel aborts locally, no API key in browser/logs; deterministic provider-stub E2E. Live smoke test only with separate authorization and key.

## 05 — Complete chat interactions

Dependency: 04. Implement polished responsive UI, Markdown/code, edit/regenerate, errors/recovery, search, theme, accessible mobile navigation. Thinking control only if provider documents exact mapping; otherwise absent. Acceptance: keyboard and WCAG audit, reduced-motion, stream navigation/recovery, mobile browser review, Playwright flows and quality gates.

## 06 — Production hardening and release

Dependency: 05 and operational decisions. Add observability, backup/restore drill, load tests, security review, secret rotation procedure, deployment/runbooks, SLOs from measured baseline. Acceptance: threat model reviewed, restore proven, capacity and budget limits tested, CI green, rollback plan exercised. Deploy only with explicit authorization.

## Future, evidence-driven

Other AI providers, Redis, multimodal, tool calling, subscriptions, and service extraction require documented capability, product demand, and separate ADRs.
