# ELFI CHAT architecture

[Phase 11B.3](PHASE11B3_SECURE_RELAY_AND_UPLOADS.md) adds an opt-in Node streaming relay, authenticated NestJS ingress, and durable bounded upload coordination. The Windows pilot continues using its loopback composition.

The public Next.js root renders the marketing page from static content and local media. The account-enabled composition reads only the existing public registration availability flag to decide the CTA. Account sessions and private data remain behind `/app` and the existing relay. The protected-local composition still mounts its isolated workspace at `/`. The standalone workspace preview route is explicitly gated for the browser fixture and excluded from indexing. See the [Phase 10.1 routing record](PHASE10_1_LANDING_PAGE.md).

The Phase 10 QA compositions start the built API and web code against disposable databases with a deterministic provider. The restore drill then uses a fresh executor on restored synthetic data. See [local verification and deployment boundaries](PHASE10_QUALITY_ASSURANCE.md).

Phase 09 places credential throttling behind the existing authentication boundary, with PostgreSQL as the shared counter authority. The authenticated data pool, bounded health pool, and dedicated executor connection have separate roles. Generation remains a single active executor per authenticated realm. See [the Phase 09 audit](PHASE09_SECURITY_SCALABILITY.md) and [ADR 0010](adr/0010-durable-auth-throttle.md).

Phase 08 retains one provider-independent generation engine and one server-owned capability catalog. Authenticated conversation operations, model preferences, and image access derive ownership from the existing account session. Provider request encoding stays inside the adapter. The protected-local development composition retains its separate principal, session, and execution realm.

Conversation search, export and edit-and-resend stay within the authenticated account and conversation boundaries. Search evaluates persisted title and message matches in PostgreSQL. Export serializes an owner-scoped consistent snapshot. Editing uses the existing generation engine, reasoning selection, assistant policy, persistence and SSE contract. An accepted edit creates a separate conversation and copies only earlier canonical turns. The transcript labels these inherited answers after restoration.

Conversation management extends the existing conversation repository and account controller. The workspace reconciles confirmed mutation results and invalidates in-flight history reads before accepting newer pages. Admission and deletion share a principal row lock. Generation stays outside the transaction and terminal persistence keeps its existing run and message relations.

Authenticated regeneration is an alternate request shape on the existing generation endpoint. It resolves the original user message from the latest settled attempt, rebuilds preceding context from saved completed turns, and uses the same engine, assistant policy, provider, SSE stream, and terminal persistence. Each retry appends a new assistant message and run using the existing turn relationship. A plain server-controlled sequence preserves every attempt. The transcript follows viewport and content changes through a scoped resize observer and retains reader position after following is suspended.

Phase 07 uses the account authority and authenticated execution realm described in [ADR 0008](adr/0008-authenticated-accounts.md). The historical protected-local architecture below remains a separate composition.

The protected local catalog describes allowed reasoning values and a default in provider-independent types. The generation engine resolves the effective value before admission. The persistence coordinator includes it in the durable intent fingerprint and writes it in the acceptance transaction. Only the SenseNova adapter translates the application value into provider fields. The international model has configurable reasoning under the owner-supplied contract. Other catalog entries can omit the capability.

The generation application owns the typed assistant behavior in `assistant-behavior.ts`. The engine prepends one `system` message at provider dispatch for every reasoning setting. The policy defaults to English and honors explicit requests for another language. The existing selection and order of owned history are preserved, including prior non-English responses. The instruction counts toward message and UTF-8 input limits, stays outside saved history, and does not change the client-intent fingerprint. Fixture tests verify the outgoing instruction. Language compliance is determined by the model and has not been live-verified for this policy.

## Phase 06 protected persistence

