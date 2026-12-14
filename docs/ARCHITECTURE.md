# ELFI CHAT architecture

## Phase 05 Gate A: documented adapter and sealed local access

`SenseNovaAdapter` implements the existing `AIProvider` port using Node fetch and a bounded SSE parser. It translates documented SenseNova text deltas and actual usage into the provider-independent engine. It ignores provider reasoning output under the unresolved reasoning-data policy. The server requires an explicit `international` or `mainland_china` region and selects the corresponding fixed official HTTPS endpoint. The local catalog accepts only the currently documented `sensenova-6.8-flash-lite` preview candidate; no account entitlement or thinking-control field is assumed. See [provider evidence](SENSENOVA_EVIDENCE.md).

`local-main.ts` is a separate development-only composition, not an import of production `AppModule`. It binds a protected local HTTP server to loopback, composes the existing engine and admission controls, and serves only an authenticated local session, safe model metadata, and POST SSE runs. The normal API remains health-only. The web bundle enables the local bridge only with an explicit public build flag; no key or long-lived access secret is bundled. Chat state remains in React memory and is lost on reload. See [ADR 0006](adr/0006-protected-local-inference.md).

## Phase 04 generation core

`apps/api/src/modules/generation` contains a framework-free domain lifecycle, provider-independent application engine and validation, a bounded process-local admission adapter, and an HTTP SSE writer. The engine depends on `AIProvider`, `ModelCatalog`, `RunAdmission`, and an optional safe metadata observer. Phase 05 added a SenseNova adapter and documented preview-model candidate only to the separate protected local composition. The generation feature is deliberately **not imported into `AppModule`**. Production still exposes only health routes. Tests compose a fixture provider and a private local HTTP harness; neither is registered in the running API.

The application admits only trusted server-supplied principals and validated idempotency keys. It hashes validated text input and model ID for same-key conflict detection, but stores no prompt in the admission maps. The frontend `ChatService` remains disabled in normal use. The protected local service maps versioned SSE events into its existing `delta` and terminal UI events; browser and backend contracts do not import each other's framework code.

Current in-memory controls are process-local and reset on restart. They are not durable, distributed, owner-scoped billing controls, or a substitute for authentication. No application tables or migrations were added. PostgreSQL-backed reservations and recovery remain Phase 06 work; a publicly reachable inference route remains prohibited until a real access boundary exists.

Lifecycle: `pending → running → completed|failed|timed_out`; cancellation passes through `cancelling → cancelled`, including before provider invocation. The first terminal state wins; a completed run cannot become cancelled. The engine releases admission capacity at the terminal transition, including when a stream stalls or is never consumed. `shutdown()` cancels local sessions. A deadline aborts the local provider signal but cannot prove that the upstream provider stopped work or billing. The provider iterator is asked to close without blocking resource release. No automatic replay occurs after partial output.

Default limits, validated by `parseGenerationLimits`: 32 messages, 8,000 JavaScript string units per message, 32,000 aggregate UTF-8 input bytes, 4,000 units per provider delta, 120,000 output units, 10,000 provider events, four concurrent runs, and 20 request admissions per trusted principal per hour. Idempotency keys stay for ten minutes after terminal outcome, with 512 keys/principals per process. Overall deadline is 60 seconds; stall deadline is 15 seconds. SSE output uses a 64,000-byte buffer ceiling and a five-second backpressure wait. These are local engineering safeguards, not SenseNova token limits, account entitlements, billing quotas, or distributed guarantees. A rejected or failed admitted request still counts toward the local request window.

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
