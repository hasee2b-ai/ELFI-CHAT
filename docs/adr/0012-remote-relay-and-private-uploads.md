# ADR 0012 — Authenticated remote relay and private chunked uploads

The owner accepted the implementation in the local synthetic environment. Hosted verification remains pending.

Use a Node Next.js route handler with an explicit backend allowlist and TLS-protected server-only bearer credential. Preserve the browser origin and backend session authority. Keep unverified callers in the conservative shared throttle bucket. Require deployment verification before relying on platform-provided client IP identity.

Store bounded binary chunks in expiring PostgreSQL upload sessions. Reserve capacity before receiving bytes. Use the existing authoritative decoder and private attachment store at finalization. Preserve the loopback direct upload path and stream private normalized bytes in the remote composition. The [Phase 11B.3 record](../PHASE11B3_SECURE_RELAY_AND_UPLOADS.md) defines limits, failure behavior and hosted acceptance gates.