The approved four-model PostgreSQL schema is implemented in `apps/api/prisma`. `apps/api/src/modules/conversations` provides an application repository contract, a Prisma adapter, and a narrow generation-persistence coordinator. The protected local composition establishes a stable configured development principal, acquires an exclusive PostgreSQL advisory lock, reconciles prior nonterminal runs, and only then accepts requests. Production `AppModule` remains health-only. Short acceptance and terminal transactions surround, but never enclose, provider streaming. Server-side context comes from owned completed message pairs rather than browser-supplied history. See [database design](DATABASE_DESIGN.md) and [ADR 0007](adr/0007-protected-local-persistence.md).

## Phase 05 Gate A: documented adapter and sealed local access

`SenseNovaAdapter` implements the existing `AIProvider` port using Node fetch and a bounded SSE parser. It translates documented SenseNova text deltas and actual usage into the provider-independent engine. It ignores provider reasoning output under the unresolved reasoning-data policy. The server requires an explicit `international` or `mainland_china` region and selects the corresponding fixed official HTTPS endpoint. The local catalog accepts only the currently documented `sensenova-6.8-flash-lite` preview candidate; account entitlement for explicit reasoning options remains unverified. See [provider evidence](SENSENOVA_EVIDENCE.md).

`local-main.ts` is a separate development-only composition, not an import of production `AppModule`. It binds a protected local HTTP server to loopback, composes the existing engine and admission controls, and serves an authenticated local session, safe model metadata, owner-scoped conversation reads, and POST SSE runs. The normal API remains health-only. The web bundle enables the local bridge only with an explicit public build flag; no key or long-lived access secret is bundled. Draft and active stream state remain in React memory; completed history is restored from PostgreSQL. See [ADR 0006](adr/0006-protected-local-inference.md).

## Phase 04 generation core

`apps/api/src/modules/generation` contains a framework-free domain lifecycle, provider-independent application engine and validation, a bounded process-local admission adapter, and an HTTP SSE writer. The engine depends on `AIProvider`, `ModelCatalog`, `RunAdmission`, and an optional safe metadata observer. Phase 05 added a SenseNova adapter and documented preview-model candidate only to the separate protected local composition. The generation feature is deliberately **not imported into `AppModule`**. Production still exposes only health routes. Tests compose a fixture provider and a private local HTTP harness; neither is registered in the running API.

The application admits only trusted server-supplied principals and validated idempotency keys. It hashes validated text input and model ID for same-key conflict detection, but stores no prompt in the admission maps. The frontend `ChatService` remains disabled in normal use. The protected local service maps versioned SSE events into its existing `delta` and terminal UI events; browser and backend contracts do not import each other's framework code.

The original request-window quota and concurrency controls remain process-local and reset on restart. Phase 06 adds durable owner-scoped run records and idempotency uniqueness, but neither exactly-once upstream execution nor billing quotas. A publicly reachable inference route remains prohibited until a real authentication and authorization boundary exists.

The engine accepts a payload-free internal `progress` event alongside text and usage. The SenseNova adapter emits it for validated nonblank reasoning frames with no text or usage event. All accepted provider events count toward the event bound. Validated progress, usage and nonblank text refresh inactivity. The HTTP response headers, role-only frames and heartbeats do not refresh it. Only visible answer deltas reach the transcript and set first-answer timing. The overall deadline remains absolute. The protected local server emits a single timeout diagnostic with the run ID, provider ID, requested effort, outcome, elapsed time, timeout category, bounded event counts, and whether answer text arrived.

Lifecycle: `pending → running → completed|failed|timed_out`; cancellation passes through `cancelling → cancelled`, including before provider invocation. The first terminal state wins; a completed run cannot become cancelled. The engine releases admission capacity at the terminal transition, including when a stream stalls or is never consumed. `shutdown()` cancels local sessions. A deadline aborts the local provider signal but cannot prove that the upstream provider stopped work or billing. The provider iterator is asked to close without blocking resource release. No automatic replay occurs after partial output.

