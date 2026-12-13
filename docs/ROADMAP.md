# ELFI CHAT controlled roadmap

The product owner approved this implementation order. Do not reorder phases without explicit approval. Each phase starts only after separate authorization and must pass its stated quality gates.

## 00 — Planning and architecture (completed)

Product requirements, modular-monolith architecture, security baseline, provider evidence and gaps, design direction, and ADRs.

## 01 — Production-grade project foundation (completed)

pnpm workspace, strict Next.js/NestJS foundations, PostgreSQL/Prisma configuration, local Compose, environment validation, quality scripts, CI, and truthful health endpoints. Baseline: `6ef8648`.

## 02 — Premium design system and visual identity (completed)

ELFI brand, semantic light/dark tokens, responsive shell, theme persistence, keyboard drawer behavior, and browser tests. Baseline: `c0f8c42`. Manual screen-reader and broader WCAG audit remain open.

## 03 — Core chat interface (completed)

Build the real editable composer, honest empty chat, reusable transcript and message states, safe Markdown/code presentation, local chat state, typed future service boundary, conversation-focused shell, and isolated fixture tests. No production AI call, auth, or persistence. Acceptance: composer and keyboard behavior; unavailable-generation draft preservation; XSS/link tests; active transcript fixture; desktop/mobile screenshots; frozen install, peers, audit, format, lint, typecheck, tests, builds, Playwright, Prisma validation, Compose validation, web/API health. The thinking-level requirement remains, but no control appears without verified SenseNova parameters.

Approved after Phase 03R visual refinement. The empty workspace is a compact centered group; the active transcript scrolls above a bottom composer, with a right-aligned send action. Browser screenshots and automated checks were reviewed. Manual screen-reader, text-zoom, and physical mobile-keyboard review remain open; no comprehensive WCAG 2.2 AA claim is made.

## 04 — Backend application services and generation infrastructure (completed)

Define secured application use cases, run lifecycle, bounded streaming transport, cancellation, idempotency, quotas, and provider-independent ports. No publicly exposed unauthenticated inference endpoint. Acceptance: deterministic state-transition, concurrency, cancellation, quota and error-path tests. Phase 04 was separately authorized; Phase 05 requires separate authorization.

Implementation boundary: a provider-independent engine, validated text requests and provider events, run lifecycle, local admission, timeout and cancellation propagation, versioned SSE writer, and isolated test HTTP harness. The feature is not mounted in production; no model catalog entry or AI adapter is configured. Process-local controls are temporary and do not provide durable/distributed guarantees. Phase 05 still requires separate authorization.

The Phase 04 implementation and verification report was approved for a local Git checkpoint. The production API remains limited to health endpoints; approval of this phase does not authorize live provider integration or public inference.

## 05 — SenseNova integration and verified thinking controls

Implement a server-only adapter after official model entitlement, wire protocol, and capability verification. Map thinking controls only to documented parameters and values. No simulated reasoning levels. Acceptance: parser fixtures, stream/error/cancel tests, no key in client or logs; authorized live smoke test only. Requires separate authorization.

## 06 — Database and conversation persistence

Small reviewed migrations, durable conversations/messages/runs, branch-aware edits, search, pagination, and recovery. Keep unauthenticated generation unavailable; ownership policy must be designed before any user-visible data access. Acceptance: migration and transaction tests, backup/restore planning. Requires separate authorization.

## 07 — Authentication and authorization

Select an identity approach, secure sessions and CSRF, owner-scoped queries, and IDOR tests before multi-user access. Requires separate authorization and unresolved product decisions.

## 08 — Advanced chat features

Edit/regenerate, search/navigation refinement, Markdown interactions, model catalog, capability-driven controls, and robust stream recovery. Requires separate authorization.

## 09 — Security and scalability

Threat model, rate/quotas under load, observability, backups, rotation, graceful scaling, and accessibility review. Requires separate authorization.

## 10 — Testing and quality assurance

Cross-browser, screen-reader, WCAG, end-to-end, failure, load, and release-gate verification. Requires separate authorization.

## 11 — Production deployment

Platform and region decisions, secrets, rollout, rollback, restore drill, and operational handoff. Deploy only with explicit authorization.

## Dependency policy for the approved order

The interface can precede backend services through typed frontend contracts, isolated state, and test-only fixtures. Fixtures are never production services or public fake routes. Phase 04 may build secured generation infrastructure without publishing unauthenticated inference. Phase 05 adds the provider adapter behind that boundary. Phase 06 makes state durable; Phase 07 authorizes user-scoped access. Until authentication and ownership checks exist, do not expose sensitive persisted conversations or a live inference endpoint to public users. This sequence is an implementation order, not permission to weaken security.
