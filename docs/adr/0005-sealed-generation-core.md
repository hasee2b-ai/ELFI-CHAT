# ADR 0005: Sealed generation core before provider integration

Status: accepted for Phase 04 implementation, 2026-12-12.

Decision: implement a provider-independent generation engine and versioned SSE writer under `apps/api/src/modules/generation`, but do not import the feature into production `AppModule` or register a public route. Compose deterministic fixture providers and a private local HTTP server only in tests. Use bounded, process-local idempotency, concurrency, and request-window guards for this phase. No production model catalog entries exist until verified provider evidence and entitlement checks.

Why: the approved phase order places backend infrastructure before SenseNova, persistence, and identity. A sealed feature lets us test lifecycle, cancellation, timeout, backpressure, framing, and safe errors without offering unauthenticated paid inference. It also keeps application logic independent of Nest transport and provider wire formats.

Trade-offs: in-memory guards reset on restart and do not coordinate replicas, enforce ownership, settle token costs, or recover streams. The test HTTP harness is not a production access policy. Phase 05 must verify provider behavior and use a separately reviewed protected local access path for any authorized live check. Phase 06 replaces temporary guards with transactional PostgreSQL records; Phase 07 adds user identity and ownership before public use. No automatic retry follows partial output.
