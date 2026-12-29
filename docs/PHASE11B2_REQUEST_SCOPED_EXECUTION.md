# Phase 11B.2 request-scoped execution

## Schema decision

The existing coordinator records a persistent process epoch and the run records contain application status and accounting. Neither can represent a durable dispatch grant, expiring invocation ownership, a cancellation intent from another instance, or retained quarantine after a conversation is deleted. Add one request execution table. The existing coordinator row serializes admissions and identifies its execution mode without requiring the loopback pilot to upgrade first.

The additive migration leaves historical runs, accounts, conversations and migration files untouched. Its partial unique index allows exactly one unreleased attempt across the authenticated execution realm. The execution row retains its run reference even if the run is subsequently archived so deletion cannot clear quarantine or erase a recovery decision. A composite relationship to mutable transcript records would defeat that retention. The owner references the existing principal, and the request execution is inserted from the owned GenerationRun inside the same admission transaction.

This phase uses the request-scoped mode solely in disposable synthetic PostgreSQL databases. The Windows pilot continues using the persistent strategy and does not receive the migration. Hosted rollout, remote ingress, chunked uploads and real provider activation remain separately authorized work.

## Implementation and boundaries

The published parent is `3d83bf74e8abe4d91a1e0dd9ecc58382436f32f6`. Authenticated execution selects `ELFI_AUTH_EXECUTION_MODE=persistent` by default. The explicit `request-scoped` option requires `NODE_ENV=test`, an alternate loopback listener and web origin, a matching `DATABASE_URL` and `TEST_DATABASE_URL`, a generated `elfi_request_test_*` PostgreSQL database, and closed registration. It rejects configured SenseNova settings, injected providers, pilot quota overrides and production activation. The database name is checked again before claiming the realm. Only the sealed fixture adapter supplies events in this mode. It produces fixed text and usage and uses an abortable local timer. There is no outbound provider transport in that adapter.

The authenticated application port selects the persistence and cancellation strategy. Both modes share the generation engine, server-owned capability catalog, input and attachment validation, canonical context, account and session checks, admission ledgers, conversation repository, and SSE transport. Persistent execution retains its dedicated session, startup recovery and local cancellation tracking. Request-scoped mode creates a fresh engine invocation with PostgreSQL as its reservation authority, uses a bounded pool shared by the Nest instance, and starts a renewal loop only for an admitted invocation. The authenticated maintenance interval is disabled in request-scoped mode. Expired sessions and throttle buckets and unreferenced image cleanup need separate hosted maintenance design. Socket/upload limits and all pilot settings remain unchanged.

The existing authenticated coordinator row admits exactly one strategy per database. A request-scoped database claims a reserved epoch only when the row is absent. Persistent startup conditionally writes its random epoch and refuses the request marker. The additive database trigger also rejects rewriting or deleting the request epoch through the old persistent coordinator path. Neither strategy claims the other's existing realm. The deployment bridge must eventually gate both modes using the same database authority, stop new admissions, verify drain and upstream quiescence, and retain any quarantine across the change. There is no live cutover command in this phase.

## State, lease, and accounting

| Application and execution state                | Durable behavior                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PENDING, no dispatch timestamp                 | The run, messages, attachment references and owned execution slot commit together. The atomic capacity and idempotency checks run in the same short transaction. A rejected admission creates no provider work.                                                                                                                 |
| RUNNING, dispatch granted                      | Commit the dispatch timestamp immediately before entering the fixture. This operation rechecks ownership, session, entitlement, cancellation, lease and deadline. The invocation can proceed only after the database acknowledges the grant.                                                                                    |
| CANCELLING                                     | A different authenticated process can record intent against the same run. This is idempotent and requires the current session and owner. The invocation sees intent during its next check and aborts the local stream. A terminal transaction resolves a race with completion and the SSE terminal event reflects its decision. |
| Terminal, confirmed stop or known non-dispatch | Persist terminal status, partial or completed content and reported usage. Release the slot in that same transaction. The synthetic adapter can prove that its fixed local work stopped.                                                                                                                                         |
| Interrupted, confirmed non-dispatch            | Lazy reconciliation marks the expired run interrupted and releases the slot. Admission charges and reserved keys remain. No provider replay occurs.                                                                                                                                                                             |
| Interrupted or terminal, uncertain dispatch    | Persist a bounded reason and quarantine time. Reject new generation until a separately authorized evidence check permits release. Owner-authorized transcript deletion can archive the run and charges but leaves the independent quarantine record intact.                                                                     |

