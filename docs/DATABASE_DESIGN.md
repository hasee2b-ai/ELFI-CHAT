# ELFI CHAT database design — Phase 06

Phase 07 adds a typed account-to-principal foreign key, digest-only AuthSession records and a GenerationCoordinator epoch through additive migrations. Existing conversations, generation runs, ownership constraints, reasoning values and the active-run index are preserved.

The additive reasoning checkpoint migration `20261215000000_generation_reasoning_effort` adds an optional enum-valued `GenerationRun.reasoningEffort` with no default or backfill. Existing rows remain NULL. New capable runs record the effective requested effort in the acceptance transaction. This metadata describes the request and does not represent provider-internal activity.

The effective value participates in the durable fingerprint. On the capable model, omitted and explicit High have the same fingerprint. Historical keys remain reserved. An omitted value can match a pre-migration duplicate without assigning an effort to the historical run. An explicit effort on that historical key conflicts.

PostgreSQL is the durable source for protected local conversation history. The first application migration is `20261214072356_phase06_persistence`. It creates only `Principal`, `Conversation`, `Message`, and `GenerationRun`. Prisma 7.10.1 is the application data adapter. The normal production API still mounts no private-conversation or inference routes.

## Implemented records and ownership

| Record          | Purpose                                                                  | Key constraints                                                                                                                                                                                                                                                          |
| --------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Principal`     | Stable server-established owner UUID; currently `LOCAL_DEVELOPMENT` only | UUID primary key. No key, access secret, or login session is stored.                                                                                                                                                                                                     |
| `Conversation`  | Owner-scoped title and activity order                                    | FK to Principal; `(id, ownerId)` unique for composite run ownership; `(ownerId, lastActivityAt DESC, id DESC)` index; positive next sequence; nonempty title up to 120 characters.                                                                                       |
| `Message`       | Ordered untrusted text                                                   | FK to Conversation; role enum USER/ASSISTANT; positive sequence; unique `(conversationId, sequence)`; `(id, conversationId)` unique for same-conversation run FKs. A user message cannot be empty.                                                                       |
| `GenerationRun` | Durable accepted run and terminal result                                 | Composite owner/conversation and message/conversation FKs; unique `(ownerId, idempotencyKey)` and assistant-message association; one active run per conversation via reviewed partial unique SQL index. Nonnegative usage/timing; terminal status requires `finishedAt`. |

`GenerationRun` has nullable input, output, and total provider token counts. Missing provider usage remains `NULL`, never zero. `firstTextLatencyMs` and `totalDurationMs` are server monotonic measurements and are not provider reasoning time. `INTERRUPTED` is a durable recovery outcome for a previous process's unknown upstream result, not a second runtime state machine. User and assistant role association is validated by application creation flow and tests; a cross-table role check is not encoded in SQL. Deletion is restricted pending an approved retention policy.

## Write and stream boundaries

The protected local server uses a stable `LOCAL_PRINCIPAL_ID` UUID from ignored server configuration. It is not an authentication credential and is never accepted from a browser request. Changing it changes which conversations are visible. Phase 07 will map authenticated identities to principals without rewriting conversation ownership FKs.

Admission creates or verifies the owned conversation, allocates two sequence positions, creates user and empty assistant messages, and inserts a pending run in one serializable transaction. It commits before SSE headers and before any provider call. Unique constraints reject duplicate keys and simultaneous active runs. Same-key replay receives a safe conflict and never invokes the provider again; a completed stream is not replayed.

Text deltas are bounded in memory and sent immediately. Terminal completion, cancellation, timeout, or failure atomically updates the run, assistant content, available usage, and conversation activity. The update is conditional on a nonterminal status: first terminal outcome wins. Durable success is written before a successful terminal SSE event. If a crash occurs before the terminal transaction, uncheckpointed assistant text can be lost. No per-token writes, automatic provider retry, or exactly-once billing claim is made.

Provider context is rebuilt from owned, completed user/assistant pairs with nonempty assistant text, ordered by message sequence. Failed, cancelled, interrupted, and empty assistant output are excluded. Exceeding the configured message, character, or byte limits returns an explicit error; history is not silently truncated.

## Recovery and queries

The local process holds a PostgreSQL session advisory lock for its configured principal on a dedicated connection. It must acquire that lock before bounded startup recovery or accepting runs. A lost lock shuts admission and cancels local runtime sessions. Nonterminal rows are marked `INTERRUPTED` in batches only under exclusive ownership. This does not prove upstream processing or billing stopped. The process-local quota and concurrency limits remain nondurable.

Conversation summaries use `(lastActivityAt DESC, id DESC)` keyset pagination, maximum 50 per request. Message pages use strictly increasing sequence, retrieved in bounded reverse pages for the UI. Each query first verifies or filters by the trusted owner. Sidebar responses omit message bodies. Opening New chat does not create an empty record.

## Migration and test procedure

Review the SQL file before applying it. `pnpm db:validate`, `pnpm db:generate`, and `pnpm --filter @elfi-chat/api exec prisma migrate status` validate schema/client/history. `pnpm test:db` creates a uniquely named disposable database on a loopback PostgreSQL server, applies `prisma migrate deploy`, runs real database tests, and drops only that disposable database. Never point this test command at a remote or production database. `pnpm --filter @elfi-chat/api exec prisma migrate deploy` applies reviewed migrations to the developer database; do not use `db push` or destructive reset. The manually reviewed check constraints and partial unique index are in migration history. A Prisma migration-to-schema diff using an isolated shadow database was empty after the initial migration; review every future generated SQL migration for accidental removal of manually managed invariants.

## Later proposals, outside Phase 06

Production login sessions and identity mapping belong to Phase 07. Message revisions, branching, search, deletion, and image input belong to approved later work. Durable distributed quotas, billing, retention automation, and multi-instance recovery need separate requirements and migrations. No generic JSON or attachment table was added for the newly supplied multimodal documentation.
