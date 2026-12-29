# Phase 07 authentication operations

The existing Windows pilot stays on the persistent executor and its nine applied migrations. Use the approved pilot launcher for a restart. The migration commands below are historical setup steps. Use disposable [execution profiles](PHASE11B2_REQUEST_SCOPED_EXECUTION.md) and [relay/upload profiles](PHASE11B3_SECURE_RELAY_AND_UPLOADS.md) for the two pending migrations. Prisma migration status on the pilot should exit 1 with `20261228000000_request_execution` and `20261229000000_image_upload_sessions` pending.

## Windows loopback development

From the repository root, with the existing ignored database configuration in `apps/api/.env`:

```powershell
docker compose up -d --wait postgres
node apps/api/scripts/test-db.mjs --upgrade
pnpm --filter @elfi-chat/api exec prisma migrate status
pnpm --filter @elfi-chat/api exec prisma migrate deploy
pnpm --filter @elfi-chat/api build

$env:NODE_ENV = "development"
$env:HOST = "127.0.0.1"
$env:PORT = "4000"
$env:WEB_ORIGIN = "http://127.0.0.1:3000"
$env:ELFI_AUTH_ENABLED = "true"
$env:ELFI_AUTH_HTTP_LOOPBACK = "true"
$env:ELFI_AUTH_REGISTRATION = "true"
$env:ELFI_AUTH_PAID_INFERENCE = "false"
pnpm --filter @elfi-chat/api start
```

In a second PowerShell:

```powershell
$env:ELFI_AUTH_WEB = "true"
$env:ELFI_AUTH_API_PORT = "4000"
$env:ELFI_AUTH_HTTP_LOOPBACK = "true"
$env:NEXT_PUBLIC_ELFI_LOCAL_INFERENCE = "false"
pnpm --filter @elfi-chat/web exec next dev --hostname 127.0.0.1 --port 3000
```

Visit `http://127.0.0.1:3000/register` and submit a strong test password. The browser sends the request immediately and shows the loading button for at least 2.5 seconds after submission on successful requests. The generic acknowledgement leads to `/login`, where you can sign in. Reload `/app` to confirm restoration. Open Account options to check your email and sign out, then use Back to verify that private content stays inaccessible. Register a second account and confirm each workspace is separate. Set `ELFI_AUTH_REGISTRATION=false` and restart Nest to close registration. The onboarding identifier is an unverified email, and no email is sent.

The original `start:local-inference` flow retains its own cookie, access secret, port and data. Serve the opt-in local workspace in a separate web process with `ELFI_AUTH_WEB=false` and `NEXT_PUBLIC_ELFI_LOCAL_INFERENCE=true`. Its configured origin must match the existing loopback contract.

## Account and executor limits

An opaque token exists only in the HttpOnly cookie. The production cookie is Secure and host-only. Sessions expire after 30 minutes of inactivity or 12 hours absolute. Up to five active sessions per account are retained. Logout revokes the cookie in PostgreSQL. Authorization checks the account's disabled state on every request, including bounded checks on streams. For operator disablement, set `disabledAt` and revoke all active sessions for that account in the same database transaction.

Authenticated inference requires a separately authorized pilot. A restricted operator must verify the account out of band, identify the immutable account ID, and update only that account's `generationEnabled` to true in PostgreSQL. Use a parameterized, audited operator transaction and verify exactly one changed row. The provider process then also requires approved regional credentials, model, explicit `ELFI_AUTH_PAID_INFERENCE=true` and a positive, owner-approved `ELFI_AUTH_DAILY_CEILING`. No administrative entitlement endpoint is exposed. Keep the switch false during ordinary manual acceptance.

The single authenticated executor uses a dedicated lock and durable epoch. Rolling per-owner and UTC-day global admissions use durable runs. Provider cancellation and billing remain upstream concerns. Authentication login and registration throttles persist across restarts. There is no email recovery, email verification or MFA in this phase. Validate a real TLS ingress, cookie handling, streaming disconnect propagation and forwarded-request policy before any public deployment.

## Gate C owner pilot

Use the existing ignored backend database and local-inference environment files. The pilot launcher reads only the database URL and the approved international Flash-Lite provider settings from those files. Registration is closed and the executor permits only the selected account's authenticated principal. The launcher refuses an active entitlement on a different account and never revokes one automatically.

```powershell
pnpm --filter @elfi-chat/api build
$env:ELFI_AUTH_PILOT_ACCOUNT = Read-Host "Approved existing account email or UUID"
node apps/api/scripts/start-auth-pilot.mjs --check
node apps/api/scripts/start-auth-pilot.mjs --grant
$env:ELFI_AUTH_PAID_INFERENCE = "true"
node apps/api/scripts/start-auth-pilot.mjs --start
```

Stop the previous authenticated API process before `--start`, which binds port 4000 on loopback. Keep the existing account frontend on `http://127.0.0.1:3000`. The default ceilings are five admissions per UTC day globally and ten per rolling hour per account. The approved Windows pilot disables both ceilings through the Phase 11A setting below. One authenticated run can execute at a time. Rejected submissions preserve the draft. To close the pilot, stop its process and restart the ordinary authenticated API with registration and paid inference off.

Sign in from the account login page, select a reasoning effort, and submit one short message. Refresh after completion and reopen the saved conversation from the sidebar. Sign out and verify the private workspace redirects to login. Use a separate existing non-entitled account to verify that the pilot conversation is absent and Send is unavailable.

## Verification

