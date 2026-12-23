# ELFI CHAT design system

The sign-in and registration routes share a split-screen layout. The atmospheric panel carries the ELFI wordmark and folds into a compact brand strip at 700px and below. The form uses existing local Plus Jakarta Sans and Inter assets, a 396px content limit, native email and password inputs, the shared appearance toggle, and a separate System reset action. The violet form tokens are scoped to these routes.

The public model cards use paired sculptural imagery with equal-height content areas. Editorial workspace illustrations keep the app’s copper and warm-neutral colors inside the landing palette. Local demos use native grouped radio inputs, visible selection and focus, and motion that respects reduced-motion preferences. See the [Phase 10.1 visual refinement record](PHASE10_1_LANDING_PAGE.md#owner-authorized-visual-refinement).

The public landing page uses scoped warm-white, violet, lavender, and peach tokens, with matching dark colors. Self-hosted Plus Jakarta Sans and Inter are limited to the public route. The workspace keeps its accepted warm-neutral and copper identity. See the [landing page design record](PHASE10_1_LANDING_PAGE.md) for visuals and asset provenance.

Account forms reuse the geometric mark, theme toggle, warm neutral surfaces, copper focus accent and editorial typography. Private conversations retain the existing workspace shell.

## Identity and typography

The four-stroke geometric E mark accompanies the ELFI CHAT wordmark and appears as an SVG favicon. It is decorative beside named text. The interface uses a system sans stack for body and controls, Georgia for the restrained empty-state heading, and Consolas or a platform monospace for code. No runtime font service is required. Keep the warm-neutral canvas, ink text, muted copper accent, precise dividers, and minimal elevation; do not use gradients, glass, glow, or decorative cards.

## Semantic tokens

`apps/web/src/app/globals.css` is the source of truth. Light: canvas `#F5F3EF`, sidebar `#EFEDE8`, surface `#FCFBF8`, ink `#23221F`, border `#DCD6CC`, copper `#985A3C`. Dark: canvas `#171716`, sidebar `#1E1E1C`, surface `#222220`, ink `#F0ECE5`, border `#393732`, copper `#D1A184`. Components consume semantic variables for surfaces, text, borders, accent states, focus, status, overlay, selection, and code tokens rather than repeating color literals.

Representative measured contrast: light primary 14.35:1, secondary 7.79:1, muted 5.25:1, copper on surface 5.25:1; dark primary 15.24:1, secondary 10.70:1, muted 7.04:1, copper on surface 6.94:1. These combinations do not constitute a full WCAG audit.

Spacing follows a 4px base with 4/8/12/16/24/32/48px steps. Touch controls use 44px targets. Corners use 4px for controls, 8px for raised surfaces, and 14px for the composer. Desktop sidebar widths are 264px expanded and 72px collapsed; the chat rail is 760px maximum. Header height is 72px. Motion uses 140/190ms tokens and a reduced-motion override. Shadows are reserved for overlays.

## Chat workspace

Conversation rows reserve a 44px action target. The three-dot trigger appears on desktop hover or focus and remains visible on touch devices. A top-layer popup keeps actions inside the viewport. Pinning moves the conversation above ordinary history. Rename and deletion use small focused dialogs with explicit Save or Delete and Cancel actions.

The protected composer shows a compact Reasoning effort control beside the model label when the catalog advertises the capability. Its menu pairs each level with a short description, marks the selection, and supports arrow keys, Home, End, Escape, and outside dismissal. The preference stays in workspace memory and applies to subsequent submissions. Restored messages carry requested metadata without adding a badge. The LatticeLoader remains an elapsed-time status indicator.

In the opt-in protected local composition, the composer shows the single configured model as a compact text label; it does not add a redundant selector for one choice. Controls are absent when the catalog does not advertise configurable reasoning. During generation the send action becomes an accessible Stop control; completion, interruption, and safe errors use text status rather than color alone. Streaming transcript updates are not announced token by token. The normal application still shows the unavailable notice until local access is explicitly enabled.

The assistant message uses an adapted React Bits LatticeLoader directly below its ELFI CHAT label. Its 3×3 orbit uses 5px round cells, a 2px gap, 90ms steps, copper working color, and no glow. A live, monotonic timer runs only while waiting for the first non-empty answer delta. “Responded in” reports time to first answer text; Response details show the total duration. Failure and cancellation have distinct terminal marks and labels. A failed assistant message also shows its safe explanation next to the indicator; unknown upstream details are not displayed. Reduced-motion mode stops the lattice animation while preserving readable status and the accurate timer. Historical messages retain frozen timing and no running interval. This is generation status, not evidence of provider reasoning time or configurable thinking controls. The source attribution and terms are in [React Bits license notice](third-party/REACT_BITS_LICENSE.md).

The empty workspace centers the ELFI mark, editorial heading, supporting text, composer, and notice as one compact group, with safe scrolling when vertical space is short. The labeled textarea grows to 208px, then scrolls internally. The send action stays at the bottom right at all widths. The composer remains reachable above mobile safe areas; its notice states that AI responses are unavailable and the draft remains. An active transcript scrolls independently of the header and bottom composer. User text uses a compact neutral surface; assistant Markdown reads as a document, without a large card. Code blocks use a bordered neutral surface, horizontal scrolling, and copy feedback. Browser fixtures exercise long content; the normal app contains no fictional messages.

The sidebar offers New chat and an honest empty-history state. The header says New conversation. Desktop collapse/expand and the mobile drawer remain functional; the drawer supports Escape, backdrop dismissal, focus containment/restoration, and body scroll lock. The header's compact sun/moon button toggles light and dark with a circular View Transition reveal when supported. System appearance lives in the account menu, standalone workspace sidebar, or authentication form. It clears the override and follows OS changes through CSS. Reduced motion and unsupported browsers switch immediately. Preferences persist in local storage, and a pre-hydration script applies a stored override. The reveal uses ELFI CHAT's semantic palette.

Assistant messages with settled answer text have a copy action beneath the response. The icon remains visible without hover, uses a compact control with the standard focus outline, and switches to a checkmark for about two seconds after a successful write. A live status announces success or failure in the same row. Interrupted and failed answers with retained text use the same action. Code blocks keep their own copy action.

The transcript follows new content while the reader is near the bottom. Moving more than 96px from the end suspends following. Coming within 48px or activating **Scroll to bottom** resumes it. The centered 44px jump button uses a reserved row above the composer so it stays clear of message actions as the composer expands. Activation moves immediately to the end and returns keyboard focus to the transcript. Reduced motion removes the visibility fade.

On authenticated chats, the latest settled assistant attempt offers **Regenerate response**. A failed empty attempt offers the retry action alone. Prior attempts remain in chronological order and retain their copy controls. The composer’s current reasoning selection applies to the new attempt.

## Accessibility and next review

The sidebar search opens a focus-managed dialog with the browser’s J access key available where supported. Result text is highlighted without using HTML injection. Earlier user messages have a small pencil action, with a local multiline editor and a short explanation that Send starts a fork. The existing conversation menu opens an export format dialog.

The desktop grid row is bounded by the dynamic viewport. The sidebar list and active transcript have separate scroll areas, with the header and composer remaining in view. The transcript also contains the absolutely positioned, visually hidden LatticeLoader status text, including for restored messages. A browser fixture exercises long restored conversations with timing data, a long history list, and an expanded composer. Physical mobile virtual keyboard behavior remains unverified.

Keep visible focus, sensible heading hierarchy, untrusted user text, safe links, a keyboard-scrollable code block, and status announcements that do not repeat every streamed token. Playwright checks theme behavior, drawer keyboard flows, reduced motion, console/page errors, and horizontal reflow at 1920, 1366, 1024, 768, 390, and 320px. Manual screen-reader testing, text zoom, and a broader WCAG 2.2 AA audit remain open.

Phase 08E uses a compact composer attachment action, ordered image previews, and a native viewport-bounded dialog with keyboard dismissal. Image drafts remain workspace-local, survive pre-admission rejection, and clear when accepted. Unsaved stages expire after 30 minutes. Starting a new chat or changing conversations preserves the workspace composer draft. Editing has a separate draft and sign-out clears workspace state.

Phase 08E.1 reuses the composer's keyboard-operable anchored menu for model choice and annotates saved answers with their known model. Changing a model preserves draft text and images, retains a supported reasoning selection, and announces a move to High when the old selection is incompatible.

## Phase 08F workspace refinement

The conversation uses the existing warm-neutral surfaces, muted copper, and centered reading rail. Related actions use 16px outline icons, 4px gaps, and 32px desktop controls with 44px touch targets. Sidebar rows reserve a fixed action column.

The header has one animated light/dark toggle. System appearance is available in account options, the standalone workspace sidebar, and authentication forms. The active composer uses 20px of bottom spacing with safe-area accommodation. Enter submits and Shift + Enter inserts a newline. Assistive technology can access the shortcut instructions.

An answer shows one generation timing indicator. Response details disclose first-answer latency, total response time, reasoning setting, and token fields actually reported. Images fit their intrinsic aspect ratios within bounded thumbnails. Draft removal sits over the thumbnail. Image privacy discloses that submitted images go to SenseNova.

Conversation search starts as a compact dialog with a 576px desktop maximum width and one focus treatment on the search field. Results grow within the available viewport, with the result pane owning its scroll. Native desktop scrollbars use a transparent track and themed thumb with a 6px Chromium width and Firefox thin styling. Touch and forced-colors modes keep the platform scrollbar. The transcript, sidebar, dialogs, and code blocks retain their own scroll boundaries.
