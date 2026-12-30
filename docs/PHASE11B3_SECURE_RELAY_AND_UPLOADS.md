# Phase 11B.3 secure relay and private uploads

## Schema decision

An existing attachment row represents a complete, validated image that can be referenced by messages. It cannot represent incomplete input, declared byte reservations, duplicate chunk positions or an idempotent completion receipt. The additive upload migration keeps temporary ownership, expiry and completion in a separate session table and stores each bounded binary chunk under its session and ordinal. The completed image uses the existing attachment table and reference checks. Apply the migration only to disposable databases in this phase. The nine-migration Windows pilot continues using direct uploads.

## Platform evidence

The December 29, 2026 review found a default 4.5 MB Vercel Function request limit. The newer beta for larger bodies requires 4 GB Performance memory on Pro or Enterprise and does not qualify for Hobby. The non-streamed response limit is also 4.5 MB. Vercel documents a streaming response exception. The Hobby Fluid Compute Node limit is 300 seconds and the external-rewrite proxy deadline is 120 seconds for the first byte and subsequent inactivity. A streaming Node route preserves the application relay's 150-second inactivity deadline. Hosted buffering, disconnect propagation and the platform execution budget still require measurement. The 60-second upstream inactivity and 120-second generation limits remain unchanged. [Functions limits](https://vercel.com/docs/functions/limitations) · [Vercel limits](https://vercel.com/docs/limits) · [CDN origin timeout](https://vercel.com/changelog/cdn-origin-timeout-increased-to-two-minutes) · [Streaming functions](https://vercel.com/docs/functions/streaming-functions)

