# ELFI CHAT API design (proposed, not implemented)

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

Provider evidence and capability policy: [6.7 guide](https://github.com/OpenSenseNova/SenseNova6.7/blob/main/API.md), [6.8 guide](https://github.com/OpenSenseNova/SenseNova6.8/blob/main/API.md). Both show `POST https://token.sensenova.cn/v1/chat/completions`, Bearer API key, `stream: true`, `data:` frames with `delta.reasoning` and `delta.content`, usage-only event, `[DONE]`, and error object `{error:{message,type,code}}`. Documented identifiers: `sensenova-6.7-flash-lite` and preview `sensenova-6.8-flash-lite`; 6.8 is explicitly preview. Both document image URL/Base64 input and token usage. Do not infer production availability from a sample identifier. No exact context-window size, numeric rate limits, provider cancellation guarantee, tool-calling wire format, or parameter that enables/disables thinking or sets reasoning effort was found in these guides. Their sampling tables describe modes but do not prove a mode-control parameter. Registry therefore sets `streaming=true`, `imageInput=documented`, `thinkingControl=none`, `reasoningEffort=[]`, `toolCalling=unverified`; preview disabled by default. Recheck platform documentation and account entitlements before implementation; the platform landing page was inaccessible during Phase 00. Never surface a thinking selector based on prose alone.