Default limits, validated by `parseGenerationLimits`: 32 messages, 8,000 JavaScript string units per message, 32,000 aggregate UTF-8 input bytes, 4,000 units per provider delta, 120,000 output units, 10,000 provider events, four concurrent runs, and 20 request admissions per trusted principal per hour. Idempotency keys stay for ten minutes after terminal outcome, with 512 keys/principals per process. The absolute generation deadline is 120 seconds and the upstream inactivity limit is 60 seconds. SSE output uses a 64,000-byte buffer ceiling and a five-second backpressure wait. These are local engineering safeguards, not SenseNova token limits, account entitlements, billing quotas, or distributed guarantees. The protected composition uses ten admissions per rolling hour with one simultaneous run. Failed or cancelled admissions count. Pre-admission rejections do not consume allowance. The same policy applies to every supported model, reasoning effort and generation path.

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

The protected local server atomically accepts a run and its two messages with owner-scoped idempotency and a per-conversation active-run constraint. It flushes bounded SSE deltas while retaining output in memory, then persists terminal status, content, and available usage before a successful terminal event. Phase 07 must add production session ownership before these routes can be mounted publicly. Upstream cancellation and billing effects remain unverified. No provider request is automatically replayed after a crash or partial output.

## Growth path

[Phase 11B.2](PHASE11B2_REQUEST_SCOPED_EXECUTION.md) adds an owner-accepted synthetic strategy that shares the generation engine and uses an atomic PostgreSQL slot for request-scoped capacity. The persistent pilot retains its existing strategy and nine-migration schema. Expired dispatch grants can retain global quarantine even after transcript archival. Hosted ingress, uploads and real-provider recovery remain separate gates.

[Phase 11B](PHASE11B_CONTEXT_AND_VERCEL.md) separates the bounded provider context from complete stored history and fork inheritance. PostgreSQL retrieves the newest canonical candidates, the application selects whole turns within model and transport limits, and the provider adapter supplies its actual completion allowance. Text-only models receive historical text without loading historical image bytes. New attachments still require a model that supports images. The existing coordinator still requires a persistent process and a direct PostgreSQL session.

The [Phase 11A policy record](PHASE11A_PRODUCTION_POLICIES.md) documents authenticated policy resolution, the canonical context limit and the recommended 11B window. The authenticated coordinator depends on a persistent process and a dedicated PostgreSQL session-level advisory lock. A request-driven Function or transaction-pooled connection needs explicit compatibility work before it can replace that boundary.

Use cursor pagination and indexes; start without Redis. Add Redis for distributed quotas/active-run coordination only when multiple API replicas make database-backed controls insufficient. Scale stateless API instances behind a proxy that supports long-lived streams; use DB pool limits, backpressure, idle/read timeouts, connection caps, graceful shutdown, readiness checks, metrics, request IDs, and backup/restore drills. Do not split services until measured load or team boundaries justify it.

## Repository boundaries

The current repository contains `apps/web`, `apps/api`, `docs`, and `docs/adr`. Keep Prisma schema/migrations under `apps/api`. Add a shared contracts package only when both processes genuinely consume the same browser-safe schemas or types; it must not import Nest, Prisma, Node secrets, or provider SDKs. Add `infra` only for actual deployment files.

Phase 08E uses provider-neutral ordered byte blocks alongside user text. The existing engine validates cumulative context bounds, and the SenseNova adapter alone serializes Base64 image blocks. The private image repository stores normalized bytes and associations behind PostgreSQL, leaving object storage replaceable. Completed canonical historical turns contribute images to follow-up context. Failed or cancelled conversation turns follow the existing canonical selection rules, while regeneration reuses the original target prompt and its images.

Phase 08E.1 extends the SenseNova catalog, executor and adapter together. A single authenticated executor, existing lease, and durable admission ledger cover both selectable models. The executor uses a shared timeout policy alongside shared context, cancellation, SSE and persistence. The adapter uses an allowlist and reconciles explicit model identifiers on provider stream frames. Fixture verification does not establish live account acceptance.
