# ELFI CHAT product requirements

Phase 07 provides registration, login, logout and an authenticated workspace. Email remains unverified. Registration and paid generation default to disabled. Any paid pilot requires approved accounts and a server-owned daily ceiling.

The Phase 05 completion checkpoint adds genuine reasoning selection for the protected international SenseNova model using the owner-supplied wire contract. The five options are Instant, Low, Medium, High, and Max, with High as the default. The owner confirmed successful manual live use of all five options on the configured international account.

## Phase 06 delivery boundary

The protected local composition now persists owned text conversations, ordered messages, generation outcomes, measured timing, and provider-reported usage when available. History loads after local-session establishment and can be restored across reloads without another provider request. The normal production API remains health-only, and production authentication is reserved for Phase 07. New chat remains unsaved until an accepted generation. Browser draft and active stream state remain transient. The newly supplied SenseNova thinking and multimodal parameter documentation informs later authorized work; no reasoning selector, image input, or tool feature was added in Phase 06.

## Phase 05 evidence gate

Phase 05 uses one explicitly configured SenseNova preview model in a protected local session. An authorized international live request verified account access and incremental answer text for `sensenova-6.8-flash-lite`; that request provided no usage event. The completion checkpoint implements the owner-supplied reasoning contract, fulfilling the mandatory selector requirement for the configured international account. No public production inference is enabled.

## Phase 04 delivery boundary

The backend now has a provider-independent generation engine, explicit run lifecycle, bounded process-local safeguards, and a test-only exercised SSE writer. The production API still exposes no generation endpoint, and the frontend still states that AI responses are unavailable. SenseNova model entitlement, exact thinking controls, upstream cancellation behavior, and reasoning-data policy remain Phase 05 evidence gates. In-memory request counts are not token quotas or cost accounting.

## Phase 03 delivery boundary

The approved core chat interface includes an editable multiline composer, honest generation-unavailable state, conversation transcript components, and safe Markdown/code presentation. The normal application makes no AI request and shows no fictional messages. Isolated test fixtures may exercise submission and message states. Provider-supported thinking controls remain required for a later phase, but the UI must hide them until exact parameters and model capabilities are verified.

## Product and audience

An authenticated, personal AI workspace for people who need fast, readable, persistent conversations. The first release is text chat with SenseNova; enterprise controls, billing, tools, and multimodal composer are later work. Success means reliable streaming, recoverable failures, clear ownership, accessible interaction, and a distinctive restrained interface.

## Functional requirements

- Sign in/out and secure sessions. Each user sees only their own conversations.
- Create, rename, delete, search, and paginate conversations; group the sidebar by local-calendar date.
- Send text, stream final assistant content, stop a generation, edit a user message, and regenerate an assistant response. Editing creates a new branch from that message; retain prior versions for audit and navigation.
- Select only enabled models. Show a thinking control only after exact provider parameters, accepted values, and account behavior are verified for that model. The selector remains absent pending its separate checkpoint.
- Render safe Markdown and highlighted code; copy message/code. Responsive desktop/tablet/mobile, keyboard operation, light/dark/system theme.
- Persist completed and interrupted runs and usage when reported. Search is scoped to the owner.

## Experience contract

Every mutation has pending, success, failure, and retry states; empty conversations and no search results are distinct. Send is disabled for blank input, invalid model, quota exhaustion, or an active run in the same conversation. Stop is available only while active. Navigation may leave a run active on the server; reopening shows its stored status and content. A disconnected browser may reconnect to status but must not assume stream replay.

## Nonfunctional targets

WCAG 2.2 AA; no horizontal scroll at 320px; keyboard and reduced-motion support. Establish measured p95 API, first-token, and error-rate baselines before numerical SLOs. Security, backup recovery, and cost controls are release gates. No fabricated model behavior or placeholder controls.

## Open product decisions

The owner selected Vercel Hobby and prefers Neon Free for initial deployment, subject to plan eligibility, infrastructure compatibility, and safe operational limits. Public enrollment and paid inference require separately reviewed activation. The [Phase 11A policy record](PHASE11A_PRODUCTION_POLICIES.md) proposes initial ceilings and a recent-turn context window for Phase 11B. These proposals do not alter stored conversation history or current pilot access.

Authentication method and deployment region/provider need approval before implementation. Retention period, deletion policy, budget per user, and whether to retain provider reasoning need policy decisions. Default: do not store or display reasoning; store final answer only.
