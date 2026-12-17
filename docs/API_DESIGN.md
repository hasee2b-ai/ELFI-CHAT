# ELFI CHAT API design

The opt-in Phase 07 API mounts the five `/v1/auth` registration and session operations, registration availability, and owner-scoped model, conversation, message and generation routes. POST `/v1/runs` retains versioned SSE. All mutations require the configured Origin, JSON and `X-Elfi-Request: 1`. See [ADR 0008](adr/0008-authenticated-accounts.md).

`GET /local/models` advertises configurable reasoning as `thinking: {kind: "effort", values, default}` for the documented international model. The protected `POST /local/runs` accepts optional `reasoningEffort`. Unknown values and wrong types return 400; valid values unsupported by the model return 422. Omission resolves to the catalog default when supported and preserves the provider's prior request behavior otherwise. The effective value is part of the idempotency fingerprint. Owned assistant history includes `reasoningEffort` when explicitly recorded and omits it for historical or unspecified runs. SSE output stays unchanged.

The protected run route returns HTTP 429 and a seconds-valued `Retry-After` header for local `QUOTA_EXCEEDED`. The exact allowed browser origin can read this header. Concurrency rejection has its own code and no estimated retry time. The allowance is ten admitted requests per trusted principal in a rolling hour. Each admission expires individually, and a process restart clears the in-memory allowance. Failed or cancelled admissions consume a slot. Requests rejected before reservation do not consume a slot or invoke the provider. The browser retains the draft and does not retry automatically.

## Phase 06 protected local conversation contract

These routes exist only in the separate loopback process and require the existing session, exact Origin, custom header, and server-established principal. Production `AppModule` has no conversation or inference route.

| Route                                                              | Contract                                                                                                                                                                                                |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /local/conversations?limit=20&cursor=...`                     | Owner-scoped summaries ordered by activity and UUID; maximum 50; opaque keyset cursor. No message bodies.                                                                                               |
| `GET /local/conversations/:id?limit=20`                            | Owned conversation and newest ordered message page; 404 for missing and other-owner IDs.                                                                                                                |
| `GET /local/conversations/:id/messages?limit=20&before=<sequence>` | Earlier owned messages with bounded pagination and `nextBefore` when more exist.                                                                                                                        |
| `POST /local/runs`                                                 | `{modelId,text,conversationId?}` plus `Idempotency-Key`. The server rebuilds bounded context from owned stored messages; it rejects client-supplied history, owner IDs, provider URLs, and credentials. |

Acceptance commits conversation, user message, assistant placeholder, and pending run before SSE begins. Version 1 `run.started` adds optional validated `conversationId`, `userMessageId`, and `assistantMessageId` fields. Existing event order and terminal semantics remain. Same-key replay receives 409 with no second provider call or stream replay. A context limit returns a safe 422. A storage failure returns a safe 503 before headers or `run.failed` with `STORAGE_UNAVAILABLE` after headers. The frontend never receives Prisma types or provider-specific wire formats.

## Phase 05 protected local protocol

The separate loopback server exposes `POST /local/session` (runtime access-secret exchange), `GET /local/session` (session status), `GET /local/models` (one configured candidate), protected conversation reads, and authenticated `POST /local/runs` (Phase 04 versioned SSE). It is launched only by `start:local-inference`, fails closed outside explicit development configuration, and is absent from production `AppModule`. The browser sends `credentials: include`, an exact loopback Origin, and `X-Elfi-Local: 1`; a short-lived HttpOnly, SameSite=Strict cookie supplies the local session. CORS is not authentication. Stop aborts the active fetch; there is no run-ID cancellation endpoint.

The configured model is documented by SenseNova but may still be inaccessible to the account. No thinking request field is sent and no thinking control is exposed because the official guides do not verify one. The adapter sends `model`, `messages`, `stream: true`, and `max_tokens: 2000` to the fixed documented HTTPS chat endpoint. It rejects redirects and malformed or oversized SSE frames, strips reasoning deltas, maps documented HTTP error categories to safe codes, and passes only actual prompt/completion usage. Details and gaps: [SenseNova evidence](SENSENOVA_EVIDENCE.md).

## Phase 04 internal streaming contract

The generation engine and `handleGenerationStream` adapter are implemented but **not mounted in the production Nest app**. The adapter accepts an already parsed request body and a trusted server-supplied principal; it is exercised by tests and the separate protected loopback composition. A future authenticated controller must enforce body limits, session and ownership rules before calling it. No production browser-accessible generation or cancellation route exists.

Request shape: `{modelId, messages:[{role:"user"|"assistant", content}]}` with the last message from the user. Unknown fields, empty text, unsupported roles, oversized messages, and unverified model IDs are rejected. `Idempotency-Key` is 8–128 ASCII letters, digits, `_`, or `-`, scoped to the trusted principal. The model catalog has no production entries. Limits measure UTF-8 bytes and JavaScript string length, **not provider tokens**.

SSE uses UTF-8 `text/event-stream`, `Cache-Control: no-cache, no-transform`, and `X-Accel-Buffering: no`. Each frame has `id: <sequence>`, `event: <type>`, and one JSON `data:` line with `version:1`, `runId`, and `sequence`. Implemented events: `run.started`, `message.delta` (`content`), `usage` (only fields actually reported), `run.completed`, `run.cancelled`, and `run.failed` (stable safe `code`). `run.completed`, `run.cancelled`, and `run.failed` are terminal. Sequence starts at 1 within a run. No reasoning content event is defined. Unknown provider events fail safely; unknown protocol events must be ignored by clients rather than executed. Phase 06 adds protected conversation and message retrieval, but no SSE replay or standalone run lookup.

Example internal frame (illustrative identifier, not a provider response):

```text
id: 2
event: message.delta
data: {"version":1,"type":"message.delta","runId":"<server-generated-uuid>","sequence":2,"content":"Hello"}

