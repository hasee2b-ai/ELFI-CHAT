# ELFI CHAT security baseline

## Trust and access

All provider calls occur in Nest with `SENSENOVA_API_KEY` from a server secret store or local ignored `.env`; an example file may contain placeholders only. Validate required environment values at startup. Browser-safe contracts cannot import server code. Use server-managed sessions with HttpOnly, Secure, SameSite cookies, rotation on sign-in and privilege changes, short idle/absolute expiry, logout revocation, and CSRF protection for cookie-authenticated mutations. Restrict CORS to exact origins and credentials policy. Authentication choice remains open; avoid inventing an identity provider.

Every read and mutation filters by authenticated owner in the query, including run cancellation and nested message IDs. Apply input lengths, schemas, body limits, model allowlist, safe Markdown rendering with raw HTML disabled and URL sanitization, CSP/security headers, parameterized Prisma queries, and generic client errors. AI output and user text are untrusted. Do not fetch arbitrary user image URLs in initial release; future multimodal needs SSRF controls.

## Abuse and operations

Per-user quotas plus per-IP admission limits, maximum concurrent runs, token/output caps, upstream deadline, and connection cap. Start with PostgreSQL transactional quota reservations; move to Redis only if distribution requires it. Never log prompts, responses, reasoning, session cookies, API keys, or raw provider bodies. Log request ID, pseudonymous user ID, route, status, duration, model, and token counts. Scan dependencies and secrets in CI, review advisories, and patch promptly. Use TLS; encrypt backups; restrict database credentials. Run restore drills. Rotate SenseNova keys via overlapping secret deployment, verify new key with an authorized operational check, revoke old key, and investigate any suspected leak.

## Release checks

Threat-model auth, IDOR, XSS, CSRF, rate bypass, prompt-content logging, stream disconnects, and quota races. Security tests are required before production. No live provider calls in CI by default.