The database assigns an increasing `bigint` fence. Ownership also matches the run, principal, live session identity at admission and dispatch, and an invocation UUID. Operations take the authenticated realm row lock first. Existing repository admission then takes its principal lock. Slot, run, message and usage writes use short transactions and check expiry against PostgreSQL time. A failed or stale fencing check prevents terminal and partial writes. Short transaction acquisition is bounded at 1 second, local lock waiting at 750 ms, transaction execution at 3 seconds, and synthetic pool statement time at 2.5 seconds. An ambiguously acknowledged acceptance can leave a pending run only. A caller's retry with its original key cannot start another generation.

The 15-second lease spans several three-second, single-flight renewal opportunities and leaves margin for bounded database waits. Renewal checks current session validity without extending the session or the run deadline. A five-second terminal-write grace caps the ownership envelope after the durable deadline. The existing engine retains its 60-second stall and 120-second absolute timers, and the UI relay retains 150 seconds. While a process is suspended, timely polling cannot be guaranteed. A browser disconnect aborts local work through the existing SSE transport. The transport waits for request cleanup before ending the response when it can. The cleanup clears timers and drains outstanding renewal and grant work. Abrupt termination can bypass cleanup and is handled by database reconciliation.

The first content checkpoint, the first reported usage checkpoint, and later coalesced checkpoints persist bounded output without a write for each token. The last emitted response text can exceed the last durable checkpoint after a crash. Missing usage stays unknown. Reported usage is copied rather than inferred. The owner and fingerprint guards, durable hourly and UTC-day quota queries, retained/archived admissions and the existing per-owner active-run index remain in effect.

## Uncertainty and operational recovery

The check-to-dispatch gap cannot be eliminated by a local database. A process can fail after grant commit and before sending. It can also fail after sending while the remote system continues running. Lease expiry, a closed connection, elapsed time, or a local abort alone cannot release that capacity. The requester sees the existing run status and safe application errors. Liveness and database readiness remain separate from generation availability. A quarantined realm advertises no available models.

The fixture operator command requires the same disposable loopback configuration and the local fixture database credential. The `inspect` action returns sanitized run and fence references, lifecycle timestamps, quarantine reason and evidence. `acknowledge-exited` permits the synthetic release only after expiry, in an already quarantined row, when the recorded local hostname matches and the recorded PID is confirmed absent. An inconclusive process check keeps capacity blocked. The database stores the release timestamp, evidence classification and SQL actor. Repeating a successful action is idempotent. There is no browser route for this operation.

This proof applies to a local process running a sealed adapter with no transport or background provider work. It does not establish that a SenseNova request stopped. Explicitly authorized future work must establish reliable termination evidence, protected monitoring and recovery procedures, and test the same-origin hosted stream end to end. Production inference stays blocked if safe release evidence is unavailable. A synthetic terminal result proves neither exactly-once inference nor upstream billing behavior.

## Failure and recovery boundaries

