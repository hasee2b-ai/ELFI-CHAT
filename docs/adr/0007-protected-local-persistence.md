# ADR 0007: Protected local conversation persistence

Status: accepted for Phase 06 Gate B, 2026-12-14.

Decision: store `Principal`, `Conversation`, `Message`, and `GenerationRun` in PostgreSQL through Prisma. A stable server-configured local principal owns every conversation and run. The separate protected local composition uses the existing short-lived session and a dedicated PostgreSQL advisory-lock connection before it recovers interrupted runs or accepts new ones. The production NestJS application continues to expose health endpoints only.

Acceptance creates the conversation if needed, two ordered messages, and a pending run in one short serializable transaction before calling the provider. Text streams to the browser while bounded output accumulates in memory. One short conditional transaction persists the first terminal result, available assistant content, and actual usage before a successful terminal SSE event. An owner-scoped idempotency key cannot start a second provider request after restart; prior responses are retrieved through protected conversation APIs rather than replayed as SSE. History uses bounded keyset pages.

Why: Phase 06 requires durable private history before Phase 07 authentication. The local principal preserves a clear ownership boundary without pretending to authenticate public users. A dedicated database session gives the single local process a defensible exclusivity check for startup recovery; pooled sessions cannot safely hold this lock. Short transactions avoid holding database connections during a remote stream.

Limits: provider output after the last durable write can be lost on a crash. A recovered `INTERRUPTED` run does not prove upstream processing stopped. The advisory lock, local quotas, and active generation state do not provide a multi-instance architecture or exactly-once upstream billing. The local principal is not a credential; Phase 07 must bind authenticated identities to principals before mounting private routes publicly. Review the manually managed SQL constraints and partial unique index in every future migration.
