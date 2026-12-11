# ELFI CHAT architecture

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

Atomically reserve a run and user message with a client idempotency key, ownership/version check, and per-conversation active-run constraint. Mark assistant message `streaming`; flush bounded SSE events. Provider adapter parses upstream `data:` frames, separates `reasoning` from `content`, ignores reasoning by policy, handles usage-only event and `[DONE]`. Persist final content and usage at completion; checkpoint partial content periodically so a crash leaves an honest interrupted draft. On abort, timeout, provider error, or shutdown, mark run terminal and release reservation. Client cancellation closes the request and signals the upstream abort controller; cancellation after a proxy disconnect needs a server-side cancel endpoint. Do not retry after any content was emitted. A pre-first-token transient failure may use one bounded jittered retry if the request is safe; default to no automatic replay until provider idempotency is known.

## Growth path

Use cursor pagination and indexes; start without Redis. Add Redis for distributed quotas/active-run coordination only when multiple API replicas make database-backed controls insufficient. Scale stateless API instances behind a proxy that supports long-lived streams; use DB pool limits, backpressure, idle/read timeouts, connection caps, graceful shutdown, readiness checks, metrics, request IDs, and backup/restore drills. Do not split services until measured load or team boundaries justify it.

## Planned repository

`apps/web`, `apps/api`, `packages/contracts` (browser-safe schemas/types only), `docs`, `docs/adr`, `infra` (only when actual deployment files exist). Keep Prisma schema/migrations under `apps/api`; avoid empty config packages. Shared package must have no imports from Nest, Prisma, Node secrets, or provider SDKs.
