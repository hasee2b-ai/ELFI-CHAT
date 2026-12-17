# ADR 0008 — Accounts, sessions and authenticated generation

Phase 07 Gate A accepted. Gate B implements a single NestJS authentication authority with PostgreSQL-backed opaque sessions. Next.js uses an explicit same-origin relay to a loopback Nest listener. Browser mutations require exact Origin, JSON and X-Elfi-Request. Production cookies retain the Secure __Host- contract. The separately selected HTTP development cookie is loopback-only.

Accounts receive new AUTHENTICATED_USER principals in the account transaction. A composite foreign key enforces the kind. No owner IDs come from browser data. Existing development principals and their conversations remain separate.

Registration and paid generation are disabled by default. Credentials use Argon2id. The authenticated executor owns a dedicated advisory lock and publishes its epoch in PostgreSQL. Acceptances take the coordinator row exclusively while checking durable rolling and daily admissions. Start, terminal writes and recovery hold a shared row lock and check the epoch. No provider network request runs inside a transaction. Shutdown or lease loss closes admission. Recovery marks only abandoned authenticated runs as interrupted and never replays provider requests.

The five-session cap, absolute and idle deadlines, durable logout, and bounded expiry cleanup share the PostgreSQL authority. Authentication throttles are bounded and process-local. Account email is an unverified identifier. Production HTTPS ingress, verified-email workflows, public enrollment, and paid pilot approval are separate operational work.
