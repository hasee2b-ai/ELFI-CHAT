# ADR 0011 — Durable request-scoped generation for isolated synthetic execution

**Status:** Implemented in Phase 11B.2 for local synthetic acceptance. Hosted and real-provider activation remain undecided.

Authenticated generation needs durable authority across independent invocations. The persistent executor obtains a process-long PostgreSQL lock and keeps cancellation handles in memory. Keep that composition for the Windows pilot and compatible always-on hosts. Request-scoped execution uses the same generation engine and transactional conversation repository with a per-invocation fence, PostgreSQL leases, a shared capacity slot and durable cancellation.

A sealed realm marker in the existing coordinator and a migration trigger prevent mixed-mode acquisition. Release of the global slot commits with a terminal result, or follows verification of known non-dispatch or synthetic quiescence. An uncertain dispatch keeps the slot quarantined even when the associated transcript is deleted. A privileged synthetic operator may acknowledge verified local process exit. Arbitrary cooldowns and provider replay are excluded.

This keeps request generations independent of database session affinity or warm instances and allows idle suspension. In exchange, an unconfirmed upstream request can leave inference unavailable indefinitely. A reviewed safe-release procedure, proof appropriate to the real provider, and hosted ingress and upload verification are required before activation. See the [implementation record](../PHASE11B2_REQUEST_SCOPED_EXECUTION.md) and [feasibility investigation](../PHASE11B1_SERVERLESS_EXECUTION.md).
