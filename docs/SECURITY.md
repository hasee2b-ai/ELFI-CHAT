# ELFI CHAT security baseline

The opt-in account API requires exact Origin, a custom header and JSON for mutations. Protected responses are no-store. Durable session revocation, bounded password work and server-owned entitlement are enforced in NestJS. Authentication throttles are process-local. Production HTTPS ingress must be verified before public access.

## Phase 06 durable private data boundary

Only the separate protected loopback process exposes conversation history. A stable server-configured UUID identifies its local principal; browser owner IDs are ignored. Every conversation query is owner-scoped, and composite foreign keys bind runs and messages to the same conversation. An exclusive advisory lock prevents startup reconciliation while another local process owns that principal; lock loss closes admission and cancels local sessions. The normal production `AppModule` still exposes no private conversation, generation, or cancellation route. Stored content remains untrusted text rendered through the existing safe Markdown path. Operational logs exclude prompts, completions, cookies, keys, and raw upstream errors. Actual provider usage is stored only when reported; missing values remain null. A crash can lose uncheckpointed assistant output, and the local access boundary is not production authentication.

## Phase 05 local inference boundary

Production `AppModule` still has no inference or cancellation route. A separate loopback process requires explicit development-only configuration, a high-entropy local access secret, a server-only provider key, an explicit key-issuing region, and an allowlisted model. The browser receives a short-lived HttpOnly local session cookie after manual secret entry; no key or long-lived access secret is placed in `NEXT_PUBLIC` configuration. Exact Origin, custom-header, loopback-address, and rate checks protect the local routes in addition to the session. Invalid configuration fails before binding. The adapter maps the validated region to one of two fixed official HTTPS endpoints and rejects redirects; clients cannot supply upstream URLs or headers. Never automatically probe both regions with the same key. The local HTTP port must never be tunneled or published. No automatic provider retries occur.

The adapter discards documented reasoning deltas because display and retention are unapproved. Raw provider errors and credentials are never serialized to clients or logs. The frontend maps only allowlisted application failure codes to inline text; unknown codes are not echoed. Provider usage is reported and durably saved only when present. The local session, request-window quota, and concurrency controls remain process-local; durable run and idempotency records do not establish account budgets. Local cancellation propagates an AbortSignal but does not prove the provider stopped processing or billing.

## Phase 04 access boundary

The generation engine and SSE writer are not registered in production `AppModule`; `/v1/.../runs` and cancellation paths remain 404. Test providers and a trusted fixture principal exist only in test files. CORS is not treated as authentication. No live provider key, test model, or mock response is served to the browser. An authorized Phase 05 local inference check must use a separately reviewed, disabled-by-default, server-side access boundary; it must not make a public unauthenticated paid endpoint.

Request validation rejects extra fields, provider URLs, credentials, system-role messages, empty or oversized content, and malformed idempotency keys. Provider output is validated and bounded before transport. SSE JSON encoding prevents frame injection. Public errors use stable codes and omit raw provider bodies. The timeout observer receives safe run and provider IDs, requested effort, timing, outcome, and bounded progress indicators. It receives no prompt, completion, credential, or reasoning text. Local idempotency, concurrency, and request-window quotas protect one process only and reset on restart. They do not provide ownership or billing guarantees.

## Trust and access

Provider calls occur only in server-side compositions: the separate protected local Node process during Phase 05, and a future authenticated API composition. `SENSENOVA_API_KEY` comes from a server secret store or local ignored environment file; an example file may contain placeholders only. Validate required environment values at startup. Browser-safe contracts cannot import server code. Future public access requires server-managed sessions with HttpOnly, Secure, SameSite cookies, rotation on sign-in and privilege changes, short idle/absolute expiry, logout revocation, and CSRF protection for cookie-authenticated mutations. Restrict CORS to exact origins and credentials policy. Authentication choice remains open; avoid inventing an identity provider.

Every read and mutation filters by authenticated owner in the query, including run cancellation and nested message IDs. Apply input lengths, schemas, body limits, model allowlist, safe Markdown rendering with raw HTML disabled and URL sanitization, CSP/security headers, parameterized Prisma queries, and generic client errors. AI output and user text are untrusted. Do not fetch arbitrary user image URLs in initial release; future multimodal needs SSRF controls.

## Abuse and operations

Per-user quotas plus per-IP admission limits, maximum concurrent runs, token/output caps, upstream deadline, and connection cap remain future production controls. Phase 06 retains bounded process-local safeguards and stores actual provider usage on owned runs when reported; it does not implement durable billing quotas. Add distributed enforcement only when a measured deployment need justifies it. Never log prompts, responses, reasoning, token counts, session cookies, API keys, or raw provider bodies. Log request ID, pseudonymous user ID, route, status, duration, and model. Scan dependencies and secrets in CI, review advisories, and patch promptly. Use TLS; encrypt backups; restrict database credentials. Run restore drills. Rotate SenseNova keys via overlapping secret deployment, verify new key with an authorized operational check, revoke old key, and investigate any suspected leak.

## Release checks

Threat-model auth, IDOR, XSS, CSRF, rate bypass, prompt-content logging, stream disconnects, and quota races. Security tests are required before production. No live provider calls in CI by default.