| Failure                                                       | Result                                                                                                                                                                                    |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Concurrent initialization or admission                        | The shared realm lock and partial unique slot index serialize authority. Cross-process key conflicts and quota excess reject without dispatch.                                            |
| Storage or process loss before grant                          | An expired reservation can be interrupted and released. A commit may have reserved a charge even when the response never reached the requester.                                           |
| Grant commit followed by lost acknowledgement or process exit | No replay. Lazy recovery preserves accounting and quarantine. An old invocation cannot renew or alter the result.                                                                         |
| Revocation, cancel, or browser disconnect during streaming    | Observe durable intent or session validity while active, abort locally and persist the outcome when the lease permits. Transport abort does not manufacture an owner cancellation record. |
| Commit failure, lease loss, provider interruption             | Fail closed. Partial content and usage from committed checkpoints remain. A recorded grant without stop evidence retains the slot.                                                        |
| Unexpected instance termination after a terminal commit       | The committed terminal and release state remain definitive. Retrying the submission checks the existing key and cannot dispatch again.                                                    |

## Migration, compatibility, and rollback

Migration `20261228000000_request_execution` creates only `RequestExecution`, its indexes and constraints, and the coordinator protection trigger/function. The row stores fence, run, owner, session and invocation identity, synthetic process identity, accepted/lease/deadline times, dispatch and cancellation times, quarantine disposition, and audited release evidence. No historical field, constraint or migration is removed. The request slot index is partial and the coordinator migration requires no historical backfill. Plan the brief coordinator trigger installation lock on any future approved target.

The developer database remains at nine applied migrations. No developer upgrade is required for this phase's synthetic acceptance. The verification harness creates new databases for fresh and populated-baseline tests, deploys only there, and drops those disposable databases. It also runs the updated persistent executor in a separate nine-migration baseline fixture. Reverting the app does not require removing the new table. A sealed request database cannot be silently reassigned by old binaries. Discard disposable databases through the harness, and keep any future hosted quarantine, usage and ledger rows during an authorized rollback.

## Synthetic owner acceptance

From the repository root on the Windows host, with the existing loopback PostgreSQL service available:

```powershell
corepack pnpm db:generate
node apps/api/scripts/test-db.mjs --request-scoped
node apps/api/scripts/test-db.mjs --request-upgrade
node apps/api/scripts/test-db.mjs --persistent-baseline
```

The first two test profiles build the API and start independent loopback Nest processes against one disposable database per profile. They strip SenseNova environment settings and create synthetic accounts. The third profile tests persistent compatibility on the nine-migration schema. To exercise the operator from an authorized disposable fixture shell, use the same guarded request-mode configuration and run `node apps/api/scripts/request-execution-operator.mjs inspect <run-id>` or `acknowledge-exited <run-id>`. The integration tests exercise the same recovery boundary, including a denied live-process acknowledgment and accepted repeated recovery after verified exit. Do not target the developer database.

Phase 11B.3 remains the proposed secure relay and private upload phase. Hosting, real-provider stop evidence, the selected plan and its limits, resource measurements, and production authorization remain open.

## Owner acceptance

The owner ran Prisma Client generation and both isolated request-scoped profiles in normal Windows PowerShell, then accepted the synthetic implementation. The fresh profile applied all ten migrations. The second upgraded a populated disposable baseline. The profiles passed 13 cases each in 48.58 and 44.48 seconds, respectively, with zero failures, cancellations or skips. This is 13 distinct scenarios across 26 owner-performed executions. Hosted operation and real-provider termination remain unverified.

The [release checklist](PHASE11D_RELEASE_CHECKLIST.md) traces the selected-account runtime scope and persistent entitlement, classifies the temporary restrictions, and records the replacement criteria before public access.

## Implementation verification evidence

Published parent and GitHub CI were verified. The Windows API was restored using the approved persistent launcher because the services were initially stopped. Homepage, login, API liveness and database-backed readiness returned 200. Signed-out workspace access redirected with 307 and registration returned 404. The launcher reported the existing sole entitlement, both models, 2,000 tokens for Flash Lite and 4,096/8,192 for text-only Flash 6.9, 60/120-second generation limits and both loopback-only admission ceilings disabled. The relay retains 150 seconds and the persistent capacity remains one.

