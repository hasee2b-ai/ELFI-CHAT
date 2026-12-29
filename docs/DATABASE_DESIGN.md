# ELFI CHAT database design — Phase 06

Phase 11B.3 adds `ImageUpload` and `ImageUploadChunk` for short-lived ownership, bounded claims, chunk ordering and completion receipts. The published Windows pilot remains at nine applied migrations. [Migration and rollback](PHASE11B3_SECURE_RELAY_AND_UPLOADS.md)

Phase 09 creates AuthThrottleBucket and two indexes on the new table. Existing records and constraints are preserved. A pass removes at most 200 expired buckets. Shard-scoped serialization protects allocation. Session validity uses the database clock. Attachment maintenance selects from the 256 oldest expired candidates and processes up to 16 owners per pass with the existing owner lock and reference check.

## Phase 08D fork provenance and read paths

`20261217000200_conversation_interactions` adds an assistant-only inherited marker and nullable inherited reasoning selection. Existing messages remain ordinary messages. A fork copies only canonical completed turns, preserves the chosen answer and recorded effort, and inserts one new user message and assistant run. Copied history has no generation run or admission, original run ID, timing, or usage. Its ordered user and inherited assistant rows form adjacent pairs. The original conversation is independent and can be deleted without breaking the fork. The same transaction that checks the admission fence and owner lock verifies the source, blocks active generation and persists the fork and its first run.

Search uses PostgreSQL case conversion and parameterized literal substring matching, with owner/activity and conversation/sequence indexes narrowing its scope. A bounded keyset query returns one result per conversation, and a lateral lookup returns at most one matching snippet per result. There is a 2.5-second statement timeout. Substring matching can still scan text within the owner’s history. No extension is required by this release. Measure larger owner histories before adopting a trigram index. Export checks size before loading text under a repeatable-read snapshot.

## Phase 08C management migration

The additive `20261217000100_conversation_management` migration adds nullable `Conversation.pinnedAt`, a pinned-first history index, and `DeletedGenerationAdmission`. Existing conversations default to unpinned. The composite owner/key primary key preserves deduplication. Owner/time and time indexes serve rolling and UTC-day admission windows.

Deletion locks the principal and the owned conversation, checks for active runs, and archives the owner, idempotency key, request fingerprint, accepted time, and reported numeric usage. Phase 08E.1 also retains the model ID and reported reasoning and cached token subsets when known. The same transaction deletes the conversation, messages, and generation runs. The archived row excludes conversation and message IDs, titles, content, image bytes, and reasoning effort. It retains the original accounting and idempotency lifetime. Admissions and deletion share a principal row lock, and quota queries read both tables in a single statement so deletion cannot refund capacity. The existing ownership foreign keys and active-run constraint remain unchanged.

## Phase 08B regeneration persistence

The existing schema supports append-only attempts. Each `GenerationRun` has one unique assistant message, and a user message already has a one-to-many run relationship. An accepted retry reuses that user reference, creates one assistant row at the next conversation sequence, and keeps all earlier responses and run records. The transaction checks the latest target after it locks the conversation by updating its sequence allocator. Failed or competing admissions roll back the allocation. Existing composite ownership and message foreign keys, owner-key idempotency, and active-run uniqueness remain in force.

Restoration reads attempts in message-sequence order. For later provider context, each preceding user turn contributes the latest completed nonempty attempt. Regeneration excludes the entire target turn from preceding context, then appends the original user text once. No schema change or migration is needed.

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

## Phase 08E private image persistence

The additive image migration creates `ImageAttachment` and `MessageImage`. PostgreSQL stores normalized JPEG/PNG bytes once, with an owner, digest, dimensions, filename, size, and draft expiration. Ordered reference rows enforce the same principal on the attachment and conversation through composite foreign keys. Generation acceptance, draft removal, cleanup, and deletion serialize on the owner row. Referenced images survive forks without duplicated bytes. Deletion reclaims unreferenced finalized bytes, while the existing ledger retains only accounting. A periodic bounded owner sweep and subsequent uploads remove expired stages. The initial storage budget is 100 MiB and 256 objects per account. Large-scale deployment should measure database and backup growth before choosing an external private storage adapter.

## Phase 08E.1 additive model metadata

The migration adds nullable UserAccount.preferredModelId, Message.inheritedModelId, and reasoning and cached token subsets on active and archived run accounting. Archived admissions also retain the model ID when known. Existing values remain untouched. GenerationRun.modelId records both the requested and dispatched identifier, which are identical because dispatch is direct and never falls back. Copied canonical assistant turns retain known model IDs without creating runs, usage, or timing. PostgreSQL checks enforce subset bounds and restrict inherited model IDs to inherited assistant messages.
