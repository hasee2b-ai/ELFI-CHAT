# ADR 0003: PostgreSQL before Redis

Status: accepted for planning, 2026-12-11.

Decision: PostgreSQL stores users, conversations, runs, idempotency, and quota reservations. Enforce active-run uniqueness and settlement transactionally. Do not start Redis in Phase 01.

Why: one durable authority makes duplicate prevention and recovery easier at initial scale. Database contention may later justify Redis for distributed admission controls, but correctness must still reconcile to PostgreSQL. Revisit after load measurement across multiple API replicas.