| Check                                                             | Final result                                                                                                                                                 |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Frozen install, workspace peers and production audit              | Passed. No known production dependency vulnerabilities reported.                                                                                             |
| Formatting, lint, type checking, Prisma validation and generation | Passed.                                                                                                                                                      |
| Application tests                                                 | 259 passed. The 29 database-only cases ran separately.                                                                                                       |
| Disposable PostgreSQL integration                                 | 103 passed. Includes all 29 database-only cases.                                                                                                             |
| Fresh and populated request-scoped profiles                       | 13 passed in each profile. The populated profile preserved existing messages, account and session records, archived admissions and ordered image references. |
| Persistent nine-migration profile                                 | 46 passed. These repeat application and database cases.                                                                                                      |
| Production builds and Compose configuration                       | Passed.                                                                                                                                                      |
| Standard, protected-local, authenticated and QA browser suites    | 19, 17, 16 and 9 passed. QA covered Chromium, Edge, Firefox and WebKit.                                                                                      |
| PostgreSQL health and developer migration status                  | Healthy. Nine original migrations applied. Prisma reports the new migration pending, as intended.                                                            |
| Git whitespace and sensitive-data review                          | Passed. Zero matches across 33 reviewed files and 83 browser assets, including 18 production assets.                                                         |

There were **346 distinct application and browser cases across 423 passing executions**, after excluding 74 repetitions in the database suite and three repeat QA browser executions. The **13 independent-process scenarios** were run separately on both migration profiles and counted once. The nine-migration persistent profile is compatibility evidence and contributes no additional distinct cases.

The idle drill sampled independent API connections for 3.15 seconds and observed unchanged query start times, zero PostgreSQL advisory locks and zero request attempts. The failure drills include abrupt worker exit before a grant, after a committed grant without a caller acknowledgment, and after a partial and usage checkpoint. The latter cases keep capacity quarantined. A separate lock-contention drill produces bounded renewal and cancellation failures. The fixture tests synthetic process-exit inspection and acknowledgment with independent workers and the operator command. These local tests do not establish hosted wait times or provider-side cancellation.

A fixture-only admission limit mismatch, an unsupported test helper and a shared-host startup timeout were diagnosed during verification. The fixture now uses its validated quota and a bounded startup watchdog that accommodates slower Windows process launches, while its assertions and API deadlines stay the same. The migration and request profiles were verified on disposable databases. Developer account, principal, conversation, message, image, attachment and retained and archived run fingerprints matched before and after the gate suite. No new migration was applied to the developer database.

## Final checkpoint audit

The checkpoint reviewed the additive migration, shared generation engine, atomic admission and ownership lifecycle, owner-scoped cancellation and revocation, and quarantined capacity after uncertain dispatch. The database lock is taken in a consistent realm-first order. The partial unique index limits open capacity to one. A committed grant alone cannot establish whether a request entered or left the provider. The operator's local process-exit evidence applies only to the sealed synthetic adapter. Releasing real-provider quarantine requires reliable termination evidence and a separately approved, auditable procedure.

Both disposable request-scoped reruns passed all 13 scenario groups, with zero failures, cancellations or skips. Test-runner durations were 51.19 seconds fresh and 50.34 seconds after the populated upgrade. The nine-migration persistent compatibility profile passed 46 repeated cases. GitHub Actions runs the existing application, database and QA browser commands. It has no dedicated step for the three explicit execution profiles. No checkpoint CI run is available before publication.

Prisma added 76 project-local skill files in each of `apps/api/.agents/skills`, `apps/api/.claude/skills` and `apps/api/.windsurf/skills`, plus `apps/api/skills-lock.json`. These are owner tooling, outside the checkpoint. The repository-wide formatting command initially flagged 76 files from the installed tools. The gate was rerun with a temporary local ignore for those files and the original ignore file was restored byte for byte.

