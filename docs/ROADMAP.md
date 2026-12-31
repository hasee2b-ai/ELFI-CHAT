# ELFI CHAT controlled roadmap

The product owner accepted Phase 07 authentication and the restricted loopback pilot, followed by Phase 08A through Phase 08F. The Phase 08 closure audit and local Git checkpoint are authorized. The original Phase 00–11 sequence remains authoritative.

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

Define secured application use cases, run lifecycle, bounded streaming transport, cancellation, idempotency, quotas, and provider-independent ports. No publicly exposed unauthenticated inference endpoint. Acceptance: deterministic state-transition, concurrency, cancellation, quota and error-path tests. Both Phase 04 and Phase 05 received separate authorization.

Phase 04 checkpoint boundary: a provider-independent engine, validated text requests and provider events, run lifecycle, local admission, timeout and cancellation propagation, versioned SSE writer, and isolated test HTTP harness. At that checkpoint the feature was not mounted in production, and no model catalog entry or AI adapter was configured. Process-local controls are temporary and do not provide durable/distributed guarantees.

The Phase 04 implementation and verification report was approved for a local Git checkpoint. The production API remains limited to health endpoints; approval of this phase does not authorize live provider integration or public inference.

## 05 — SenseNova integration and verified thinking controls (complete)

Implement a server-only adapter after official model entitlement, wire protocol, and capability verification. Map thinking controls only to documented parameters and values. No simulated reasoning levels. Acceptance: parser fixtures, stream/error/cancel tests, no key in client or logs; authorized live smoke test only. The phase was separately authorized; live provider requests still require distinct approval.

Phase 05 was authorized. Gate A implements the documented provider transport and protected local composition. Two earlier separately authorized Gate B requests returned `PROVIDER_AUTH_FAILED` without text or usage. After the owner confirmed an international-platform key and configured 6.8 Flash-Lite Preview, one further authorized short live request delivered incremental text and `run.completed`; no provider usage event was received. Authentication and model access are verified for this configuration. The owner later supplied additional parameter documentation; the completion checkpoint implements genuine thinking controls with deterministic fixtures and owner-confirmed manual live use on the configured international account. Further live requests require separate approval. The Phase 00–11 order is unchanged; see [provider evidence](SENSENOVA_EVIDENCE.md).

The provider compatibility correction requires an explicit account region, selects the matching official endpoint, and retires the former 6.7 Flash-Lite identifier in favor of documented 6.8 Flash Lite Preview. The owner confirmed the international region, and an authorized live request verified authentication, model access, incremental text, and completion for that configuration. Provider usage was absent from that request. The animated generation indicator measures time to first answer text, not provider reasoning. A later 1.1-second failure was intermittent and has no confirmed terminal code or root cause; subsequent generation succeeded. Safe inline errors now retain allowlisted application codes for future diagnosis. Upstream cancellation remains open. Later work added durable state and fixture-verified reasoning controls.

## 06 — Database and conversation persistence (Gate B implemented; protected-local startup verified)

The owner approved Gate A's four-model design and authorized Gate B. Gate B adds one reviewed additive Prisma migration, a stable protected-local principal, owner-scoped conversations and messages, durable runs and nullable usage, bounded pagination, terminal persistence, and single-process advisory-lock recovery. The protected local frontend restores saved history after session unlock; the normal production API remains health-only. User-visible editing, search, deletion, image input, and branches remain later work. Acceptance requires migration and isolated PostgreSQL tests, existing quality gates, protected fixture browser checks, and a security review. The initial schema contains no speculative branch or multimodal columns.

The initial migration was applied first to an isolated database and then to the previously empty developer application schema without reset. Operational verification confirmed the current migration, the configured local principal, the exclusive PostgreSQL lock, rejection of a competing startup, and an authenticated history response from the running protected-local service. The owner confirmed that a real conversation persisted and restored after refresh. The viewport and transcript corrections were verified in the running development app against saved history and in browser fixtures containing restored timing data. Broader accessibility review and physical mobile keyboard testing remain open.

