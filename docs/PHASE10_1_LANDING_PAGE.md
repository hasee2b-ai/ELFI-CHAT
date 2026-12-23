# Phase 10.1 public landing page

## Consolidated checkpoint audit

The audit covers the owner-approved homepage, the 10.1A refinement, the 10.1B account layout, and the authenticated workspace refinements. The Phase 10 checkpoint remains its own commit. Phase 11 has its own authorization and begins only after publication and CI confirmation.

The QA fixture now reopens the mobile drawer before using the relocated account menu and verifies focus on the drawer trigger after dismissal. The image-to-text recovery test uses a dedicated synthetic account. Its first run correctly received a 429 after earlier tests exhausted the shared fixture account's allowance. Isolating the test preserves the configured quota and verifies successful text streaming after selecting New chat. Neither correction changes the pilot's admission policy.

The screenshot review identified malformed punctuation in one example and an illustrated avatar that still showed the previous header placement. The copy and avatar now match the accepted experience. The full-page visual test decodes offscreen images before capture so the screenshots show the complete examples. The public interactions remain local and illustrative.

The audit retained the existing Phase 10 [backup, recovery, and load evidence](PHASE10_QUALITY_ASSURANCE.md) because the schema and recovery implementation are unchanged. The disposable PostgreSQL gate verifies the migration chain, concurrent quota handling, fail-closed storage and lock errors, and rejection before generation admission. The developer database was checked without applying migrations or changing records.

### Final Windows host gate results

