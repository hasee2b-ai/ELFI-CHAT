# ELFI CHAT architecture

## Phase 03 frontend boundary

`apps/web/src/features/chat` owns the composer, transcript, message presentation, local draft, and transient generation state. `ChatService` is a typed frontend boundary that accepts text and emits provider-independent message events. The production shell passes no service: the composer remains editable, Send is disabled, and the draft is retained. Tests inject an isolated service fixture. No browser code imports Nest, Prisma, SenseNova credentials, or provider wire formats. Phase 04 can adapt the service to a secured API without replacing presentation components. Local state is ephemeral; no chat content is placed in local storage.

## Shape and dependency direction

One deployable Next.js web app and one deployable NestJS REST API, backed by PostgreSQL. The browser reaches only our API for AI work. Nest modules: identity, conversations, messages/runs, model catalog, usage/quota, and health. Each module owns its controller (presentation), use cases (application), entities/rules (domain), and adapters (infrastructure). Controllers validate and authorize; use cases enforce state changes; infrastructure implements DB and SenseNova access. Domain depends on neither Nest, Prisma, nor provider types. Avoid one interface per class; define ports for persistence, clock, and AI streaming only where a use case crosses an external boundary.

```text
Browser -> Next.js UI -> Nest REST/SSE -> application use cases -> domain
                           |                     |
                           |                     +-> port <- Prisma/PostgreSQL
                           +-> auth/session       +-> AI port <- SenseNova HTTP adapter
```

API owns session verification and resource ownership; Next may render the shell and proxy authenticated same-origin requests if needed. Server state uses request caching/invalidation in the UI; composer, sidebar, and in-progress stream state stay local. Avoid global state library until cross-view synchronization warrants it.

## Generation lifecycle

The future server must atomically reserve a run and user message with a client idempotency key, ownership/version check, and per-conversation active-run constraint. It should flush bounded SSE events and persist terminal status and usage. The SenseNova adapter's frame handling, reasoning data policy, and cancellation mapping require verified provider documentation before implementation. On abort, timeout, provider error, or shutdown, mark runs terminal and release reservations. Do not retry after any content was emitted. A pre-first-token retry must be bounded and proven safe against duplicate billing; default to no automatic replay until provider idempotency is known.

## Growth path

Use cursor pagination and indexes; start without Redis. Add Redis for distributed quotas/active-run coordination only when multiple API replicas make database-backed controls insufficient. Scale stateless API instances behind a proxy that supports long-lived streams; use DB pool limits, backpressure, idle/read timeouts, connection caps, graceful shutdown, readiness checks, metrics, request IDs, and backup/restore drills. Do not split services until measured load or team boundaries justify it.

## Repository boundaries

The current repository contains `apps/web`, `apps/api`, `docs`, and `docs/adr`. Keep Prisma schema/migrations under `apps/api`. Add a shared contracts package only when both processes genuinely consume the same browser-safe schemas or types; it must not import Nest, Prisma, Node secrets, or provider SDKs. Add `infra` only for actual deployment files.