The separately authorized Phase 05 completion checkpoint implements the reasoning wire mapping and UI after Phase 06. The product owner confirmed successful manual testing of all five options on the configured international account. See [provider evidence](SENSENOVA_EVIDENCE.md).

## 07 — Authentication and authorization (owner accepted)

PostgreSQL-backed opaque sessions, Argon2id credentials, same-origin CSRF protections, owner-scoped conversations and generation, and a restricted authenticated inference pilot. Owner-reported live acceptance is separate from deterministic automated coverage. Public registration and production inference remain disabled by default. See the [operational limits](PHASE07_OPERATIONS.md).

## 08 — Advanced chat features

- **08A — Assistant response actions** (owner accepted). Copy the canonical Markdown of completed responses and retained interrupted or failed answers.
- **08B — Advanced chat experience** (owner accepted). Transcript following, scroll to bottom, and authenticated latest-response regeneration.
- **08C — Conversation management** (owner accepted). Authenticated pinning, renaming and permanent deletion.
- **08D — Advanced conversation interactions** (owner accepted). Conversation search, non-destructive edit-and-resend, and Markdown and plain-text export. A full branch tree and response-version navigation remain outside this checkpoint.
- **08E — Secure multimodal image input** (owner accepted). SenseNova image input, private attachments, previews, drag-and-drop, and clipboard paste. The owner verified live image analysis on Flash-Lite after the timeout correction.
- **08E.1 — Multi-model integration** (owner accepted with documented limitation). Retain Flash-Lite and add pilot-gated Flash, model preferences, model-specific reasoning, durable attribution, and optional usage subsets. Live Flash verification requires separate approval.
- **08F — Integration and refinement** (owner accepted). Refined appearance, composer, transcript, attachment previews, menus, dialogs, search, and scrollbars.
- **08G — Final audit and Git checkpoint** (local verification complete). Verified the full migration chain, security boundaries, and 281 distinct automated tests. Flash 6.9 application image reliability remains open. Before production launch, demonstrate reliability or explicitly restrict the production capability. See the [acceptance evidence](SENSENOVA_EVIDENCE.md#phase-08-acceptance-boundary).

Previously listed Markdown, model catalog, capability-driven controls, stream recovery, and tool integrations remain subject to separate review and authorization.

## 09 — Security and scalability

Threat model, rate/quotas under load, observability, backups, rotation, graceful scaling, and accessibility review. Phase 09 is complete and owner-accepted following the final local verification. See the [security and scalability audit](PHASE09_SECURITY_SCALABILITY.md). Public ingress, account recovery, wider QA and deployment remain separate gates.

## 10 — Testing and quality assurance

Cross-browser, screen-reader, WCAG, end-to-end, failure, load, and release-gate verification. The owner accepted the locally verified release candidate and authenticated workspace refresh correction. See the [Phase 10 QA evidence](PHASE10_QUALITY_ASSURANCE.md) for the remaining deployment and manual verification gates.

### 10.1 — Public landing page and product experience

The owner approved the public homepage, the 10.1A visual refinement, and the final workspace changes for this checkpoint. The landing page introduces the workspace through original examples and preserves sign-in, closed enrollment, and the separate protected-local composition. The workspace refinements include the temporary Flash 6.9 text-only application policy, contextual composer feedback, the account footer, and complete desktop sidebar collapse. See the [Phase 10.1 design and verification record](PHASE10_1_LANDING_PAGE.md).

#### 10.1B — Authentication appearance refinement

The owner approved the shared split-screen layout for the existing sign-in and registration routes. It extends the public violet and warm-neutral palette. Registration availability and authentication behavior retain their existing server contracts.

## 11 — Production deployment

Platform and region decisions, secrets, rollout, rollback, restore drill, and operational handoff. Deploy only with explicit authorization.

The owner selected Next.js and request-scoped NestJS on Vercel Hobby, Neon Free PostgreSQL, and the SenseNova international API. The $0 recurring infrastructure target depends on eligibility, compatibility and measured usage. A persistent NestJS host remains the fallback. The deployment sequence is:

- **11A — Temporary development restrictions and production resource policies.** Review hourly and daily admission limits, pilot overrides, output-token caps, concurrency, pilot account entitlements, enrollment restrictions, development flags, and loopback-only execution. Retain security, abuse prevention, and provider cost protections when defining approved production limits.
- **11B — Conversational context management and Vercel compatibility.** Retain up to fifteen recent complete turns within the token-aware request window while preserving stored history. Assess Next.js monorepo deployment, NestJS hosting, the persistent generation executor and recovery, hosted PostgreSQL connection management and session locks, the secure authentication relay, SSE streaming and function deadlines, image upload payload limits, environment variables and secrets, and Hobby-plan eligibility and usage limits. Verify deployment and security boundaries before choosing the service topology.
- **11B.1 — Serverless architecture investigation and checkpoint.** Owner accepted. The persistent executor is unsuitable for Vercel Functions, and a synthetic request-scoped implementation is conditionally feasible. Hosted compatibility and eligibility remain open. [Investigation and checkpoint record](PHASE11B1_SERVERLESS_EXECUTION.md)
- **11B.2 — Request-scoped executor implementation.** Owner accepted the isolated synthetic implementation. Adds explicit execution modes, PostgreSQL capacity and atomic admission, ownership fencing, durable cross-instance cancellation, interrupted-run recovery, and uncertain-dispatch quarantine. The additive migration remains pending on the developer database. [Implementation and verification record](PHASE11B2_REQUEST_SCOPED_EXECUTION.md)
- **11B.3 — Secure relay and serverless-compatible uploads.** The owner accepted the local synthetic implementation of authenticated remote ingress, same-origin Node streaming, bounded private 5 MiB uploads and dedicated CI profiles. Hosted verification remains in Phase 11D. [Relay and upload record](PHASE11B3_SECURE_RELAY_AND_UPLOADS.md)
- **11C — Cloud infrastructure configuration.** The protected synthetic Vercel profile is prepared and the owner has verified the dedicated Neon database and eleven hosted migrations. Vercel deployment remains separately gated after publication and green CI. [Infrastructure record](PHASE11C_INFRASTRUCTURE.md)
- **11C.1 — Hosted synthetic provisioning.** The owner verified tester creation and removal of the two temporary runtime insert grants. Hosted sign-in, execution and upload acceptance remain pending. [Incident and verification record](PHASE11C1_SYNTHETIC_PROVISIONING.md)
- **11D — Hosted verification and production launch.** Proposed synthetic hosted end-to-end verification of streaming, cancellation, cold starts, uploads, resource consumption, isolation, backup and restore, monitoring and operational recovery. Accept verified email ownership, account recovery, and enrollment before replacing exclusive pilot selection with revocable multi-account eligibility. Live provider validation and production launch require explicit approval. Public enrollment and production inference remain closed until their respective acceptance gates pass. [Release checklist](PHASE11D_RELEASE_CHECKLIST.md)

Phase 11A was published with successful CI and 321 distinct locally verified tests. The owner manually accepted Phase 11B conversational context and cross-model continuity on the loopback pilot. Its [technical record](PHASE11B_CONTEXT_AND_VERCEL.md) records 329 distinct passing cases and distinguishes deterministic verification from live owner observations.

Phases 11C and 11D each require separate owner authorization. Before production inference, verify a reviewed and auditable recovery process that keeps global capacity closed whenever an upstream execution may still be active.

## Dependency policy for the approved order

The interface can precede backend services through typed frontend contracts, isolated state, and test-only fixtures. Fixtures are never production services or public fake routes. Phase 04 may build secured generation infrastructure without publishing unauthenticated inference. Phase 05 adds the provider adapter behind that boundary. Phase 06 makes state durable; Phase 07 authorizes user-scoped access. Until authentication and ownership checks exist, do not expose sensitive persisted conversations or a live inference endpoint to public users. This sequence is an implementation order, not permission to weaken security.