The December 29, 2026 checkpoint passed frozen dependency installation, peer compatibility, production dependency audit, lint, type checking, Prisma validation and client generation, both production builds, Docker Compose validation, and Git whitespace checks. The dependency audit reported no known production vulnerabilities. The application command passed 259 cases and deferred 29 database-only cases to the database command. The four browser commands passed 19 standard, 17 protected-local, 16 authenticated and 9 QA executions. The QA run included Chromium, Edge, Firefox and WebKit. These browser fixtures exercised authentication, responsive layout, keyboard operation, accessibility checks, private image restoration, and mixed-model conversation continuity.

The first standard PostgreSQL run hit two 15-second test timeouts. An isolated rerun passed all 103 cases in 8.37 seconds, with identical assertions and time limits. The checkpoint totals **346 distinct application and browser cases in 423 passing executions**, excluding 74 application/database overlaps and three browser repeats from the distinct count. The separate compatibility profiles and retries add no distinct cases. The 13 synthetic scenario groups ran twice for this checkpoint and twice independently during owner acceptance.

PostgreSQL remained healthy. All nine applied migration names and checksums matched the historical files. Prisma migration status exited 1 with only `20261228000000_request_execution` pending. Before and after the gate suite, the developer account, principal, conversation, message, image bytes, attachment references, run and archived ledger fingerprints matched. The persistent Windows pilot returned 200 for homepage, login, API liveness and readiness. Signed-out workspace access redirected to login and registration returned 404. The approved launcher confirmed the sole eligible pilot, both models and their unchanged budgets, closed registration, and both local admission ceilings disabled.

## Changed-file inventory

```text
AGENTS.md
README.md
apps/api/prisma/migrations/20261228000000_request_execution/migration.sql
apps/api/prisma/schema.prisma
apps/api/scripts/check-request-execution.mjs
apps/api/scripts/request-execution-operator.mjs
apps/api/scripts/request-execution-worker.mjs
apps/api/scripts/test-db.mjs
apps/api/src/modules/auth/application/authenticated-executor.ts
apps/api/src/modules/auth/authenticated-module.ts
apps/api/src/modules/auth/infrastructure/auth-config.ts
apps/api/src/modules/auth/infrastructure/authenticated-generation.ts
apps/api/src/modules/auth/infrastructure/execution-mode.test.ts
apps/api/src/modules/auth/infrastructure/execution-mode.ts
apps/api/src/modules/auth/infrastructure/generation-diagnostics.ts
apps/api/src/modules/auth/infrastructure/prisma-auth-repository.ts
apps/api/src/modules/auth/infrastructure/request-execution-fixture.ts
apps/api/src/modules/auth/infrastructure/request-execution-store.ts
apps/api/src/modules/auth/infrastructure/request-scoped-generation.ts
apps/api/src/modules/auth/presentation/authenticated-controller.ts
apps/api/src/modules/conversations/application/contracts.ts
apps/api/src/modules/conversations/application/persistent-generation.ts
apps/api/src/modules/conversations/infrastructure/generation-admissions.ts
apps/api/src/modules/conversations/infrastructure/prisma-conversation-repository.ts
apps/api/src/modules/generation/application/generation-engine.ts
apps/api/src/modules/generation/presentation/sse-transport.test.ts
apps/api/src/modules/generation/presentation/sse-transport.ts
docs/ARCHITECTURE.md
docs/PHASE07_OPERATIONS.md
docs/PHASE11B2_REQUEST_SCOPED_EXECUTION.md
docs/PHASE11D_RELEASE_CHECKLIST.md
docs/ROADMAP.md
docs/SECURITY.md
docs/TESTING_STRATEGY.md
docs/adr/0011-request-scoped-generation.md
```

The existing generated `apps/web/next-env.d.ts` working-tree edit was preserved byte for byte and is outside Phase 11B.2.