The relay uses Next.js Node route handlers and standard Web Streams. NestJS serverless startup and Prisma/Neon connection behavior still need hosted validation. Row locks in short transactions are independent of connection affinity between requests. Use a separately scoped migration connection and keep migration out of cold start. Check Hobby eligibility, resource use, environment separation and protection settings before hosting. [Next.js route handlers](https://nextjs.org/docs/app/api-reference/file-conventions/route) · [NestJS serverless FAQ](https://docs.nestjs.com/faq/serverless) · [Vercel NestJS guide](https://vercel.com/docs/frameworks/backend/nestjs) · [Node 24 fetch and abort APIs](https://nodejs.org/download/release/v24.24.0/docs/api/globals.html) · [Web Streams](https://nodejs.org/api/webstreams.html) · [PostgreSQL 17 locks](https://www.postgresql.org/docs/17/explicit-locking.html) · [Prisma transactions](https://www.prisma.io/docs/orm/fundamentals/transactions) · [Neon pooling](https://neon.com/docs/connect/connection-pooling) · [Vercel Hobby](https://vercel.com/docs/plans/hobby) · [Deployment protection](https://vercel.com/docs/deployment-protection) · [Environment variables](https://vercel.com/docs/environment-variables)

Hobby Node Functions currently offer 2 GB and 1 vCPU per instance. The 300-second duration applies with Fluid Compute. Use it on both application legs and measure the complete path, including cold init, Neon wake and teardown. The 280-second relay resource cap leaves room for frontend invocation overhead and caps a client that never drains. It does not extend a generation or release a quarantine. Select Node 24 explicitly where needed because new projects currently default to Node 26. Reconfirm plan eligibility against the actual use and monitor compute, storage and transfer. Local synthetic requests do not establish that a deployed Hobby or Neon Free workload fits its allocation. [Vercel function limits](https://vercel.com/docs/functions/limitations) · [Vercel Node versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) · [Vercel fair-use guidelines](https://vercel.com/docs/limits/fair-use-guidelines) · [Neon plans](https://neon.com/docs/introduction/plans)

Vercel's terms limit Hobby to personal or noncommercial use and its fair-use guidance allows usage pauses. Neon currently lists 100 CU-hours, 1 GB of PostgreSQL storage and 5 GB of public transfer per Free project, with mandatory five-minute idle suspension. The upload storage and traffic bounds are application safeguards. They do not establish that the workload fits those quotas. [Vercel terms](https://vercel.com/legal/terms) · [Neon Free limits](https://neon.com/docs/introduction/plans)

## Transport and trust boundary

With remote mode enabled, the browser calls the frontend's same-origin `/v1` route. A method and path allowlist selects the backend operation. A configured exact HTTPS backend origin provides the only destination. The relay rebuilds headers and rejects redirects. It forwards the selected session cookie and generation idempotency key, applies exact public Origin and CSRF-header matching for mutations, and excludes browser-supplied relay credentials, client-IP assertions, compression and hop-by-hop metadata. The backend repeats the mutation checks and authenticates the relay before parsing requests or resolving a session. It verifies owner and account eligibility independently. Liveness and readiness retain their health semantics.

The chosen credential is a random 32-byte base64url bearer checked in constant time after length validation. Its security assumes TLS and confidential configuration at both servers. It grants ingress, so a leaked credential could be reused until revoked. Backend session and ownership checks remain independently required. Use a distinct credential per environment. To rotate, drain and pause private traffic, replace the secret at both ends and verify the new pair before reopening traffic. Retire deployments using the old credential and verify rejection. Deployment Protection is an optional additional boundary. The application does not forward Vercel bypass credentials.

The default client policy uses the shared `unknown` address bucket, while retaining the existing normalized identity throttle. This is conservative and can limit login availability for several users sharing one bucket. The explicit `vercel-direct` policy requires Vercel and reads the platform-specific `x-vercel-forwarded-for` header only. Missing or malformed values use the shared bucket. NestJS accepts the separately relayed value only after credential verification and canonicalizes single IPv4 or IPv6 addresses, including mapped IPv4. Before selecting that policy on a deployment, verify header replacement on the chosen domain, preview aliases, and any proxy in front of Vercel. [Vercel request headers](https://vercel.com/docs/headers/request-headers)

Each outgoing Set-Cookie value remains separate. NestJS continues to issue `__Host-elfi_session` with Secure, HttpOnly, SameSite=Lax, Path=/ and bounded lifetime for HTTPS. The loopback fixture uses the distinct development cookie. Server-rendered session checks contact the same configured backend with the relay credential. Authenticated responses carry private no-store. Public registration and real inference remain closed. Account recovery and replacement of the exclusive pilot grant remain in the [release checklist](PHASE11D_RELEASE_CHECKLIST.md).

The Node handler streams SSE and private binary downloads with demand-driven reads and no relayed Content-Length. It preserves content type, disposition and Retry-After. Abbreviated tests cover first response bytes, incremental order, stalled headers and downstream cancellation. A transport abort passes an abort signal to the backend fetch and does not send the durable cancellation endpoint. Explicit Stop still posts the authorized run cancellation. Interruptions do not replay a request, reset admission or establish provider termination. Streaming classification and disconnection propagation across both hosted Functions are acceptance gates.

## Upload protocol and lifecycle

| Request                                 | Contract                                                                                                                                                                                                   |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/uploads`                      | JSON filename and declared size from 1 byte through 5 MiB. Returns an opaque upload ID.                                                                                                                    |
| `POST /v1/uploads/:id/chunks/:position` | Raw octet-stream, at most 2 MiB, with exact size for the declared zero-based position. At most three chunks. Any order is accepted. Identical duplicates are safe and conflicting duplicates are rejected. |
| `POST /v1/uploads/:id/finalize`         | An empty JSON object. All expected chunks must exist under the same owner. Retries after commit return the original attachment receipt while available.                                                    |
| `POST /v1/uploads/:id/cancel`           | An empty JSON object. Revokes the session and stages no message image. If finalization won, removes only the completed unreferenced draft.                                                                 |

The frontend chooses the protocol from the server-rendered composition. Selection, paste, drag-and-drop, previews and removal use the existing UI. The persistent pilot keeps its raw 5 MiB path with no new database dependency. The remote path buffers at most one 2 MiB chunk per relay request. Browser upload retries are confined to ambiguous transport failures of identical chunks or finalization. Generation requests remain single-shot.

The database owns a short-lived reservation and fixed ordinal slots. Initialization reserves up to 5 MiB per active upload toward the account's existing permanent storage cap and claims one prospective object. Up to four reservations per account and 16 across the database bound temporary bytes to 20 MiB and 80 MiB, respectively. A separate 512-session cap bounds receipt and reservation metadata. An initialization-only PostgreSQL transaction lock serializes shared capacity. Owner row locks serialize permanent accounting. The composite chunk key and database constraints bound per-row size and position. Exact expected bytes and total completeness are checked again before assembly.

An open session expires after 10 minutes. Finalization claims a 45-second PostgreSQL-clock ownership window, validates exact chunk order/length in its snapshot, and releases database locks before Sharp decodes. The final transaction checks the claim and live expiry, charges permanent accounting, writes exactly one attachment and receipt, and deletes the chunks together. A failed decoder removes its matching claim and staged data. A retry after a lost commit response returns the existing receipt. An expired or superseded claim cannot write. A receipt expires after 10 minutes and may lose its attachment reference if the draft is discarded. Its expiry never deletes a permanent attachment.

Normalization remains the existing JPEG/PNG signature, decoder, metadata stripping and resize pipeline. The 16-megapixel input limit, 2,048-pixel long edge, four images per message, eight images or 10 MiB per context, 100 MiB and 256 images per account, and 30-minute unreferenced draft lifetime stay in force. Remote image delivery streams existing authorized bytes without changing their representation. Flash Lite and Flash 6.9 retain the existing model capability and historical-context rules.

Initialization opportunistically deletes up to 16 expired upload sessions and protects active rows with indexed selection and `SKIP LOCKED`. Cascading deletion releases temporary bytes. It also sweeps expired drafts for up to one candidate image owner using the existing reference-aware mechanism. Idle databases can retain expired records until the next relevant request. Hosted operations must monitor expiry backlog and approve any explicit maintenance schedule. These bounded sweeps add traffic only when upload requests arrive.

## Configuration and local acceptance

| Frontend configuration                                   | Backend configuration                                            |
| -------------------------------------------------------- | ---------------------------------------------------------------- |
| `ELFI_AUTH_WEB=true`, `ELFI_AUTH_RELAY_MODE=remote`      | `ELFI_AUTH_ENABLED=true`, `ELFI_AUTH_RELAY_MODE=remote`          |
| `ELFI_RELAY_PUBLIC_ORIGIN=https://app.example.test`      | `WEB_ORIGIN=https://app.example.test`                            |
| `ELFI_RELAY_BACKEND_ORIGIN=https://api.example.test`     | Private `DATABASE_URL` with a scoped runtime role                |
| `ELFI_RELAY_SECRET=<random-server-only-base64url-value>` | Same private ingress credential                                  |
| `ELFI_RELAY_CLIENT_IDENTITY=shared`                      | `ELFI_AUTH_REGISTRATION=false`, `ELFI_AUTH_PAID_INFERENCE=false` |

Use Windows PowerShell with the local PostgreSQL service available. Run `corepack pnpm --filter @elfi-chat/api db:generate` and install the project Chromium binary with `corepack pnpm exec playwright install chromium` if needed. Then run `node apps/api/scripts/test-db.mjs --upload` and `node apps/api/scripts/test-db.mjs --upload-upgrade`. These commands launch a separate loopback Next.js server and two synthetic NestJS instances with a temporary relay credential and disposable database. The Chromium fixture signs in, uploads an image at the limit, sends a synthetic message and restores the private image viewer after reload. The second profile upgrades a populated Phase 11B.2 baseline. The fixture uses HTTP on loopback. Automated checks assert secure cookie serialization separately. Hosted HTTPS transport and actual Vercel lifecycle remain open.

The CI workflow adds the two upload profiles, both request-scoped profiles and nine-migration persistent compatibility to the existing PostgreSQL job. Secrets, cloud provisioning and real provider access are outside that workflow.

## Rollback and remaining hosted checks

Drain active requests and suspend private traffic while rolling back the frontend/backend pair. Leave the additive tables in place and let remaining upload sessions expire. Do not switch execution realms or clear quarantined inference capacity as part of rollback. Preserve all historical migrations. The developer database stays on its original nine migrations.

Phase 11C must validate project discovery and runtime entrypoints, Fluid Compute, Node compatibility, remote networking, secret scoping and Neon connection capacity in the approved configuration. Phase 11D must verify 5 MiB upload and large streamed image return on the deployed path, cold-start and delayed-stream timing, browser disconnect and explicit cancellation, actual forwarded identity provenance, expiry maintenance and operational evidence for real-provider termination. Include the existing 2.5-second server-rendered session probe in the cold-start drill. Request-scoped real-provider activation remains prohibited.

## Owner synthetic acceptance

The owner independently generated Prisma Client, verified Chromium and ran both relay/upload profiles from Windows PowerShell. The fresh disposable database applied all eleven migrations. The populated fixture upgraded from the Phase 11B.2 schema and preserved its records. Each profile passed seven cases, with zero failures, skips or cancellations. The reported durations were 46.93 seconds for the fresh profile and 47.02 seconds for the upgrade profile. These are seven distinct synthetic scenarios across 14 owner-performed executions.

The owner verified ingress, header spoofing and cross-origin rejection, exact 5 MiB uploads, out-of-order and duplicate chunks, idempotent and concurrent finalization, upload reservation contention, incremental SSE, cross-process cancellation, private image restoration after reload, cross-instance session revocation and populated-data preservation. Hosted HTTPS, ingress identity, response streaming and real-provider termination remain separate acceptance gates.

## Final architecture audit

The relay builds the upstream URL from its fixed origin and a normalized, allowlisted method and path. Route patterns exclude encoded separators and validate chunk positions. The query string is capped, and backend endpoint validation remains authoritative. The relay reconstructs request headers, selects a single expected session cookie, requires an exact Origin and CSRF header for writes, and rejects upstream redirects. NestJS authenticates ingress before processing the private routes and resolves session and ownership independently. Account throttles continue to use the conservative shared address bucket when client identity is unverified, alongside the existing identity throttle.

The sign-in and registration paths share the corrected authentication form. The markup declares POST and disables submission until hydration, including when JavaScript is unavailable. The separate protected-local unlock field has no form name and its initial submit button is disabled. The earlier reproduction involved synthetic credentials. The four available pilot log files had zero matches for the credential-in-query marker. That check does not cover historical browser history or unavailable logs.

The upload migration adds owner-bound sessions with indexed expiry and a bounded claim, chunk rows keyed by session and position, and a unique attachment receipt. Temporary chunks cascade on session removal. The receipt does not own the attachment, so receipt expiry leaves referenced images intact. Bounded lazy cleanup can leave expired temporary rows during inactivity. Monitor backlog and storage in the hosted acceptance phase. Relay interruption has no authority to replay inference or clear uncertain dispatch.

The Linux workflow retains read-only repository permissions and SHA-pinned actions, installs Chromium with system dependencies, and runs five dedicated disposable profiles with bounded steps. Windows results exercise Prisma and Sharp locally. The published run must verify Linux native resolution, Chromium and the complete workflow.

Phase 11C should use separate Vercel frontend and backend projects and a protected Neon synthetic database. Verify Hobby eligibility and Neon quotas, select supported Node and Fluid Compute settings, align regions, scope server-only secrets and the public origin, keep migration credentials separate from the pooled runtime role, and prepare monitoring and rollback. The current request-scoped fixture requires a loopback database. A protected hosted synthetic profile needs separate authorization and an explicit isolated configuration before it can use Neon. Keep the shared identity policy until hosted identity provenance is verified. Production inference still needs separately reviewed termination evidence and safe operational recovery. The [release checklist](PHASE11D_RELEASE_CHECKLIST.md) retains the verified multi-account eligibility plan and the remaining production safeguards.

## File scope

- CI and fixtures: `.github/workflows/ci.yml`, `apps/api/scripts/test-db.mjs`, `check-remote-relay.mjs` and `remote-relay-web.mjs`.
- Data: `apps/api/prisma/schema.prisma`, `20261229000000_image_upload_sessions/migration.sql`, the upload store and the existing private image store.
- API: bootstrap, authenticated module and configuration, HTTP boundary, authenticated controller, remote ingress and its focused tests.
- Web: Next configuration, Node relay route, relay helper and focused tests, server session calls, authenticated workspace, authentication submission guard and existing image draft component.
- Documentation: engineering and setup guides, ADR 0012, API, architecture, database, operations, security, testing, and roadmap records.

<details>
<summary>Changed paths</summary>

```text
.github/workflows/ci.yml
AGENTS.md
README.md
apps/api/prisma/migrations/20261229000000_image_upload_sessions/migration.sql
apps/api/prisma/schema.prisma
apps/api/scripts/check-remote-relay.mjs
apps/api/scripts/remote-relay-web.mjs
apps/api/scripts/test-db.mjs
apps/api/src/bootstrap.ts
apps/api/src/modules/auth/authenticated-module.ts
apps/api/src/modules/auth/infrastructure/auth-config.ts
apps/api/src/modules/auth/infrastructure/image-upload-store.ts
apps/api/src/modules/auth/presentation/auth-http.ts
apps/api/src/modules/auth/presentation/authenticated-controller.ts
apps/api/src/modules/auth/presentation/remote-ingress.test.ts
apps/api/src/modules/auth/presentation/remote-ingress.ts
apps/api/src/modules/conversations/infrastructure/prisma-image-store.ts
apps/web/next.config.ts
apps/web/src/app/app/page.tsx
apps/web/src/app/v1/[...path]/route.ts
apps/web/src/features/auth/account-workspace.tsx
apps/web/src/features/auth/auth-form.tsx
apps/web/src/features/auth/remote-relay.test.ts
apps/web/src/features/auth/remote-relay.ts
apps/web/src/features/auth/server.ts
apps/web/src/features/chat/components/chat-images.tsx
docs/adr/0012-remote-relay-and-private-uploads.md
docs/API_DESIGN.md
docs/ARCHITECTURE.md
docs/DATABASE_DESIGN.md
docs/PHASE07_OPERATIONS.md
docs/PHASE11B3_SECURE_RELAY_AND_UPLOADS.md
docs/ROADMAP.md
docs/SECURITY.md
docs/TESTING_STRATEGY.md
```

</details>

## Implementation verification

The published parent `6f0cf4953e5328568a8cf84ddab6a64f0d268e07` matched local `main` and the remote branch. The December 29, 2026 Windows run passed frozen install, peer verification, production dependency audit, Prisma validation and generation, both production builds, Compose validation, and Git whitespace checks. The audit reported no known production vulnerabilities. The formatter run temporarily excluded only the owner's untracked Prisma templates and tooling lockfile, then restored the original ignore configuration byte for byte.

Standard application and PostgreSQL commands passed 267 and 106 cases. The application command deferred 29 database-only cases to the database profile. The standard, protected-local, authenticated and QA browser suites passed 19, 17, 16 and 9 executions. QA ran Chromium, Edge, Firefox and WebKit. Deduplicating 77 repeated application/database cases and three browser repetitions gives **354 distinct application and browser cases across 434 passing executions**. The separate request-scoped profiles passed 13 scenarios each and the nine-migration compatibility profile passed 49 repeated cases. The request-scoped idle drill confirmed no idle execution polling or advisory session locks.

The first upload profile inherited the local-inference web flag from the developer environment and was rejected by the contradictory-configuration guard. The fixture now explicitly disables that flag. An initial type check required the test to supply Next.js's typed `NODE_ENV`. The corrected type check passed. An initial Chromium run exposed a pre-hydration form fallback that submitted synthetic credentials in the query string. The form now declares POST and its submit button stays disabled until hydration. The Chromium regression checks the JavaScript-disabled markup before the normal login and maximum-size upload flow.

The final upload profiles passed seven scenarios on each of the fresh and populated disposable paths, for seven distinct scenarios across 14 passing executions. Both covered a 5,242,880-byte input over three raw requests, a private download larger than 4.5 MiB checked byte-for-byte, and Chromium login, upload and restored private viewing through the same-origin relay. The profiles verified cross-instance cancellation, duplicate finalization, session revocation, oversized and invalid-image rejection, and account reservation contention. The Linux workflow and cloud runtime have yet to execute this checkpoint.

The post-fix authenticated and cross-browser QA reruns passed 16 and nine cases. The implementation handoff sensitive-data scan found zero configured-secret or private-identifier matches across 35 phase files and 79 browser assets, including 18 production assets. The pre-existing Next.js type file was preserved byte for byte and the owner-installed Prisma tooling stayed outside the implementation.

The developer PostgreSQL service remained healthy, with nine applied checksums matching the historical migration files. Prisma migration status exited 1 with only `20261228000000_request_execution` and `20261229000000_image_upload_sessions` pending. Fingerprints across the developer accounts, principals, conversations, messages, attachments, image references, runs and archived admission records matched. The approved persistent pilot remained available without restart. Homepage, login, liveness and readiness returned 200, signed-out workspace redirected to login, and registration returned 404. The existing startup record confirmed both models, the approved output budgets and timeouts, and the authorized loopback quota overrides.

## Final checkpoint verification

Local and remote `main` matched the published Phase 11B.2 parent `6f0cf4953e5328568a8cf84ddab6a64f0d268e07`. Its remote workflow completed successfully. The new workflow awaits publication and execution on Linux. [Published baseline CI](https://github.com/hasee2b-ai/ELFI-CHAT/actions/runs/52452949540)

The initial checkpoint preflight found Docker Desktop and both loopback listeners stopped. The approved launcher restored the persistent pilot with its existing database, international region, selected entitlement, Flash Lite at 2,000 tokens, Flash at 4,096 and 8,192 tokens, and both loopback admission ceilings disabled. The launcher tested provider connectivity through TLS only. Homepage, login, API liveness and API readiness returned 200. Signed-out workspace returned 307 and public registration returned 404. A read-only comparison of all nine applied migration checksums matched the historical files.

The Windows checkpoint passed frozen install, peer verification, production dependency audit, lint, type checking, Prisma validation and generation, and both production builds. The audit reported no known production vulnerabilities. The application and database suites passed 267 and 106 cases, with the 29 deferred database-only cases covered in the latter.

The two request-scoped profiles passed 13 cases each in 53.05 and 53.70 seconds. Their idle samples showed unchanged query start times, zero advisory locks and zero attempts. The nine-migration persistent profile passed 49 repeated cases. Both relay/upload profiles passed all seven cases, in 68.52 seconds fresh and 61.75 seconds after upgrade. They verified exactly 5,242,880 input bytes, a private response over 4.5 MiB returned byte-for-byte, incremental SSE, cross-instance cancellation and session revocation, and Chromium image restoration. The upgrade checks preserved accounts, sessions and entitlements, conversation provenance, ordered attachments, model metadata, reasoning, usage and archived admissions.

All four browser gates passed. The standard, protected-local, authenticated and QA suites recorded 19, 17, 16 and nine passing executions. QA covered Chromium, Edge, Firefox and WebKit. Excluding 77 application/database repetitions and three cross-browser repetitions yields 354 distinct application and browser cases in 434 passing executions. The five dedicated profiles are reported separately. The temporary formatting exclusion applied only to untracked owner tooling, and the ignore configuration was restored byte for byte.

Compose validation, PostgreSQL readiness and Git whitespace checks passed. Developer-data fingerprints matched before and after the suite. Prisma migration status exited 1 with only `20261228000000_request_execution` and `20261229000000_image_upload_sessions` pending, as expected. The checkpoint excludes the original Next.js type file edit, Prisma agent skills, tooling lockfile, and all build and test artifacts.

## Linux CI remediation

The complete published Actions job log shows that all three workers reported readiness and the first six request-scoped cases passed. The first failure was the case at `check-request-execution.mjs:462` that interrupts a streaming worker. It failed after 5,068 ms. Its helper awaited the process `exit` event with a five-second bound. The timeout at line 255 came from the same helper during the subsequent teardown. Later admission failures followed the interrupted scenario. Chromium and the relay/upload stage were skipped after the profile failed. [Failed Actions job](https://github.com/hasee2b-ai/ELFI-CHAT/actions/runs/52536872112/job/162544279968)

The fixture used `child.kill()`, whose default signal is SIGTERM. On Linux, the Nest child handles that signal through its enabled shutdown hooks and can wait for the active stream to drain. This fixture intentionally keeps the stream open for nine seconds. On Windows, Node treats SIGTERM as abrupt process termination. A local Linux Docker probe with Node 24.24.0 reproduced the graceful-drain IPC event and five-second exit timeout with SIGTERM. SIGKILL exited under the identical bound. [Node 24 child process behavior](https://nodejs.org/download/release/v24.24.0/docs/api/child_process.html#subprocesskillsignal)

The remediation sends SIGKILL explicitly from the disposable fixture helper when testing process loss and terminating remaining fixture children. It still waits for process exit, and the exit bound, readiness signaling, assertions, application deadlines and shutdown behavior are unchanged. No retry was added. The changed paths are the request-scoped integration script and this technical record.

The first Windows comparison on the published code timed out in the earlier admission and cancellation case after an approximately 582-second wall-time gap. Later cases returned storage-unavailable errors. That run did not reproduce the Linux crash-wait failure, and its cause was not established. With the correction, the Windows request-scoped profile passed all 13 cases.

The Linux comparison uses Debian 12 in Docker with a separate PostgreSQL 17.12 service, Node 24.24.0 and pnpm 12.29.0. The GitHub job used Ubuntu 26.04. The initial globally installed pnpm executable exited with SIGBUS in Docker. Corepack successfully ran the pinned version and allowed verification to proceed without changing project dependencies.

After the interrupted host session, the Linux containers were recreated from the same published commit. Frozen install, peer check, production audit, formatting, lint, Prisma validation and generation, type checking, and the standard application and database suites passed. The unmodified `--request-scoped` profile passed eight and failed five cases. Its first failure was the streaming-worker crash test after six passing cases. That test took 5.67 seconds locally and reported `ABORT_ERR` from the five-second exit wait. The corrected fresh profile passed all 13 cases in 39.10 seconds, including the same crash case in 1.93 seconds. The resumed Windows run passed the fresh and populated request-scoped profiles with 13 cases each, the persistent baseline with 49 cases, and the fresh and populated relay/upload profiles with seven cases each.

Windows also passed frozen install, peer and production dependency checks, formatting, lint, type checking, both production builds, Prisma validation and generation, Compose validation, and Git whitespace. The application and database suites passed 267 and 106 cases. Standard, protected-local, authenticated and QA browser counts were 19, 17, 16 and nine. That is 354 distinct application and browser cases in 434 passing executions, with the dedicated profiles counted separately. The temporary owner-tooling exclusion for formatting was removed after the check.

The corrected Linux workflow replay also passed the populated request-scoped profile (13 cases), the nine-migration persistent profile (49 cases), Chromium installation, and both relay/upload profiles (seven cases each). Both production builds and Chromium QA (six cases) passed. These are local Linux results. Verification on the GitHub Actions Ubuntu runner still requires a new run of the published correction.

The approved launcher restored the stopped loopback services. Homepage, login, liveness and readiness returned HTTP 200. A signed-out workspace redirected and registration returned 404. All nine applied migration checksums matched and developer-data fingerprints matched across the resumed run. Prisma migration status exited 1 with only `20261228000000_request_execution` and `20261229000000_image_upload_sessions` pending.