```

Before SSE headers, validation/admission errors return `{error:{code,message,requestId}}` with 400, 404, 409, 422, 429, or 503 as appropriate. After headers, failures use one safe terminal SSE event where delivery remains possible. Client disconnects cancel the local session. The protected browser client uses `fetch` with a POST body and streaming response parser; native `EventSource` is unsuitable for arbitrary POST bodies and custom headers. A separate authenticated cancel endpoint requires an ownership check in a later phase.

## Future authenticated API (proposed, not mounted)

Version prefix `/v1`; JSON responses use `{data, meta?}` and errors `{error:{code,message,requestId,details?}}`. Stable machine codes; no raw upstream body. Validate path, query, body, and response contracts. Auth via secure session cookie and CSRF token for mutations. All resource access owner-scoped.

| Endpoint                                     | Purpose                                             |
| -------------------------------------------- | --------------------------------------------------- |
| `GET /v1/models`                             | Enabled model catalog and verified UI capabilities  |
| `GET /v1/conversations?cursor=&q=`           | Cursor page and owner-scoped search                 |
| `POST /v1/conversations`                     | Create                                              |
| `GET/PATCH/DELETE /v1/conversations/:id`     | Read, rename, soft-delete                           |
| `GET /v1/conversations/:id/messages?cursor=` | Versioned message page                              |
| `POST /v1/conversations/:id/runs`            | Send text; `Idempotency-Key`; streamed SSE response |
| `POST /v1/runs/:id/cancel`                   | Idempotent cancellation                             |
| `POST /v1/messages/:id/revisions`            | Edit and create a new branch                        |
| `POST /v1/messages/:id/regenerations`        | Generate alternate assistant reply                  |
| `GET /v1/runs/:id`                           | Reconcile terminal/active state after navigation    |
| `GET /health/live`, `/health/ready`          | Process and dependency health                       |

SSE events: `run.started`, `message.delta` (final content only), `usage`, `run.completed`, `run.cancelled`, `run.failed`, plus keepalive comments. Each carries run ID and monotonically increasing sequence; terminal event is authoritative, and client reconciles through `GET /runs/:id` on disconnect. No promise of historical SSE replay. Idempotency key is scoped to user+operation and stores the resulting run; same key/different body returns conflict. One active run per conversation; concurrent submissions receive 409 with current run ID. Use 400 validation, 401 unauthenticated, 403 forbidden when distinguishable, 404 owner-hidden resource, 409 conflict, 429 quota/rate, 502/503 upstream. Do not retry partial streams.

Provider evidence and capability policy: the [official installation guide](https://github.com/OpenSenseNova/SenseNova-Skills/blob/main/INSTALL.md) distinguishes international `https://token.sensenova.ai/v1` from mainland China `https://token.sensenova.cn/v1`, identifies `sensenova-6.8-flash-lite` as the current Flash-Lite identifier, and says the former 6.7 endpoint is unavailable. The [6.8 API guide](https://github.com/OpenSenseNova/SenseNova6.8/blob/main/API.md) documents Bearer authentication, `stream: true`, `data:` frames with `delta.reasoning` and `delta.content`, usage-only event, `[DONE]`, and error object `{error:{message,type,code}}`; it labels 6.8 Flash Lite preview. The local catalog permits only that 6.8 candidate. The owner's later supplied documentation describes `thinking.type` and `reasoning_effort` values, and the request mapping is implemented and fixture-tested. The owner confirmed manual live use of all five options on the configured international account. No exact context-window size, numeric rate limits, provider cancellation guarantee, or tool-calling wire format has been verified for this app. The completion checkpoint now exposes the documented international capability. The mainland China catalog continues to report it as unverified. See [evidence](SENSENOVA_EVIDENCE.md).
