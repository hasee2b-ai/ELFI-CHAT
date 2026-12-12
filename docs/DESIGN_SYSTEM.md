# ELFI CHAT design system direction

## Phase 02 implementation

Identity: a four-stroke geometric E mark, paired with a tightly spaced ELFI CHAT wordmark. The mark is supplied as an SVG favicon and inline UI graphic. It is decorative beside the named wordmark. The interface uses a system sans stack for labels and body, Georgia for the single editorial empty-state heading, and Consolas for future code. No external font request or new dependency is required.

Light tokens use canvas `#F5F3EF`, sidebar `#EFEDE8`, surface `#FCFBF8`, ink `#23221F`, border `#DCD6CC`, copper `#985A3C`. Dark tokens use canvas `#171716`, sidebar `#1E1E1C`, surface `#222220`, ink `#F0ECE5`, border `#393732`, copper `#D1A184`. Semantic CSS variables cover surfaces, hover/active, text, borders, accent states, focus, status colors, overlay, and selection. Components must use roles rather than literal palette values. Body and primary accent combinations target WCAG AA; browser contrast and accessibility review remains required.

Computed contrast against their intended backgrounds: light primary 14.35:1, secondary 7.79:1, muted 5.25:1, copper on surface 5.25:1; dark primary 15.24:1, secondary 10.70:1, muted 7.04:1, copper on surface 6.94:1. These are representative text combinations, not a full WCAG audit. Edge browser tests verified keyboard focus, drawer Escape/focus restoration, theme persistence, system preference changes, no page/console errors in the tested flow, and no horizontal overflow at five specified widths.

Spacing uses a 4px base with 4/8/12/16/24/32/48px steps. Corners are 4px for controls and 8px where a larger surface needs them. Desktop sidebar is 264px expanded and 72px collapsed; the content rail is at most 680px. Header height is 72px. Controls use 44px touch targets. Motion uses 140/190ms tokens and a reduced-motion override. Shadows belong only to overlays.

The current primitives are an accessible native appearance select, a 44px icon button, a skip link, and a geometric brand presentation. The desktop sidebar can collapse and expand. At 760px and below, the sidebar becomes a drawer with Escape, backdrop dismissal, focus containment/restoration, and body scroll lock. Light/dark choices persist in local storage; System clears the override and follows the OS through CSS media queries. The pre-hydration script applies a stored override before React runs. Avoid adding decorative or nonfunctional controls.

## Phase 03 design refinements (planned only)

- Refine or replace the native appearance dropdown with an accessible control whose keyboard and screen-reader behavior is verified.
- Make the collapsed sidebar's expand action easier to discover.
- Simplify the workspace header around actual conversations and remove footer content that no longer serves a purpose.
- Rebalance the content rail when the real composer and conversation workspace exist.
- Preserve the approved warm-neutral surfaces, copper accent, restrained typography, and honest interaction states.

Manual screen-reader testing and a broader accessibility audit remain open. Phase 02 browser tests do not establish comprehensive WCAG 2.2 AA compliance.

Identity: a quiet editorial workspace. Warm neutral canvas, ink text, a single muted copper accent for active actions, generous whitespace, precise dividers, little elevation. Use a highly legible sans for UI and a distinct restrained display face only where hierarchy benefits. No purple gradients, glow, glass, decorative cards, or oversized chat headings.

Define semantic tokens for canvas/surface, text primary/secondary, border, accent, danger, focus, code surface, and selection in light/dark themes; spacing on a 4px base; radii 4/8/12px; 1px borders; elevation only for overlays; durations ~120–200ms with reduced-motion override. Validate contrast rather than assuming palette compliance. Layout: desktop sidebar 264px, content measure about 760px, composer anchored within the content rail; tablet collapsible rail; mobile full-screen drawer and safe-area aware composer. These are design starting points, subject to browser review.

Components: sidebar/date groups/search/new action; header/model menu and capability-derived thinking menu; message list with streaming status; Markdown/code surfaces with copy; editable user message; assistant retry/regenerate; expandable composer/send/stop; account/theme menu; mobile drawer. Provide hover, focus-visible, active, disabled, pending, empty, and error states. Use icon plus text where meaning is ambiguous. Preserve scroll position during streaming unless user is at bottom. Announce new response and errors accessibly without reading each token. Keyboard: tab order, Escape for overlays, Enter sends and Shift+Enter adds newline (configurable), visible focus, sufficiently large touch targets.

Before implementation, produce a small token sheet and high-fidelity desktop/mobile mockups, then inspect real browser screenshots and keyboard behavior. Component defaults must be customized. Target WCAG 2.2 AA.
