# Phase 07 authentication operations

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

The single authenticated executor uses a dedicated lock and durable epoch. Rolling per-owner and UTC-day global admissions use durable runs. Provider cancellation and billing remain upstream concerns. Authentication login and registration throttles reset on process restart. There is no email recovery, email verification or MFA in this phase. Validate a real TLS ingress, cookie handling, streaming disconnect propagation and forwarded-request policy before any public deployment.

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

Stop the previous authenticated API process before `--start`, which binds port 4000 on loopback. Keep the existing account frontend on `http://127.0.0.1:3000`. The global ceiling is five durable generation admissions per UTC day, with one authenticated run at a time and the existing per-account rolling limit. Rejected submissions preserve the draft. To close the pilot, stop its process and restart the ordinary authenticated API with registration and paid inference off.

Sign in from the account login page, select a reasoning effort, and submit one short message. Refresh after completion and reopen the saved conversation from the sidebar. Sign out and verify the private workspace redirects to login. Use a separate existing non-entitled account to verify that the pilot conversation is absent and Send is unavailable.

## Verification

Run the repository quality gates, `pnpm test:e2e:auth`, and the isolated upgrade command above. The account browser fixture enables a deterministic provider for its disposable database only. Local and standard browser suites retain their own configurations. Screenshot artifacts stay under ignored `test-results/auth`.

The owner manually accepted registration, login, the registration loading and redirection flow, the account dropdown, restored sessions, sign-out, and live authenticated chat through the approved pilot. Automated generation uses fixtures. No live provider request was made for this checkpoint.

The post-checkpoint local configuration keeps registration and paid inference off. The pilot remains an explicit loopback-only startup and retains the approved account restriction and admission limit. Production HTTPS ingress and actual Secure cookie transport still need verification. Email is an unverified identifier. Email ownership and account recovery need a reviewed verification and delivery workflow before public enrollment. Throttles are process-local, reset on restart, and currently use the socket peer. A local proxy therefore shares the IP bucket. Cancelling locally does not guarantee upstream cancellation or billing behavior. Keyboard and responsive browser checks do not replace a manual screen-reader, touch, and accessibility review.