Run the repository quality gates, `pnpm test:e2e:auth`, and the isolated upgrade command above. The account browser fixture enables a deterministic provider for its disposable database only. Local and standard browser suites retain their own configurations. Screenshot artifacts stay under ignored `test-results/auth`.

The owner manually accepted registration, login, the registration loading and redirection flow, the account dropdown, restored sessions, sign-out, and live authenticated chat through the approved pilot. Automated generation uses fixtures. No live provider request was made for this checkpoint.

The ordinary authenticated startup keeps registration and paid inference off. The explicit loopback pilot retains the approved account restriction and admission policy. Production HTTPS ingress and Secure cookie transport still need verification. Email is an unverified identifier. Email ownership and account recovery need a reviewed verification and delivery workflow before public enrollment. Throttles are durable and use the socket peer. A local proxy shares the address bucket. Forwarded headers are ignored. Cancelling locally does not guarantee upstream cancellation or billing behavior. Physical mobile keyboard and manual screen-reader review remain outstanding.

## Phase 08E.1 Flash rollout

The approved loopback development pilot may set `ELFI_AUTH_PILOT_NO_DAILY_LIMIT=true` in its launch shell. This flag is accepted only through the restricted launcher with development mode, the loopback listener and origin, registration disabled, and an existing approved principal. The launcher reports a null daily ceiling, today's recorded admissions, and rolling usage. The original five-admission daily ceiling remains the launcher default when the flag is unset or false. Normal authenticated execution continues to require a positive configured daily ceiling and rejects the development override.

## Phase 11A pilot admission override

Set the owner-approved quota mode and output budgets in the launch shell before calling the existing Windows host launcher:

```powershell
$env:ELFI_AUTH_PILOT_NO_ADMISSION_LIMITS = "true"
$env:ELFI_AUTH_FLASH_OUTPUT_TOKENS = "2000"
$env:ELFI_AUTH_FLASH_STANDARD_OUTPUT_TOKENS = "4096"
$env:ELFI_AUTH_FLASH_HIGH_MAX_OUTPUT_TOKENS = "8192"
$env:ELFI_AUTH_FLASH_LITE_OUTPUT_TOKENS = "2000"
$env:ELFI_AUTH_FLASH_LITE_STANDARD_OUTPUT_TOKENS = "2000"
$env:ELFI_AUTH_FLASH_LITE_HIGH_MAX_OUTPUT_TOKENS = "2000"
& ".\test-results\restore-pilot-host.ps1"
```

This mode disables both admission checks only for the authenticated development pilot at `http://127.0.0.1:3000`, with registration closed and a single approved principal. The launcher reports both ceilings as null and continues reporting recorded UTC-day admissions. The legacy daily-only override is still supported. Set both override flags to false before starting a capped pilot directly through `apps/api/scripts/start-auth-pilot.mjs`. Previously recorded work still counts when ceilings are restored.

Both models share the durable ledger. Failed admitted runs and deleted conversations still count. Usage records, idempotency, concurrency, provider limits, entitlements, image bounds and deadlines remain in force. In the approved pilot, Flash uses 4,096 tokens for Instant and Low and 8,192 for High and Max. Flash Lite stays at 2,000 for all efforts.

The launcher defaults to Flash-Lite alone. For an explicitly approved live Flash smoke test, set ELFI_AUTH_FLASH_69=true alongside ELFI_AUTH_PAID_INFERENCE=true in the existing restricted pilot shell before running start-auth-pilot.mjs --start. Confirm the launcher lists both models and there is an admission remaining. Select Flash and Instant in a fresh conversation and submit one short text prompt. Stop on failure. Flash is currently text-only in ELFI CHAT. Any separately authorized image test must use Flash Lite. Clear ELFI_AUTH_FLASH_69 or set it false and restart to withdraw Flash without removing Flash-Lite or old attribution.

The shared generation policy is 60 seconds of validated upstream inactivity and 120 seconds overall for all supported request shapes and reasoning levels. The Next.js relay timeout is 150 seconds. The pilot launcher reports the effective rolling ceiling and both output tiers for each model. When rolling enforcement is active, `ELFI_AUTH_ROLLING_CEILING` permits 1–10. The [higher Flash settings](PHASE11A_PRODUCTION_POLICIES.md#model-and-reasoning-budget-review) are authorized for the existing loopback pilot only. The runtime defaults elsewhere are 2,000 tokens per tier. The launcher disallows `NODE_ENV=production`. Existing input, image and memory limits remain in force.

### Comparing application and provider timing

Correlate the API's generation_diagnostic records by run ID. Context and image loading are separate preparation durations. Acceptance and provider milestones are offsets from engine-session creation. Serialization and durable writes are step durations. The first diagnostic reports the engine result; a record with a persistence field reports the durable outcome. No headers means fetch did not resolve to an upstream response before termination. It does not identify DNS, connection, transfer or upstream queue/preprocessing latency individually. A valid frame can be a role-only frame. Only nonblank answer text sets first-answer time.

Start with one owner-approved application request using Instant and a small synthetic PNG in an empty conversation. If it fails, stop and review diagnostics. A direct-provider comparison needs separate approval for each paired scope. Use fresh equivalent prompts and the same small synthetic image, one request per model and modality being compared, on the fixed international endpoint. Run the paired application requests through the normal pilot admission path. Direct requests are a separate authorized diagnostic, never an alternate workflow for a quota-blocked application request. Capture status, time to headers, time to first valid frame and answer, finish reason, reported usage and model identity. Keep the server credential in the local runtime and store only sanitized results. Stop at the first useful difference or failure; do not retry automatically.