| Gate                                        | Result                                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`            | Passed with pinned pnpm 12.29.0.                                                                  |
| `pnpm peers:check`                          | Passed. No peer dependency issues.                                                                |
| `pnpm audit --prod`                         | Passed. No known production dependency vulnerabilities were reported.                             |
| `pnpm format:check`                         | Passed.                                                                                           |
| `pnpm lint`                                 | Passed.                                                                                           |
| `pnpm typecheck`                            | Passed for web and API.                                                                           |
| `pnpm test`                                 | 222 passed. The 24 database-configured cases were skipped here and executed in the database gate. |
| `pnpm test:db`                              | 64 passed on a disposable PostgreSQL database, including the 24 database-only cases.              |
| `pnpm build`                                | Passed for web and API.                                                                           |
| `pnpm test:e2e`                             | 19 passed on Edge, including the rebuilt public homepage and standalone workspace.                |
| `pnpm test:e2e:local`                       | 17 passed on Edge with deterministic protected-local fixtures.                                    |
| `pnpm test:e2e:auth`                        | 16 passed on Edge with the isolated multimodal account and registration-enabled fixtures.         |
| `pnpm test:e2e:qa`                          | Nine executions passed: six on Chromium and one each on Edge, Firefox, and WebKit.                |
| `pnpm db:validate`                          | Passed.                                                                                           |
| `pnpm db:generate`                          | Passed.                                                                                           |
| `docker compose config --quiet`             | Passed.                                                                                           |
| `git diff --check`                          | Passed.                                                                                           |
| Prisma migration status and database health | The developer schema was up to date with nine migrations and Compose PostgreSQL reported healthy. |

There were **304 distinct passing automated cases**: 222 unit/application, 24 database-only, 19 standard browser, 17 protected-local browser, 16 authenticated browser, and six QA. Forty database-gate cases overlap the application suite. Three QA executions repeat the same critical path in additional browsers. Failed intermediate runs and successful reruns add no cases to the count.

The final host run resolved the earlier dependency and Compose approval gaps. The historical Firefox page-creation crash did not recur on the normal Windows host. The first cross-browser run reached the account step in all four browsers and failed because the fixture still targeted the account control with the drawer closed. The corrected test passed on all four. The authenticated gate also passed after separating the synthetic account and restoring Docker Desktop after an interruption. No mandatory test category remained blocked.

The built homepage, account forms, and workspace passed responsive checks at 1920 × 1080, 1366 × 768, 1024 × 768, 768 × 1024, 390 × 844, and 320 × 568. The audit inspected actual light and dark screenshots and ran targeted automated accessibility checks. Physical-device input behavior, comprehensive assistive-technology review, production performance, and Vercel compatibility remain open. The release scan checked configured secret values and existing private account emails without printing them. The owner reference, launcher, test artifacts, and generated output stay outside the checkpoint.

## Phase 10.1B authentication appearance

The shared authentication layout uses scoped CSS gradients and the existing locally hosted fonts. Login and registration retain their existing submission code and server policies. The desktop form is centered in its own column, and the narrow form scrolls with the document. Registration captures use the disposable authenticated browser fixture. The approved loopback pilot keeps registration closed.

The authenticated test suite checks both routes at six viewport sizes in both themes and captures desktop, tablet, and mobile screenshots under `test-results/auth-10.1b`. Its interaction coverage includes password reveal and conceal, generic invalid credentials, appearance persistence and reset, and homepage navigation. The QA suite runs the existing axe rules on both forms in both themes.

The initial authenticated run passed 15 existing cases. The new login presentation case first found both the form alert and Next.js route announcer. Its final focused run passed after scoping the assertion to the form and using explicit 401 and 429 fixtures for the presentation check. That final run also passed the full appearance and viewport matrix and the short-viewport scrolling case. The unit run passed 215 cases. Formatting, lint, and both TypeScript checks passed through their local executables.

The resumed isolated database run passed 59 cases. Prisma validation, client generation, and the read-only migration status check passed. The database reported all nine migrations applied. The QA run passed eight of nine browser executions, including the axe scans of both auth routes in both appearances. Firefox crashed while opening its page, before navigation. The restarted pilot returned 200 for the homepage, login, and API readiness. Signed-out workspace access redirected, and registration returned 404.

The standard browser suite passed 18 cases and the protected-local suite passed 17. A separate Firefox launch reproduced the page-creation crash before navigation. The automatic approval review timed out for the frozen install, peer check, production dependency audit, and Compose CLI checks, so this refinement has no fresh results for those gates. The fixture builds and the local formatting, lint, type, unit, database, and browser commands ran through the installed executables.

## Owner-authorized visual refinement

The refinement keeps the original section order and typefaces. The hero uses a larger readable transcript and places its floating examples around the desktop preview. The model cards pair lavender orbital and peach ribbon artwork with the existing reasoning and pilot disclosures. The use-case and workspace bento grids show concrete prompts, an editor excerpt, a pinned search result, message and export affordances, and a synthetic attachment. The responsive showcase uses a museum facade conversation on desktop and trip planning on mobile.

The image showcase uses native grouped radios with three fixed examples. Selections change the local photo and the illustrated question and answer. The Flash Lite disclosure remains visible. All demonstration interactions stay in the browser. Motion is limited to short entrances and state changes, with reduced-motion support.

The four additional WebP assets are original ImageGen artwork produced for this refinement and exported from a four-panel sheet. `orbit.webp` and `ribbon.webp` are abstract model illustrations. `arches.webp` and `mug.webp` are synthetic photographs of a museum facade and ceramic cup. The four source files total 42,078 bytes. The owner reference remains separate from the shipped assets.

The live layout audit checks one device showcase and unique section headings. The baseline full-page capture and live viewport captures did not show the repetition reported in the scrolling image. The evidence is consistent with screenshot stitching.

The previous throttle-suite 503 appeared while a build was running and disappeared when the suite ran in isolation. Its original PostgreSQL or Prisma error was not retained. A new fixture holds the relevant advisory lock past the configured 750 ms lock wait and verifies a fail-closed 503 with no consumed attempt, followed by successful admission after release. The existing parallel-client test still requires exactly ten accepted attempts and a 429 with retry-after for blocked attempts. No throttle implementation or limits changed.

Before captures are under `test-results/phase10.1-before`. Refined pilot captures and individual sections are under `test-results/phase10.1-refined`. Production-build captures remain under `test-results/phase10.1`.

The final production-build Edge layout run recorded 400,846 transferred resource bytes and seven decoded same-origin images. The comparable Phase 10.1 full-suite sample recorded 443,637 bytes. Document navigation was 942 ms in the final refinement sample and 682 ms in the baseline. These are individual loopback runs taken while browser suites were active, so they do not establish a real-user latency change. The refined layout passed the requested viewport matrix in both themes. Targeted desktop axe checks passed in both themes.

Final verification recorded 215 unit cases, 59 PostgreSQL cases, 18 standard browser cases, 17 protected-local browser cases, 15 authenticated browser cases, and nine QA browser executions. That is 295 distinct cases after removing the suite overlaps described below. Frozen install, peer checks, production audit, formatting, lint, type checking, Prisma validation and generation, production builds, and Git whitespace checks passed. The fresh Compose CLI check was blocked by the automatic approval timeout. The running database responded to the isolated suite and database-backed API readiness returned 200.

The owner accepted the Phase 10 correction for authenticated workspace refresh. The separate local checkpoint is `930a197c6adf4d566125d20ed0fd0ed4b0a56b44`. The owner approved the consolidated Phase 10.1 scope for this audit. Publication and CI are required before Phase 11 begins.

## Design and content

The supplied `homepage-reference.png` informed the pale atmospheric color fields, floating example cards and editorial pacing. Original illustrations use the ELFI CHAT mark and warm copper workspace colors inside a separate violet, lavender and peach landing palette. The synthetic travel conversation ties the hero, image analysis example and responsive preview together. Reasoning controls demonstrate how Medium appears on Flash Lite. Their inputs only update the page. The examples illustrate tasks and do not assert improved speed or accuracy.

The account model section identifies Flash Lite as the default for eligible accounts and Flash 6.9 as a restricted pilot text option. ELFI CHAT temporarily offers image analysis only with Flash Lite because Flash 6.9 application-path image reliability remains unresolved. Image processing copy identifies SenseNova as the recipient of submitted analysis images. Existing provider and production acceptance gates remain in the [Phase 10 QA record](PHASE10_QUALITY_ASSURANCE.md).

The catalog advertises the application restriction to the composer. Flash 6.9 hides image controls and blocks image drops and pasted images. Switching models keeps draft and saved images available. The server rejects inherited images in follow-up, regeneration, and edit-and-resend requests for a text-only model before admission or dispatch. For a rejected follow-up, the workspace offers Flash Lite to retain image context or New chat to continue with the same text draft. This policy does not change the documented SenseNova 6.9 Flash provider capability.

The workspace uses distinct warm-neutral surfaces in place of structural dividers. Automatic reasoning changes use a screen-reader status, while draft guidance, validation, and genuine failures remain visible when relevant. The account menu opens upward from the sidebar footer and uses the session email for its identifier and avatar initial. The desktop sidebar closes to zero width with a 240 ms transition, restores focus to its header reopen button, and preserves the history scroll position. The mobile drawer remains modal, and reduced motion disables the transitions.

The restricted execution environment previously returned `EACCES` on outbound TCP before connecting to SenseNova. The normal Windows host subsequently passed credential-free DNS, TCP, and TLS checks, and the owner confirmed that live text generation recovered. This audit uses fixtures and does not change provider configuration, admission limits, or the approved pilot entitlement.

## Routes and data boundaries

| Route                | Behavior                                                                                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                  | Public product page in standard and account compositions. The protected-local composition retains its existing isolated workspace.                                               |
| `/login`             | Account sign-in and existing session handling in the account composition.                                                                                                        |
| `/register`          | Available only when the existing account registration policy permits it.                                                                                                         |
| `/app`               | Session-verified account workspace with private caching and indexing headers.                                                                                                    |
| `/workspace-preview` | Non-indexed standalone workspace for standard browser tests. The fixture requires `ELFI_TEST_WORKSPACE_PREVIEW=true` with authentication and protected-local inference disabled. |

The homepage uses the existing public registration availability flag when the account composition is enabled. It offers sign-in when enrollment is closed and account creation when enrollment is explicitly enabled. The standard composition has working section CTAs while account routes are absent. The page does not retrieve account or generation data. Canonical production URLs and social image URLs remain deployment configuration.

## Asset provenance

- `coast.webp` and `desk.webp` are original generated imagery for this phase. Both are optimized local WebP files. The reference image remains separate from shipped assets.
- The illustrated chat screens use synthetic text, generated imagery, and the existing ELFI CHAT logo. No account identity, private conversation, or uploaded owner image is used.
- Latin WOFF2 subsets of [Plus Jakarta Sans](https://github.com/google/fonts/tree/main/ofl/plusjakartasans) and [Inter](https://github.com/google/fonts/tree/main/ofl/inter) are self-hosted. Their SIL Open Font License notices are in [Plus Jakarta Sans OFL](third-party/PLUS_JAKARTA_SANS_OFL.txt) and [Inter OFL](third-party/INTER_OFL.txt).

## Manual acceptance

Open the [loopback homepage](http://127.0.0.1:3000/) and review the hero, section navigation, model switch demonstration, mobile menu, FAQ, and both themes. Follow the sign-in CTA with registration closed and verify that the existing workspace remains accessible after sign-in. Open a saved conversation and refresh it once to verify the accepted loading correction. These checks use no provider request.

## Visual and performance evidence

- The production-build Edge fixture checked 1920 × 1080, 1366 × 768, 1024 × 768, 768 × 1024, 390 × 844, and 320 × 568 in both color schemes. No horizontal overflow or browser errors were detected. Full-page fixture images are under `test-results/phase10.1/landing-{1366,768,390}-{light,dark}.png`.
- The focused production-build Edge run recorded a 310 ms document navigation and 383,949 transferred resource bytes across the responsive screenshot run. An earlier full-suite run recorded 682 ms and 443,637 bytes using the same measurement. All six image elements decoded from the same origin. These are loopback samples. Production delivery, cold network latency, and field Core Web Vitals remain unmeasured.
- The homepage passed the targeted axe scan in light and dark, along with keyboard navigation, reduced-motion behavior, and theme restoration tests. Physical-device and manual assistive-technology review remain open.
- The advisory visual inspector flagged some intentional design choices, including the owner-requested violet palette and gradients, compact interface text inside illustrations, and the absence of autoplay video. Its measurements showed no horizontal overflow or broken images.
- The restricted loopback smoke check returned `200` for `/` and `/login`, `307` for signed-out `/app` with `noindex`, and `404` for `/register` and `/workspace-preview`. The homepage CTA led to sign-in.

## Quality gates

| Check                                                                                       | Result                                                                                                                                 |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`, `pnpm peers:check`, `pnpm audit --prod`                   | Passed. The audit reported no known production advisories.                                                                             |
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm build`                            | Passed.                                                                                                                                |
| `pnpm db:validate`, `pnpm db:generate`, `docker compose config --quiet`, `git diff --check` | Passed.                                                                                                                                |
| `pnpm test`                                                                                 | 215 passed. The 23 database-only cases ran in the PostgreSQL suite.                                                                    |
| `pnpm test:db`                                                                              | 58 passed on an isolated rerun. The initial run, which overlapped a build, produced a 503 in the throttle test where 429 was expected. |
| `pnpm test:e2e`                                                                             | 18 passed. A final focused production-build run repeated the three homepage cases successfully.                                        |
| `pnpm test:e2e:local`                                                                       | 17 passed.                                                                                                                             |
| `pnpm test:e2e:auth`                                                                        | 15 passed.                                                                                                                             |
| `pnpm test:e2e:qa`                                                                          | 9 passed across Chromium, Edge, Firefox and WebKit, including the enrollment and refresh checks.                                       |

The run covers 294 distinct automated cases after removing the 35 shared unit/database cases and the three additional browser executions of the same cross-browser scenario. Repeated runs are excluded. There are no new runtime dependencies or migrations in Phase 10.1.
