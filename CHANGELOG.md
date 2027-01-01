# Changelog

All notable changes to **Verbara.Platform.Web** are documented here.

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) ·
Versioning: [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Changed

- **The console waits and reconnects by itself (console-waits-when-sign-in-is-limited).** When Platform asks to wait
  (`429`), is restarting, or cannot be reached, an open console keeps the session and the page, says that it is
  waiting, and renews the session when Platform answers. An action that could not be sent fails on screen and is not
  sent later; a reply that could not be sent stays in the conversation, marked as failed. The sign-in,
  password-recovery, account-security and first-run setup forms ask the user to wait and try again, with the time
  Platform gives, in the three languages. A browser holds one signed-in user at a time: when someone else signs in
  from the same browser, the tabs of the first user return to the sign-in page and say so. Works with every Platform
  version the console supports. (#698)

### Fixed

- **The pages outside the console shell mark their main content, and crawlers get a real `robots.txt`.** Sign-in,
  forgot and reset password, first-run setup and the unauthorized page had no `main` landmark, which screen readers
  use to jump to the content. `/robots.txt` answered with the console's own page; it now asks crawlers to stay out,
  except for the WebChat widget's files, which other sites embed. `index.html` carries a description. (#695)

- **The Survey Results average-score card shows the score Platform serves
  (#677) (survey-average-card-reads-the-served-field).** The card read `avgScore`, a member the summary body of
  `GET /analytics/surveys/{id}/summary` never carries, so it always showed `—`. It now reads `averageScore`, typed by
  the generated `SurveyScoreSummary`, and shows `—` only when the survey has no responses (Platform reports `0` then).
  The regression test runs on bodies captured from Platform v2.41.0 by digest.

### Security

- **`es-toolkit` goes from 1.45.1 to 1.54.0** (a transitive dependency of the charts), which clears the high advisory
  GHSA-mc5p-3gj7-h877. Lockfile only. (#678)

## [3.34.0-web] - 2026-12-11

The console side of Platform v2.45.0. Tenant administrators read their own audit, and the audit viewer, the Audit Log
and the history panels show an error when a read is refused instead of an empty list; Agent States reads Platform's
agent roster, so supervisors and managers see their agents; the page now requires the conversation-monitor permission,
as the Monitor does. Text on the default brand colour meets the AA contrast minimum, Speech Analytics refreshes when a
conversation ends, the queue form stops sending a CSAT template id, and the console image answers 404 for Platform's
service routes. The labeled E2E job starts the stack it tests, on Platform v2.45.0. **Requires Platform ≥ v2.45.0**:
against an older Platform the audit viewer shows its error state to a tenant administrator, and Agent States shows an
error saying the console needs v2.45.0.

### Changed

- **The E2E stack runs Platform v2.45.0 without its identity-key overrides (#649).** With the E2E workflow on
  v2.45.0 (#648), whose `docker/docker-compose.full.yml` gives the Api the Redis backplane, the shared signing-key
  pool, and both hosts default to one key prefix, `tests/e2e/stack/docker-compose.e2e.yml` no longer sets
  `ConnectionStrings__Redis`, `ConnectionStrings__IdentityRedis`, `Identity__JwtKeyRotation__UseRotationPool` or the
  Api's Redis dependency, nor realtime's `Identity__Redis__KeyPrefix`. The `account-suspension` and `session-expiry`
  specs point at the v2.45.0 full stack.

- **The `Playwright E2E` workflow starts the stack it tests (#632) (#642).** A run labeled `e2e` brings up Platform's
  `docker/docker-compose.full.yml` at v2.44.0 from the published images, with the console built from the PR, seeds
  it as Platform's demo does (`tests/e2e/stack/up.sh`), and runs the suite with `E2E_FULL_STACK=true`; it used to
  start nothing, so 365 specs failed, almost all on the connection. The specs read `BACKEND_URL` (API) and `E2E_BASE_URL`
  (console), so a manual run can point at another stack. Without a Pro licence the specs of licence-gated surfaces
  skip with that reason, as does the whisper spec, which needs a live voice call. `partner-portal`, `r4-t27-bridge`,
  `supervisor-silent-listen`, `account-suspension` and `mfa-admin-flow` are corrected against Platform v2.44.0. The
  tests that fail on a console defect found this way are marked `fixme` with its issue: #637 (avatar contrast), #638
  (Agent States for a supervisor), #639 (audit export), #640 (history read on a live message) and #641 (Speech
  Analytics refresh). The queue CSAT tests that need Platform #781 skip while the stack runs v2.44.0.

- **The queue form no longer sends a CSAT template id (#635) (queue-csat-drops-template-choice).** The `csat` member
  of the queue create and update bodies now carries three members: `enabled`, `preferredChannel` and
  `samplingRatePercent`. The form never offered a template choice and only sent the loaded id back; Platform drops the
  per-queue template field from its queue API (no dispatch path read it). Against an older Platform the stored
  template id is cleared on the next save of the CSAT tab, which changes nothing a customer receives.

- **Tenant administrators read their own audit, and a refused read shows an error (#639) (#648)
  (tenants-read-their-own-audit).** Against Platform v2.45.0 a Customer or Partner administrator reads its own
  tenant's audit, so the audit viewer, its Export and the Audit Log work for them. The cross-tenant filter is now
  shown only to the host's own session, decided from the tenant type that sign-in, MFA verify and refresh report,
  never from a permission every tenant administrator can hold. During an impersonation a host operator keeps the
  viewer (Export only in a full impersonation), and any other operator gets no audit viewer, Audit Log, Auth events
  or History panel; the audit requests name the impersonated tenant. A 403 or a network failure now shows an error
  in the viewer, the Audit Log and both history panels instead of the empty state, and a failed export always
  raises a toast with text, naming the HTTP status when the response carries none. The generated API types follow
  Platform v2.45.0 (`AuditEventDto.before/after` are any JSON value or null; the viewer shows an object as JSON and
  older text as text) and the E2E workflow's `PLATFORM_VERSION` moves to v2.45.0. Against an older Platform a tenant
  administrator now sees the viewer's error state instead of an empty list.

### Fixed

- **Supervisors and managers see their agents on Agent States (#638) (#650) (supervisors-read-the-agent-roster).** The
  page read the admin agent list, which only an admin may read, so a supervisor saw "No agents found.". It now reads
  Platform's agent roster (`GET /api/v1/roster/agents`, every page of it) and shows each agent's name, team, state
  and the time since its state last changed (a dash when Platform does not know it yet). The row follows a state
  change without a reload: the page re-reads the roster on each agent state event, and no longer subscribes to
  per-agent presence, whose state and heartbeat time do not follow an agent's work state. When the roster cannot be
  read the page shows an error instead of an empty table: against a Platform older than v2.45.0 it says the console
  needs that version, and any other failure offers a retry. **Requires Platform v2.45.0 or later.**
  - Removed from the page, none of which did anything there: the per-row state selector, the "Force Offline" and
    "View Conversations" actions (they only showed a message) and the Conversations column (always 0).
    Changing an agent's state or forcing it offline stays on the admin agent pages.
  - `/operations/agents` now requires `contacts:conversation:monitor`, like `/operations/monitor`, and its sidebar
    link is shown only to a user who holds it. A user with the `agent` role template, which holds
    `reporting:realtime:view` only, no longer reaches the page and is redirected.
  - The Monitor > Stuck work reassign menu lists its queues and agents from the transfer-target routes instead of
    the admin lists, so a supervisor sees targets there too; it reads the first 200 of each, and offline agents
    stay hidden.
  - The `realtime-presence` E2E spec runs again: it drives the demo agent Available → Break → Available from its
    workspace and checks the supervisor's row within 3 s, after checking the agent has no pending pause and no work.
    A new spec checks that the demo supervisor sees the demo agent. The E2E stack runs Platform v2.45.0.

- **The contact history E2E test runs again and follows the living spec (#640) (#645)
  (contact-history-live-message-test).** Its live-message step expected no `/history` read, but the spec has the
  console re-read `/history` for a live message, whose frame carries the channel name instead of the text, so the
  bubble shows the stored text (#524). The step now checks that the bubble shows the stored text, that no pending
  bubble remains, and that the message cost one or two history reads; the `fixme` that named #640 is gone. No console
  code changes.

- **Text on the default brand colour is readable (#637) (#646) (default-brand-text-contrast).** Without a tenant brand,
  text on the teal brand fill was white, 3.74:1, under the 4.5:1 WCAG AA minimum: the avatar initials in the rail on
  every page, the sign-in, password and MFA buttons, the error page button, the selected date-range preset and the
  rail's agent badge. The default foreground is now dark slate `#0f172a` (4.77:1), the same colour the console
  already picks for a tenant brand of that teal, and the date-range preset and the rail badge use the brand
  foreground instead of a fixed white. Brand buttons hover with a new `--color-brand-hover` fill that moves away from
  the text colour (lighter under dark text, darker under white, 7.17:1 for the default), so hovering no longer lowers
  the contrast; a tenant brand gets the same rule. The four accessibility checks of the admin users, admin queues,
  operations agents and analytics dashboard pages run again.

- **Speech Analytics refreshes when a conversation ends (#641) (#647) (speech-analytics-refreshes-on-ended-states).** The page
  refetched its topics, sentiment and compliance results only on a conversation state `ended`, which Platform never
  sends, so it never refreshed on its own. It now refetches when an `OnConversationStateChanged` frame reaches a state in
  which the conversation has ended: `Closed`, `Abandoned`, `Resolved`, `Merged` or `Spam` (not `Escalated`: an
  escalated conversation goes back to a queue and goes on). The frame's states are typed with the generated
  `ConversationState` union and the set lives in `src/core/api/conversation-state.ts`, which the agent inbox's list of
  states that leave the working set now builds on, so a literal Platform does not send no longer compiles. The unused
  `useConversationStateStream` hook, which carried the same `ended` comparison, is deleted, and the generated-types
  adoption baseline goes from 31 to 30. The `r4-t27-bridge` E2E spec is no longer marked `fixme`.

- **The console image keeps Platform's service routes inside (#636) (console-image-keeps-service-routes-inside).**
  Platform's `/api/…/internal` routes and its CSAT email and SMS reply routes are called by other Platform services,
  never by a browser, and Platform's own gateway already answers them 404. The console image now does the same, with
  the same two rules: those paths, in any letter case and with or without a version segment, answer 404 from the image
  instead of being passed to the API, and so does any request whose raw path holds a `.` or `..` segment (browsers
  never send one). The web chat CSAT reply route (`/api/v1/csat/responses/webchat`) and every other `/api/` path reach
  the API as before. `scripts/web-image/check-nginx.sh` gains an SR block that measures this on the built image.

## [3.33.0-web] - 2026-12-07

The console side of Platform v2.43.0's customer satisfaction surveys. The queue form gains a Customer satisfaction
tab, and the webchat rating panel now appears when an agent closes the conversation instead of only when the host
page supplied a survey at init. CI type-checks the unit tests and the webchat widget through `tsc -b`, a release tag
must point at a commit on `main`, the API route check reads the generated types whatever their layout, and
twenty-four dependency updates. **Requires Platform ≥ v2.43.0** for the queue form tab; the webchat panel works as
today against an older Platform.

### Added

- **Queue form "Customer satisfaction" tab (csat-reaches-the-customer).** An admin turns CSAT on for a queue, picks a
  preferred survey channel (automatic, voice, web chat, email or SMS) and the share of conversations surveyed (a
  whole number from 0 to 100), in the same save as the rest of the queue. A help text under the channel says where
  the survey goes: email and SMS go to the contact's address on that channel, voice and web chat apply only to
  conversations on that channel, and otherwise the survey uses the conversation's own channel. The form offers no
  template choice and keeps a stored template id unchanged. A queue with no stored settings reads as off, automatic,
  100 %, and saving it without touching the tab leaves it with none. **Requires Platform ≥ v2.43.0** for this tab: an
  older Platform has no `csat` member on its queue requests, so it answers the save with success and stores nothing.
  (#631)

### Changed

- **The generated API types follow Platform v2.43.0 (csat-reaches-the-customer).** `src/core/api/generated/openapi.d.ts`
  is regenerated: the queue bodies (`CreateQueueRequest`, `UpdateQueueRequest`, `QueueDto`) carry the optional `csat`
  member of `QueueCsatConfigDto`, and the path `/api/v{version}/csat/responses/voice` is gone, because Platform retired
  the voice capture route. Nothing in the console called it. (#631)

- **Dependabot no longer auto-merges `@microsoft/signalr` or `sip.js`.** They are the packages that talk to the
  server in production: the real-time channel and the softphone. A patch or minor update of either, alone or inside a
  group such as the security group, now gets a comment and waits for a person who measures it against a real
  Platform (verbara-meta ADR-0030). Every other patch and minor update still merges on its own after CI.
  `scripts/ci/runtime-boundary-held.sh` matches the names exactly, and CI runs its tests. (#616)

- **CI type-checks the unit test files.** vitest runs tests without checking their types, and no TypeScript project
  covered them, so a test could call a function with the wrong arguments, or mock a hook in a shape the code no
  longer has, and still pass. `tsconfig.test.json` now covers every test file vitest collects (`src/**/*.test.*`,
  `src/test`, `tests/unit`), and CI's `lint` job runs `npm run lint:test-types`
  (`scripts/check-test-types.py`). The 179 type errors already in 62 files are frozen per file and error code in
  `unit-test-types-baseline.json`, which can only shrink: a new error fails the job, and so does an entry whose error
  was fixed until its count is lowered. Once it is empty, `tsc -b` takes the tests over. No product code
  changed. (#594)

- **CI type-checks the WebChat widget's sources.** `src/webchat` (the SDK script host pages load and the embedded
  chat frame) was in no TypeScript project: the console's `tsconfig.app.json` excludes it, and Vite builds the
  widget without checking types, so a type error there reached the bundle unnoticed. `tsconfig.json` now references
  `tsconfig.webchat.json`, so `tsc -b` — run by `npm run build` and CI's `build` job — checks it with the console's
  settings. The two errors it already had (a constructor written with parameter properties, which the
  `erasableSyntaxOnly` setting forbids) are fixed; the widget bundles build byte for byte as before. (#596, #601)

- **`tsc -b` type-checks the unit test files.** The 179 type errors of #594 are fixed, so `tsconfig.json` now
  references `tsconfig.test.json` and the `build` job's `tsc -b` checks every test file vitest collects, `tests/**`
  outside the Playwright folders included; a type error in a test fails the build like one in the console.
  `scripts/check-test-types.py`, its tests, `npm run lint:test-types`, its `lint` step and
  `unit-test-types-baseline.json` are gone. The fixes keep each test's assertions: a value the checker cannot prove
  present is read through `src/test/defined.ts` (`defined()`, `nthCall()`), which fails the test with what was
  missing; fixtures gain the members the current types require; and the contact card tests mock an `offline`
  softphone, a state the voice store has, where they had `'unregistered'`, which it does not. The test project emits
  nothing, so `dist/` is unchanged. (#595, #597, #600)

- **A release tag must point at a commit on `main`.** `release.yml` built, pushed and signed an image for a `v*` tag
  on any commit, while CI only checks commits that reach `main` through a PR or the merge queue. A new `tag-on-main`
  job now runs first and the build job needs it: `scripts/ci/check-tag-on-main.sh` fails unless the tagged commit is
  `main`'s tip or one of its ancestors, and it also fails on an unknown commit, a missing `main` ref or a shallow
  clone. Its tests (`scripts/tests/test_check_tag_on_main.sh`) run in CI's `coverage-scripts` job, and so does
  `scripts/tests/test_release_tag_on_main_wiring.py`, which fails if the job stops running the check as a whole step
  or the build job stops needing it. The README's versioning section still described patches shipping untagged; it
  now says every version is a signed, tagged cut from `main`. (#599)

### Fixed

- **The webchat rating panel appears when the conversation ends (csat-reaches-the-customer).** The panel showed only
  when the host page passed a `csat` context at init, so it appeared at the start of a conversation or not at all.
  Now the widget asks Platform over its own socket, on Platform's hint that the agent closed the conversation, on
  every reconnect and when the widget is opened, and shows the panel in place of the composer for a sampled
  conversation closed by an agent or an admin. A conversation the visitor rated or dismissed is not offered again,
  after a reload either (the last 20 per visitor are kept, by id only, and `destroy()` clears them); a tab without
  a customer of its own keeps that list in memory only. The capture token is held in memory and sent only in the
  rating. A context supplied by the host page still works as before. Known limit: a visitor whose socket is on
  another Platform replica than the one that closed the conversation sees the panel only at the next reconnect or
  open of the widget, until `webchat-cross-replica-delivery` lands. Against a Platform before v2.43.0 the widget's
  request goes unanswered, no panel shows and the chat works as today (measured against Platform v2.41.3). (#631)

- **The API route check no longer depends on how the generated types are formatted (route-check-reads-paths-not-indentation).**
  `scripts/check-api-routes.py` read the routes of `src/core/api/generated/openapi.d.ts` at one fixed indentation,
  so a copy committed in another layout gave 0 documented routes and failed `lint` with every call reported as
  undeclared. It now reads the `paths` interface token by token, so any layout of the same types gives the same
  routes, and a copy from which no route can be read fails with that reason instead. (#593)

### Dependencies

- **`ws` 7.5.11 → 7.5.14** (via `@microsoft/signalr`), for the upstream advisory GHSA-37g9-w4hg-h9qr (HIGH: memory
  exhaustion through unbounded automatic pong responses, `>=7.0.0 <7.5.14`) that turned CI's `audit` step red on every
  pull request. Lock file only; `ws` serves SignalR's Node transport, and the browser bundle uses the native WebSocket. (#617)
- **npm pins and CI actions swept forward — 23 Dependabot merges since `v3.32.1-web`, recorded here as one movement.**
  Runtime: `react-router` 8.5.3 (#605), `@tanstack/react-query` 5.108.4 and `@tanstack/react-virtual` 3.14.32 (#606,
  #620), `i18next-http-backend` 4.1.2 (#609, #624), `lucide-react` 1.78.0 (#612), `recharts` 3.11.3 (#613, #629),
  `dompurify` 3.5.0 (#614), `tailwind-merge` 3.7.3 (#625). Development: `@types/react` 19.3.3 (#605), `eslint`
  10.16.0 and `typescript-eslint` 8.74.0 (#608, #623), `@types/node` 24.19.4 (#610), `allure-playwright` 3.15.0
  (#611), `@sentry/vite-plugin` 11.16.0 (#615), `cross-spawn` 7.1.2 (#618), `@vitejs/plugin-react` 6.3.1 and `vite`
  8.4.0 (#622), `@playwright/test` 1.65.2 (#626), `shadcn` 4.23.1 (#627), `@axe-core/playwright` 4.14.1 (#628),
  `prettier` 3.10.2 (#630). CI: `github/codeql-action` 4.39.5 (#607, #621), `sigstore/cosign-installer` 4.1.4 (#621).

## [3.32.1-web] - 2026-11-25

A patch on v3.32.0-web: a holiday's dialing window is saved again, the web image starts where resolv.conf lists no
nameserver, the webchat demo opens against the `demo` tenant, the generated API types follow Platform v2.41.3,
and ten dependency updates. Same Platform floor as v3.32.0-web (≥ v2.41.0).

### Changed

- **The webchat demo page points at the `demo` tenant.** `public/webchat/demo.html` and the webchat e2e mocks
  (`csat-panel.spec.ts`, `embed.spec.ts`) used the tenant id `demo-tenant`, which no Platform script creates;
  Platform's `demo-reset.sh` creates `demo`, so the demo widget now opens a session against a tenant that exists. (#589)
- **The generated API types follow Platform v2.41.3.** `openapi.d.ts` is regenerated from Platform `c5bc189e`: adding
  an agent skill or an outbound route answers 201 Created with the new record, removing a skill answers 204, and the
  400 and 404 answers of those routes are declared. (#591)

### Fixed

- **A holiday's allowed dialing window is saved and shown again (console-holiday-window-field-names).** On a holiday
  calendar's page, the allowed start and end times typed for a holiday were sent under names Platform does not read,
  so the holiday was stored without its window, and the holidays table showed a dash even for a window Platform
  held. The page now sends and shows the window under Platform's names, and takes them from the
  generated API types. (#577)
- **The web image starts again where resolv.conf lists no nameserver, and its build refuses a too-old nginx.** Since
  `/hubs/` moved to a pooled upstream, a container whose resolv.conf had no nameserver wrote the realtime server
  without `resolve`, and nginx stopped at start-up when the name did not resolve. The start-up script now writes a
  plain server only for an IPv4 address or a name `/etc/hosts` lists (nginx's own resolver never reads `/etc/hosts`,
  so such a name now also works where a nameserver exists), `resolve` with the nameservers for any other name, and,
  with no nameserver, a `down` server: the image starts, serves the console and answers 502 on `/hubs/`. The image
  build fails with a clear message when the `nginx:alpine` base it finds is older than 1.27.3, the first nginx that
  accepts `server ... resolve` (`docker build` does not pull a base it already has). (#575)

### Dependencies

- **npm pins swept forward — 10 Dependabot merges since `v3.32.0-web`, recorded here as one movement.** Runtime:
  `react-router` 8.5.2 (#578), `@tanstack/react-query` 5.107.2 (#579), `i18next-browser-languagedetector` 8.3.1
  (#581), `tailwind-merge` 3.7.1 (#582), `react-hook-form` 7.92.0 (#583), `@xyflow/react` 12.12.1 (#586). Development:
  `eslint` 10.15.0 and `eslint-plugin-react-refresh` 0.5.8 (#580), `@playwright/test` 1.65.1 (#584), `prettier`
  3.10.1 (#585), `otpauth` 9.6.0 (#587; its lock refresh also moves `markdown-it`, `shell-quote` and `brace-expansion`).

## [3.32.0-web] - 2026-11-22

The console side of Platform v2.41.0. The supervisor's whisper reaches the agent's suggestion banner, the console
reads its runtime configuration again (so the in-browser softphone and the supervisor's in-browser listen start where
the deployment sets `asteriskWssUrl`), the web image keeps its upstream connections so it stops answering 502 under
load, and the cluster page follows the node states Platform sends. A new check reports generated API types that
Platform `main` has moved past. **Requires Platform ≥ v2.41.0**: the whisper route answers 204 No Content from that
release on; against an older Platform the Monitor shows a sent whisper as failed or its text as invalid.

### Added

- **A check that the generated API types still follow Platform `main` (api-types).** A new `api-types-freshness`
  workflow regenerates `src/core/api/generated/openapi.d.ts` from the OpenAPI document Platform publishes for its
  current `main` commit and compares it with the committed copy. On a pull request a stale copy turns the check red,
  names the changed routes and schemas and prints the command that refreshes it; the check is not required, so it
  never blocks a merge, and a Platform document that cannot be obtained is a warning, never a pass. A daily run keeps
  one `api-types-drift` issue open while the copy is stale and closes it when the copy is fresh again. A daily run that
  fails says so in that same issue, with a link to the run and whether the copy was checked. (#565)

### Changed

- **`npm run generate:api-types` writes the committed form (api-types).** The script formats its output with this
  repo's prettier configuration, so its output alone is the committed file, and it accepts `--out <path>` to write
  elsewhere. The committed copy is regenerated from Platform `main`: the supervisor whisper route now declares its
  `204`, `400`, `404` and `409` responses. (#565)

### Removed

- **The unused cluster state hook.** `useClusterStateStream` is gone: nothing called it, and it listened for a hub
  message no server sends. The `/admin/cluster` page keeps refreshing every 10 seconds. (#561)
- **The hub whisper path.** The console no longer sends the supervisor's whisper over the realtime hub and no longer
  listens for a hub whisper message: the whisper goes through the REST route only. (#558)

### Fixed

- **The web image no longer answers 502 under sustained load.** On Kubernetes, where the console host routes every
  path through the web image, its nginx opened a new connection to platform-api or realtime for every `/api/`,
  `/ws/`, `/hubs/` and `/health` request, and each closed one held one of the container's ephemeral ports for about
  60 s; under sustained load (more than about 470 new connections per second) the ports ran out and nginx answered 502. Each upstream now keeps a pool of idle connections (`keepalive 64`), every proxied location speaks HTTP/1.1
  with an empty `Connection` header, and `/ws/` and `/hubs/` send `Connection: upgrade` only on a WebSocket upgrade.
  `/hubs/` now proxies to an `upstream` block the start-up script writes, whose server is re-resolved by nginx
  (`resolve`), instead of a per-request variable, so the image still starts where no realtime service exists. (#570)
- **The console reads its runtime configuration again.** The console now loads `/config.json` before it starts, so
  `asteriskWssUrl` takes effect: the agent's in-browser softphone and the supervisor's in-browser listen start when
  the deployment sets it. Before, the file was never read and both stayed off in every deployment. A `/config.json`
  that cannot be loaded never stops the console; it starts with both features off, as before. (#573)
- **The supervisor's whisper reaches the agent.** From the voice Monitor, the whisper is sent to
  `POST /api/v1/supervisor/sessions/{sessionId}/whisper` with the call's Agent Assist session, and it shows on the
  agent's suggestion banner as a "Supervisor" item. A whisper is shown before engine suggestions, never expires on
  its own and stays until the agent dismisses it; with more than three pending, the banner shows the newest three and
  a "+N more from the supervisor" line. Engine suggestions keep their 15-second auto-dismiss. The Monitor confirms a
  sent whisper, keeps the text when it is refused, limits it to 500 characters, and explains a refusal (invalid
  text, the call is no longer assisted, the agent is not ready yet), in English, Spanish and Portuguese. Needs the
  Platform release that answers this route with 204 No Content; with an older Platform the Monitor shows the whisper
  as failed or its text as invalid. (#558)
- **The cluster page follows the node states Platform sends.** Platform reports cluster node and drain states in
  lower case (`healthy`, `draining`, ...), and `/admin/cluster` compared them against capitalised names, so the row
  menu offered no action (Edit, Drain, Cancel drain, Force drain, Remove), the Nodes card counted 0 healthy nodes and
  the node drawer's Drain Status tab never showed progress. The page now reads the lower-case states, and a drain that
  is idle, completing, completed or cancelled shows a translated label instead of the raw word (completing in blue,
  completed in green). (#562)

## [3.31.0-web] - 2026-11-21

The console side of Platform v2.40.0. QA and Speech Analytics appear only where post-call analysis can produce
results, the retention page shows the purge mode read-only, the voice Monitor titles every Agent Assist session, and
the Agent Assist feature page offers Deepgram only. **Requires Platform ≥ v2.40.0**: the analysis-availability read,
the Monitor's agent name and sentiment, the Deepgram-only Agent Assist setting and the date-only revenue bound are
first released in v2.40.0; against an older Platform the QA and Speech Analytics surfaces stay hidden. Deploy this
version with Platform v2.40.0 or before it: an older console against v2.40.0 shows a retention toggle that fails.

### Changed

- **QA and Speech Analytics appear only where post-call analysis can produce results.** The console reads
  `GET /api/v1/analytics/qa-availability` (Platform v2.40.0) and, until it answers yes, hides the QA entry of the
  Analytics sidebar, the QA score column of the call records list, the QA summary of a call record (screen and PDF),
  and, while no analysis runs, the Speech Analytics entry and the sentiment column of the call records list. Opening
  `/analytics/qa` or `/analytics/speech` directly states why there are no results: analysis not configured, the
  licence does not include call analytics, or (QA only) no scorecard configured, in English, Spanish and Portuguese.
  Where the tenant's calls are transcribed in a language the sentiment analysis does not support, sentiment is not
  shown and the page says why, instead of listing every call as neutral. Against an older Platform the read is
  missing, so these surfaces stay hidden. (#542)
- **The retention page shows the purge mode read-only.** The scheduled retention purge now runs in the mode the host
  key `Retention:DryRun` sets, and only a restart changes it (Platform v2.40.0). The page states the mode:
  in dry-run it says no rows are deleted and names the key to set; in live mode it says the purge deletes rows past
  their window. The manual purge button stays disabled in dry-run and its hint names the key; the manual dry run
  stays available. Texts in English, Spanish and Portuguese. The API types are regenerated from Platform's
  current OpenAPI document. (#554)
- **The voice Monitor shows every Agent Assist session with a readable title and an honest duration.** Platform now
  lists Agent Assist sessions with the agent's name and the latest caller sentiment (Platform v2.40.0). A
  session whose agent Platform cannot name shows "Unknown agent" instead of a blank title, and one whose connection
  time is unknown shows a dash instead of a duration counted from 1970, in English, Spanish and Portuguese. The list
  reads the generated API type; the API types are regenerated from Platform's current OpenAPI document. (#557)
- **The Agent Assist feature page offers Deepgram only.** Platform accepts only a live streaming provider when Agent
  Assist is on (Platform v2.40.0), so the provider selector lists Deepgram alone and the Google service-account
  JSON, Whisper base-URL and Azure Whisper endpoint fields are gone. A setting stored earlier with Whisper, Azure
  Whisper or Google is shown with a note that it is not live, and turning Agent Assist on requires choosing Deepgram
  and entering its API key. Texts in English, Spanish and Portuguese. (#557)
- **A refreshed session with no permissions now has none.** When a token refresh answers an empty permission list,
  the console replaces the stored list instead of keeping it, as sign-in already does; only a refresh that omits the
  list keeps the stored one. (#557)

### Removed

- **The dry-run toggle on the retention page.** It sent `PATCH /api/v1/management/retention/config`, which never
  changed what the scheduled purge did and which Platform v2.40.0 removes (it answers 405). Deploy this
  version with Platform v2.40.0 or before it: an older console against the new Platform shows a toggle that
  fails. (#554)

### Fixed

- **The QA PDF prints the score as a percentage.** The API already sends the QA score as 0-100, but the PDF divided
  it again by the scorecard's maximum. With weights that do not total 100 it printed "50 / 10" and marked the call
  passed. It now prints the score as a whole percentage ("50%") and marks a call passed at 70% or more,
  whatever the weights total. (#542)

- **The QA page and the QA detail show their loading text.** They asked for a translation key that does not exist and
  showed the raw key while loading. (#542)

- **The call record drawer no longer asks for a transcript.** It requested
  `GET /api/v1/analytics/cdr/{sessionId}/transcript` for analysed calls, a route the API does not serve, so the
  request always failed with 404. The drawer now plays the recording without a transcript panel. (#542)

- **The QA list shows its rows and pages through them.** The page read a member the API does not send and showed
  every page empty; it now reads the list's `data` and `hasMore`, pages 50 at a time with Previous and Next, and no
  longer offers a queue filter the list does not take. (#542)

- **The partner revenue filter includes the last day you pick.** The page sent the "Until" date as midnight of that
  day, so revenue recorded later that day was left out. It now sends the date itself, which the API (Platform 2.40.0
  and later) reads as the whole day. (#539)

### Documentation

- **The agent and conversation state stream hooks say where their events come from.** Their comments now say the
  streams carry Platform's own events. Comments only; no behavior changed. (#556)
- **The retention purge-mode entries above cite their PR.** (#555)

### Dependencies

- **Two transitive packages pinned forward.** `brace-expansion` is pinned through `overrides` to 1.1.22, 2.1.8 and
  5.0.13 for its three major lines, and `minimatch` 10 resolves to 11.0.8 (#540). `@sentry/vite-plugin` 5.4.1 →
  11.12.0, so the bundler plugins use a current `glob` (#541). Build tooling only, never in the bundle.
- **npm pins swept forward — 11 Dependabot merges since `v3.30.0-web`, recorded here as one movement.** Runtime:
  `@tanstack/react-query` 5.105.3 → 5.107.1 (#543), `i18next` 26.7.1 → 26.7.2 (#547), `lucide-react` 1.66.0 →
  1.70.0 (#551) and `zustand` 5.0.16 → 5.1.0 (#553). Dev/toolchain only, never in the bundle: `vite` 8.3.6 → 8.3.8
  with `@vitejs/plugin-react` 6.2.1 → 6.3.0 (#544), `typescript-eslint` 8.72.1 → 8.72.2 (#546), `tailwindcss` and
  `@tailwindcss/vite` 4.3.4 → 4.3.5 (#548), `@playwright/test` 1.64.1 → 1.65.0 (#549), `globals` 17.13.0 → 17.14.0
  (#550) and `@sentry/react` 10.76.2 → 10.78.0 (#552); in CI, `github/codeql-action` 4.39.1 → 4.39.3,
  `docker/login-action` 4.7.0 → 4.8.0 and `sigstore/cosign-installer` 4.1.2 → 4.1.3 (#545). No product source
  changed with them.

## [3.30.0-web] - 2026-11-11

The call records page lists and plays the calls Platform records, contacts follow their consent per channel, the History
tab opens a contact's past conversations, and the chat widget can recognise a signed-in customer. **Requires Platform
≥ v2.39.0**: the call records page, the consent page and the History tab read routes and members an older Platform does
not have, so upgrade Platform first. Platform v2.39.1 also stops the server side from letting the browser cache a
recording.

### Added

- **A site can tell the chat widget who its signed-in customer is.** `VerbaraWebChat.init` and `setVisitor` accept an
  `identityToken` the site signs: a string signs the customer in, `null` signs out, and leaving it out of `setVisitor`
  keeps the current one. The token stays in memory and is never stored or read from the script tag. A new `identity` event
  reports the level Platform answered and, when it did not accept the token, the reason, which also goes to the browser
  console. The visitor sees no difference and the chat works the same at every level. (#520)

- **A new signed-in customer on a shared browser does not inherit the previous one's chat.** When the customer changes or
  signs out, or the first customer signs in over an anonymous chat, the widget forgets what it kept, starts with a new
  visitor id, and, if the visitor was chatting and a token is in hand, starts the new session at once. An unchanged customer
  with a refreshed token keeps the chat. Every open tab of the site ends the previous customer's chat, including a tab the site
  did not call, and that tab starts no conversation until the site calls it or the visitor fills in its form. A conversation
  started there stays apart from the customer's, under its own visitor id, and ends when the customer signs out. A tab holding
  the token does not continue a conversation started without one, so the new customer's next session carries it. The browser stores a keyed digest to recognise the customer, never the customer's id or the token, and the
  widget warns in the console when it forgets because a token was left out or could not be read, or when the page is not
  on `https`, where this check does not run. `destroy()` also clears the digest. (#520)

- **The agent console shows how sure the platform is of who a WebChat contact is.** A contact known by browser only carries an
  "identity not verified" mark, and one the company's site signed in carries a "Verified" badge, on the contact card, in the
  conversation header, on every row of the History tab and in the transcript opened from a row. An anonymous contact, or one
  with no WebChat address, carries neither. While the contact is still loading or could not be read, the History rows and the
  transcript keep the "identity not verified" mark. The card and the header now also find the contact of a conversation
  accepted from a fresh offer, and of the offer itself. (#520)

- **An admin manages the WebChat identity secret from the WebChat page.** A new "Identity verification" section says whether
  a secret is configured and whether a previous one is stored. It generates a secret in the browser and shows it once to
  copy, rotates it with a confirm that says the old one stays valid for 24 hours, revokes the previous one and turns
  verification off. The Channels form keeps the default queue as its only WebChat field, so saving it never changes the
  secret. (#520)

- **The WebChat embedding guide explains how to identify signed-in visitors.** A new section covers the two levels, signing
  a token, passing, refreshing and clearing it, the `identity` event and its seven codes, and rotating the secret. It says
  that level 1 stays off until the host turns it on, and what comes first, measuring the contact lookup on a large tenant
  included. The snippet on the WebChat page gains a comment line that points to it, in the three languages. (#520)

- **A call or a new conversation refused because the contact does not want to be contacted says so.** When Platform
  refuses the contact card's Call or the new-conversation dialog because the contact asked not to be contacted, or
  withdrew consent on that channel, the agent sees that reason in their language instead of "Could not place the call"
  or a generic conflict. No call card starts, and the dialog stays open with the message. (#523)

- **An agent can mark a contact "Do not contact" from the contact card.** When a customer asks not to be contacted
  again, whoever handles the conversation confirms "Do not contact" on the card, without needing the contact edit
  permission. The card then says the contact is marked do not contact, whether or not the contact has a phone number and
  whether or not the softphone is connected, and Call, when shown, stays disabled. If the mark could not be saved, the
  reason shows in the agent's language and the confirmation stays open. (#523)

### Changed

- **A contact that could not be created, saved or deleted says why, in the user's language.** The message now says
  whether the user lacks the permission, a consent channel was not recognized, or the contact no longer exists, instead
  of repeating the server's text. A saved contact also refreshes every contact search on the page. The contact card's
  edit picks the preferred channel from the list of channels, with a "No preference" option that sends none; a
  stored value that names no known channel is shown as it is and is not sent back. (#523)

- **Saving consent and "Set Do Not Contact" on the consent page need the contact edit permission.** For a user without it
  both buttons are shown disabled, with a tooltip naming the permission. (#523)

- **"Set Do Not Contact" on the consent page reports once, after every contact has answered.** It shows one message per
  kind of failure and one message with the number of contacts updated, instead of one message per contact. The contacts
  that could not be updated stay selected, so they can be tried again, and the rows show the new status without a
  reload. (#523)

### Fixed

- **The call records page lists the calls Platform sends.** The page read the list in a shape Platform does not send, so
  it showed an empty grid for every day. It now shows one row per call, a member Platform did not send stays empty, and
  "next" stays enabled while there are more calls. The recording archive and the PDF report read the same list. (#526)

- **The call records page says when the list cannot be read.** A failed request, a server error or a lost connection
  included, shows an error in the user's language instead of an empty grid; a day with no calls still shows the empty
  text. (#526)

- **The call detail shows what Platform recorded, and says when it cannot be read.** The drawer used to build its fields
  and a timeline from the grid row. It now shows only the detail Platform sends, plays the recording from the detail, and
  says "not found" for a call Platform does not have and a different text for any other failure. "Loading detail…" is
  shown in the user's language. (#526)

- **A partial call record shows its hold count as unknown.** When Platform marks a record partial, its hold count reads
  as unknown, with a localized label, in the grid and in the detail, instead of a number that may be short. (#526)

- **Recordings play and download only through a signed-in request.** The player fetches the recording itself, with the
  user's token and tenant, and hands the audio to the waveform, so no player loads the recording link on its own. A
  format the browser cannot play shows that, with the download beside it. The archive's download is a button that saves
  the file through the same signed-in request. (#526)

- **Recordings are not stored in the browser's HTTP cache.** Playing a recording a second time, or saving it from the
  recording archive, served the bytes the browser had kept from the first request. Both now read the recording from the
  server every time and leave nothing in the cache, also on the retry after a refused token. (#537)

- **A request the server refuses as unauthorized is retried once with a new token.** When the server answered 401 to a
  token the console still believed valid, the console retried with the same token and failed again. It now refreshes the
  token once, also when several requests are refused at the same time, and retries with the new one; a second refusal is
  reported, with no loop. During an impersonation a 401 still ends the impersonation. This applies to every console
  request. (#526)

- **This console requires the Platform release that carries the `call-records-are-written-once` change.** The call
  records page reads that release's `isPartial` member and its `/api/v1` recording stream path; Platform v2.39.0
  is the first release with it. (#526)

- **The consent page records and shows consent per channel.** It lists every channel Platform knows, and shows each one
  as "Yes", "No" or "No record", so a channel nobody asked about is no longer shown as a "No". A channel with an answer
  offers "Yes" and "No" only. Saving sends only the channels the user changed, so the save is stored and the other
  channels keep their answers. Before, the page used channel names Platform did not recognize, showed every recorded
  consent as off and saved nothing. A saved answer now shows in the row and in the reopened sheet without a reload. (#523)

- **This console requires the Platform release that carries Verbara.Platform #546.** The consent page, the contact
  card's "Do not contact" and the localized refusals read that release's contact consent channel names, its
  `POST /api/v1/contacts/{id}/opt-out` route and its refusal codes, which an earlier Platform does not have. (#523)

- **A message that arrives while the agent has the conversation open shows its own text, on the right side.** The row
  used to show the channel name, such as "WhatsApp", instead of the message, and an agent's reply could appear on the
  customer's side. The row now sits on the side of whoever sent it, shows "Loading message…" in the agent's language
  for the moment it takes to read the stored message, and then shows the text. A message that arrives while that read
  is still running is read again once it finishes, and a burst of messages leads to one further read, not one each. (#524)

- **The customer typing no longer adds empty messages to the conversation.** A typing notice used to add a blank row
  each time it arrived; it now adds nothing. (#524)

- **Dismissing one agent-assist suggestion keeps the others.** Suggestions arrived without their id, so dismissing one
  removed all of them, and when the first one timed out the others disappeared with it. Each suggestion now keeps its
  own id, and dismissing it or letting it time out removes only that one. (#524)

- **Message labels show who sent the message, never an internal id.** A message could be labelled with the sender's
  internal id or with "Outbound" / "Inbound". In the agent workspace a reply now reads "You" when the signed-in agent
  sent it and "Agent" otherwise, both in the open conversation and in a past one opened from the History tab; in the
  supervisor's conversation view every reply reads "Agent". A customer message reads the contact's name, or "Customer"
  when the contact has none. (#524)

- **The contact card's call, edit and delete act on the contact it shows.** The card read the contact without its id, so
  the edit reached no contact and the delete reported a deletion that removed nothing, and it compared address channels
  in a different case, so the phone and e-mail rows read "—" and the call button never appeared. It now carries the
  contact's id, and shows those rows and that button for a contact with a phone or e-mail address. The permissions for
  edit and delete do not change. (#520)

- **A contact marked do not contact offers no call from the contact card.** The card's call button is disabled for that
  contact, with a line under it saying why, in the agent's language. (#520)

- **Unsent messages stay with the visitor who typed them.** The widget keeps what is typed while the connection is down
  per visitor. When it starts, it deletes what any other visitor of the tenant left on this browser, and it never sends
  those messages in the new visitor's session, also when `destroy()` got no answer from the frame. `destroy()` clears
  every visitor's queue of the tenant. Messages kept by an earlier version are removed unsent. (#520)

- **The channel form explains two more refusals.** A secret of the wrong length and a key only the server can write each
  have their own message, in the three languages. (#520)

- **Signing out or switching identity clears the previous person's conversations from the page.** Signing out, another
  user signing in on the same tab, starting or ending an impersonation and managing another tenant's billing clear what
  was loaded, and the new identity reads its own. A reply draft stays for the person who typed it and is removed when
  someone else signs in. (#518)

- **This console requires the Platform release that carries Verbara.Platform #539.** The History tab, the read-only
  panel and the conversation thread read that release's `GET /api/v1/contacts/{id}/conversations` page and its
  `GET /api/v1/conversations/{id}/history` route, which an earlier Platform does not have. (#518)

- **The History tab shows the contact's past conversations as Platform sends them.** Each row names the channel, the
  state, the close reason, the queue, the agent, the duration, the disposition and the last message, in the agent's
  language, and a member Platform did not send stays empty. The conversation the agent holds now carries a mark and
  stays in the list; "show older conversations" appears while there are more. (#518)

- **The History tab says when a conversation cannot be read.** A refused read shows "You can't read this conversation."
  in place of the list, also when the refusal arrives after rows were loaded, on "show older conversations" or on a
  refresh. A contact that no longer exists shows the empty-history text. Other failures keep the rows already loaded. (#518)

- **The History tab of a new offer reads the contact's history.** An offer reaches the console without a contact id, so
  the tab showed "No conversation history" and sent no request. It now takes the contact from the conversation, shows the
  refusal while the offer is open, and shows the list as soon as the agent accepts, without leaving the tab. (#518)

- **A past conversation opens from the History tab, read only.** Choosing a row shows the conversation's channel, state,
  dates and close reason with its transcript, newest messages at the bottom and "load earlier messages" above them, in
  a panel over the workspace. It offers no action, and the conversation the agent is working on stays selected. Any
  state opens, closed ones included. A refused read shows "You can't read this conversation." in place of the
  transcript, also when the refusal arrives after messages were loaded, on "load earlier messages" or on a refresh. A
  conversation that no longer exists shows "Conversation not found."; other failures keep the messages already loaded.
  If the panel itself cannot load, for example after a new version was deployed, it says so inside the panel and the
  workspace stays as it was. (#518)

- **The conversation thread opens on the newest messages.** A long conversation used to open on its oldest 50 messages, so
  the newest ones, a transfer note among them, were out of reach. It now opens on the latest page, with "load earlier
  messages" above it, and a live message stays at the bottom. A message that arrives both live and from the server shows
  once, in either order, with the server's content. (#518)

- **The conversation thread says when it can no longer be read.** After a transfer or a takeover, a refused read shows "You
  can't read this conversation." in place of the messages, also when the refusal arrives after messages were loaded. While
  the first read is on its way the thread shows its loading state rather than the messages it holds. A
  conversation Platform no longer has shows "That conversation was not found. It may have ended." The reply box and the
  actions stay. Any other failure keeps the messages on screen, also while the thread reads again. (#518)

- **The workspace says "conversation not found" in the agent's language.** Opening a conversation the console does not
  hold showed the text in English in every locale. It now shows the same localized text as the thread. (#518)

- **`VerbaraWebChat.destroy()` now clears the conversation the widget kept in the browser.** Along with the visitor id
  and profile on the site's page, it now clears the messages shown, the open session and any unsent messages from the
  widget's own storage. The widget
  also keeps its message history per visitor now, so a new visitor starts with an empty conversation. `destroy()` now
  returns a promise that resolves once the widget is removed; a page that navigates away should wait for it. A widget
  started again right after `destroy()` opens its frame only once the previous one is gone, and the page listens only
  to its own widget's frame. (#516)

- **Every agent-console surface names a channel in the agent's language.** The contact search result in the
  new-conversation dialog, the badge in the conversation header and the contact's past conversations showed the raw
  value, such as `webchat`, or an English table of their own. They now use the same localized label as the rest of the
  console, and a value with no label still shows as it came. (#502)

- **The own-sessions page marks the session you are using.** `/profile/security/sessions` reads
  `GET /api/v1/auth/sessions` and revokes with `DELETE /api/v1/auth/sessions/{tokenId}`, the routes the sign-in cookie
  reaches, so the current device carries its badge and cannot be revoked from the list. It keeps the last-activity column,
  shows a device label, and shares one list with the `/profile/security` card. A `session-is-current` refusal,
  an already-ended session or any other failure is reported in the user's language, never in the server's text, on both
  surfaces. Ending the other sessions from the card reports success instead of a failure. **Requires Platform ≥ 2.38.0**
  (the release that carries `profile-sessions-use-the-auth-route`). (#503)

## [3.29.0-web] - 2026-11-01

The agent console uses what the server now offers: transfers carry the note and read real targets, the new-conversation
dialog shows only the tenant's channels, and the agent's fixed text is localized. **Requires Platform ≥ v2.37.0**: an older
Platform has none of the routes these controls read, so upgrade Platform first.

### Fixed

- **A transfer note over the limit is reported from its code.** Platform's `transfer-note-too-long` refusal shows a
  localized message in the three locales, not the generic failure. (#498)
- **An Agent can transfer a conversation to a real target.** Both transfer dialogs read
  `GET /api/v1/transfer-targets/queues` and `/agents`, which an Agent may call, instead of the admin routes that answered
  it with an empty list. They search on the server, read only while open, disable a `Busy` agent and show the state in the
  agent's language. (#498)
- **A transfer note reaches the next agent.** The digital dialog sends the note it always asked for, trimmed and up to
  1000 characters. The warm and cold switch, which changed nothing, is gone. (#498)
- **The new-conversation dialog offers only the channels the tenant can start on.** The fixed list, which promised channels
  no connector serves, is gone: the dialog reads `GET /api/v1/channels/available`, selects the first listed channel and shows
  each one under a localized label. With an empty list or a failed read, a failed refresh included, it shows a notice and
  the start stays disabled. Needs a Platform that carries the route. (#498)
- **A live system message is no longer shown as the customer's.** A `conversation.message` with `sender` `System` renders
  as the same system row the history gives it. (#498)
- **The reply composer no longer offers an attachment it cannot deliver.** A sent message carries text only and the upload
  route is closed to an Agent, so the attachment button and its upload are gone. The thread keeps rendering received media,
  and the media diagnostic page keeps its upload. (#498)
- **The security pages stop leading to a dead address, and "go home" stops looping.** Finishing a second-factor enrolment
  and leaving the recovery-code page went to `/admin/profile/security`, which no route serves; both now return to
  `/profile/security`. "Go home" on `/unauthorized` goes to the default route of the user's role, the one sign-in uses,
  instead of `/`, which sent an Agent through `/admin` and back to `/unauthorized`. No API change. (#498)
- **The agent console's fixed text follows the agent's language.** The empty inbox, the `/agent` prompt, the supervision
  banner, the assigned and offered toasts with their actions, the action of a critical notification, the contact panel's
  heading, edit action and channel names, the label on the agent's own sent message and the user menu's fallback now come
  from the locale files in en-US, es-419 and pt-BR. A notification's title and body stay as the server wrote them. (#498)

## [3.28.0-web] - 2026-10-31

The console carries the tenant's brand, and an agent's first load drops by 39 %. Every user can reach their own security
page at `/profile/security`, which the next Platform release links to; **requires Platform ≥ v2.33.0**, as 3.27.1-web did.

### Added

- **The sign-in page and the console carry the tenant's brand.** Both show the tenant's name, logo, favicon and
  primary colour, read from the anonymous `GET /api/v1/branding/{tenantId}` route: the sign-in page for the tenant
  it resolves (from the host, or from the tenant field once it is left), the signed-in console for the requests'
  tenant. A tenant with no branding keeps the Verbara defaults, and a value that
  fails the safety rules is dropped. (#492)
- **The webchat widget shows "Powered by Verbara".** Every widget state (loading, pre-chat form, conversation and
  survey) is framed with the line, which stays inside the widget's viewport while the content above it scrolls. (#492)
- **Every page title ends in ` · Verbara`.** The tab title is the page's title, then the tenant's display name when
  there is one, then the ` · Verbara` suffix; the sign-in, forgot-password, reset-password, unauthorized, setup and
  profile-security pages gain their own titles. (#492)
- **A Customer without its own branding row is branded from its Partner** only with a Platform that carries
  `public-branding-inherits-from-parent`; with an older Platform such a Customer keeps the Verbara defaults. (#493)

### Changed

- **Opening a conversation no longer downloads the chart and PDF libraries.** A bundler default had pulled
  `vendor-charts` and `vendor-pdf` into the entry, so every route paid for them and `/agent/conversation/:id` weighed
  770,806 B gzip-9. It now weighs 471,210 B, 38.9 % less; charts load with the pages that draw them, and PDF on export.
  CI's `build` job gains `scripts/check-agent-closure-in-dist.py` (`Verbara.Platform.Web/ADR-0014`): it reads the
  source maps of that route's static closure and fails on a module from `src/admin`, `src/analytics` or
  `src/operations`, on the libraries behind `vendor-(charts|pdf|grid|flow)`, past 500,000 B gzip-9, or when it cannot
  measure. No API, route or deployment change. (#494)
- **The rail's agent alert badge counts on every route, and the campaign monitor reads the API on every entry.** The
  badge used to depend on what a visit to `/agent` had left in memory. The console now loads the agent's identity on
  every route for a user with `contacts:conversation:handle`, so an agent who starts on `/operations`, or stays away
  from `/agent`, still sees the count; those users now send `GET /api/v1/agents/me` outside `/agent`, and anyone else
  does not send it from there. The same agent also gets the new-conversation toast outside `/agent`, and an idle sign-out
  outside `/agent` now sets a routable agent offline. An aux state such as Break excuses the idle timeout only inside
  `/agent`. Reopening the monitor within 30 s used to show the old snapshot; it now reads the API
  and replaces what it shows. CI's `lint` job now fails when `src/core` or `src/shell` statically imports a feature
  domain, by alias or relative path, type imports and tests included; a dynamic `import()` or a `vi.mock` is not seen. No API, route or deployment change. (#496)

### Fixed

- **The queue form carries the API's wrap-up range.** The wrap-up time accepts a whole number from `0` to `600`, and
  a value outside it shows an error on the Wrap-up tab, which opens, instead of a failed save: since Platform
  `v2.36.0` the API answers 400 to it. `0` is now sent as `0` (it used to become `30`); an empty field still sends
  `30`. A queue already stored outside the range must be given a value in range before it saves. (#495)
- **Every console user can reach their own security page.** The user menu sent everyone to `/admin/security`, which an
  Agent cannot open, so an Agent had no way to change its password. The page now lives at `/profile/security`, which
  needs a session and no permission, and the menu goes there. `/admin/security` keeps rendering the same page under its
  admin guard. No API change. (#497)

## [3.27.1-web] - 2026-10-28

The sign-in tenant guess follows the server's host rules (Platform/ADR-0038); **requires Platform ≥ v2.33.0**, as
3.27.0-web did. A console opened at a host with a trailing dot or an upper-case reserved label no longer pre-fills a
phantom tenant. (#489)

### Fixed

- **The sign-in tenant guess follows the server's host rules.** The console now lowercases its host and drops one
  trailing dot before guessing a tenant from it, so a two-label host typed with a trailing dot (`acme-corp.lan.`) no
  longer pre-fills a phantom tenant (`acme-corp`) and `www` / `api` / `localhost` are reserved in any case — the same
  rules Platform/ADR-0038 applies on the server. A host that yields no guess shows the tenant field open and empty, as
  an IP host already did. No caller, API or i18n change.

## [3.27.0-web] - 2026-10-27

Verbara as self-hosted software only — the console drops the hosted tiers and the hosted-AI wording
(verbara-meta/PDR-0006); **requires Platform ≥ v2.33.0** for the five-tier `LicenseTier` types. The licence page and
the system page name exactly the five self-hosted tiers, and a retired tier name sent by an older Platform is shown as
received. The AI typification settings say the platform operator provides the language model, and the README
describes Verbara as software each company installs and operates on its own infrastructure. (#473, #485, #486)

### Changed

- **AI typification settings no longer present Verbara as running a service.** The AI-source toggle now reads
  "Use platform-provided AI" and says "The platform operator provides the language model" (es-419 «IA provista por la
  plataforma», pt-BR «IA fornecida pela plataforma»): the `PlatformManaged` source uses the provider and key that the
  operator of the deployment configures. Values only — no i18n key, API field or behaviour changes. Related source
  comments and the smb-owner persona specs drop "Verbara-hosted"/"SaaS" wording, and `README.md` carries the canonical
  sentence: Verbara is omnichannel contact-center software, licensed for each company to install and operate on its
  own infrastructure (verbara-meta/PDR-0006). (#473, #485)
- **Licence page and system page: the retired hosted tiers are gone.** The licence tier labels and the generated
  `LicenseTier` type drop `SaaSBusiness` and `SaaSEnterprise` (verbara-meta/PDR-0006); the console names exactly
  `None`, `Developer`, `SelfHostStartup`, `SelfHostBusiness` and `WhiteLabel`. A tier name the console does not know,
  including a retired one sent by an older Platform, is shown as received. The API types are regenerated from the
  Platform document that retires tiers 4 and 5, which also carries Wave 1's reworded `aiSource` descriptions. (#486)

### Dependencies

- **npm pins swept forward — 11 Dependabot merges since `v3.26.0-web`, recorded here as one movement.** Runtime:
  `@tanstack/react-query` 5.104.3 → 5.104.5 and `@tanstack/react-virtual` 3.14.21 → 3.14.22 (#474), `i18next`
  26.4.7 → 26.5.2 with `i18next-http-backend` 4.0.3 → 4.0.4 and `react-i18next` 17.0.19 → 17.1.0 (#477),
  `@hookform/resolvers` 5.9.1 → 5.9.2 (#478), `lucide-react` 1.42.0 → 1.59.0 (#481), `react-is` 19.3.0 → 19.3.1
  (#483) and `jspdf-autotable` 5.0.8 → 5.0.9 (#484). Dev/toolchain only, never in the bundle: `vite` 8.3.4 → 8.3.5
  (#475), `eslint` 10.12.0 → 10.13.0 (#476), `@playwright/test` 1.64.0 → 1.64.1 (#479), `@axe-core/playwright`
  4.13.0 → 4.14.0 (#480) and `github/codeql-action` 4.38.3 → 4.39.0 (#482). No product source changed with them.

## [3.26.0-web] - 2026-10-25

The console side of the dialer hardening train; **requires Platform ≥ v2.32.0**. Disposition codes gain an "Adds to
do-not-call list" switch and Platform's four categories, the campaign monitor no longer breaks on an active campaign,
and a new predictive campaign asks for its target abandon rate in percent and sends it as a rate, which Platform
v2.32.0 requires. Against an older Platform the do-not-call switch is ignored. (#470)

### Added

- **Campaigns → disposition codes: "Adds to do-not-call list".** The disposition dialog has a switch, sent as
  `addsToDnc` on create and update and read back from the code; a call an agent types with such a code adds the
  number to the tenant's do-not-call list and is not called again, nor given a callback or a retry. The dispositions
  table marks these codes. A code from an older Platform, with no `addsToDnc`, reads as off. The update body now
  carries only the members Platform's update request has (no `code`, which can no longer be edited), and `isSuccess`
  follows the category: `true` for Success on create, and on update only when the category changed. (#470)

### Changed

- **Campaigns → disposition codes: the category offers Platform's four categories** — Success, Failure, Retry and
  System result — and an edited code preselects its stored category, shown with the same labels in the table. The
  former Callback, No answer, Busy, DNC and Other items go: Platform stored each of them as System result and none
  could be read back into an option. (#470)

### Fixed

- **Operations → Campaign monitor: an active campaign no longer breaks the page (Web #460).** The monitor reads
  Platform's campaign status (`"Active"`) like every other campaign page, shows every status with a localized label,
  and shows a status it does not know as it came, with no action. The status filters work, and the live
  `campaign.status_changed` and `campaign.metrics_updated` events now reach the card they name: they update its
  status and its five metrics only, keeping its key and name. (#470)
- **Campaigns → new predictive campaign: the target abandon rate is asked for in percent and sent as a rate
  (Web #461).** The dialing step asks for "Target abandon rate (%)" (default 3, 0.1 to 10) for every predictive
  campaign and sends it as `targetAbandonRate` = percent / 100; a value outside the range is refused on the field.
  It used to send its "Target Wait (seconds)" value (default 15) as the abandon rate; that input is gone. The
  campaign detail page shows the rate as a percentage (`0.03` reads 3 %, not 0.03 %). (#470)

### Dependencies

- **Two `npm-security` group merges, dev/toolchain only, never in the bundle:** `fast-uri` 3.1.7 → 3.1.9 (#468) and
  `undici` 7.30.0 → 7.30.1 (#469), both transitive lockfile moves. No product source changed with them.

## [3.25.3-web] - 2026-10-24

Patch release, paired with Platform v2.31.1: the DNC list form creates tenant lists, which v2.31.1 requires.

### Fixed

- **Admin → DNC Lists: a list created in the console is now scoped to the tenant.** The create form sends
  `scope: "Tenant"` and no longer offers a scope choice; it used to default to `global`, which Platform v2.31.1
  refuses on this route (a Global list applies to every tenant and is the host operator's). Editing a list sends its
  name only, so a Global list keeps its scope and is never sent back as Global; its scope is still shown, read-only.
  A refused save now shows a localized message instead of the server's text. The scope badge and the list page's
  scope label read Platform's `Tenant`/`Global` names (the form's old `campaign` option was not a Platform scope). (#466)

## [3.25.2-web] - 2026-10-23

**v3.25.1-web was tagged but never published.** Its release run (39976755769) timed out three times in the
`linux/arm64` image build, in the `npm ci` that runs under QEMU emulation, so no image and no GitHub Release exist
for it. 3.25.2-web carries the same changes, which are listed under [3.25.1-web] below. Nothing else changed in
the product.

### Changed — CI

- **The release job's image build may now take 45 minutes instead of 25.** The `timeout-minutes` of the
  multi-arch build step in `release.yml` goes from 25 to 45. A tag runs the `release.yml` of the commit it points
  at, so this reaches v3.25.2-web and later tags, not v3.25.1-web.

## [3.25.1-web] - 2026-10-23

### Fixed

- **Admin → Campaigns: a campaign created or edited in the console now names its target queue.** The wizard and the
  campaign's edit form send the chosen queue's name as `targetQueueName`. Before this, the wizard sent the queue's id
  as `queueId`, a field the campaign API does not have and ignored, so every campaign created in the console was
  stored with no queue, and the edit form had no way to set one. Once the dialer places calls (Pro v2.20.0-pro with
  the Platform release of the dialer change, Platform #436), every answered call of a campaign with no queue is hung
  up. The edit form now has a queue select, preselected with the campaign's saved queue (a saved queue the list does
  not show appears as "not in the queue list"), and it refuses to save without a queue, except for an agentless
  (`Robot`) campaign. A campaign the console created before this release has no queue until it is edited and one is
  chosen.

  The wizard no longer lets a campaign be saved or launched without a queue: Next, a jump to a later step, Save Draft
  and Launch all check the form and, on an error, show the first step that has one. Save Draft now sends every
  step's values whichever step it is pressed on. Before, a Save Draft from the basic step dropped the other steps'
  values, and one from the dialing or schedule step sent nothing. Choosing a team no longer fails the create (the
  team's id was sent as a number where the API expects a string). A campaign created in the console now keeps the
  global DNC check on (`dncEnabled: true`); the console used to leave it off. Campaigns the console created before
  this release keep it off; the edit form does not show the setting, and the API turns it on
  (`PUT /api/v1/admin/campaigns/{id}` with `dncEnabled: true`).

  The status badge and the Start, Pause, Resume and Stop actions now work, in the campaign list and the campaign
  page. Platform sends the status as `Draft`, `Active`, `Paused`, `Completed` or `Archived`, and the console
  compared it in lowercase, so no action button showed and the badge showed a missing translation key. `Archived`
  has its own badge, and a status the console does not know is shown as sent, with no actions.

  Limits: the queue selects list the first 100 queues (a saved queue beyond them is kept when the campaign is
  edited), and the wizard's team select the first 100 teams. The wizard's DNC list, caller-id pool and holiday
  calendar choices stay on screen but are not sent: no campaign field carries them, and Platform never stored them.
  (#459)

### Dependencies

- **npm pins swept forward — 12 dependency merges since `v3.25.0-web`, recorded here as one movement.** Runtime:
  `react` / `react-dom` 19.3.0 → 19.3.1, `@base-ui/react` 1.8.0 → 1.9.0, `dompurify` 3.4.16 → 3.4.17,
  `react-hook-form` 7.89.0 → 7.90.0, `zod` 4.6.5 → 4.6.7, `@tanstack/react-query` 5.104.1 → 5.104.3,
  `@tanstack/react-virtual` 3.14.14 → 3.14.21 (`virtual-core` 3.19, #458), and `i18next` 26.4.3 → 26.4.7 with
  `react-i18next` and `i18next-http-backend` (#446, #450, #451, #453, #455). Dev/toolchain only, never in the
  bundle: `vitest` and `@vitest/coverage-v8` 4.1.11 → 4.1.12, `typescript-eslint`, `@playwright/test` 1.63.0 →
  1.64.0, `allure-playwright`, `hono` in the `npm-security` group, and `github/codeql-action`
  (#448, #449, #452, #454, #456, #457). No product source changed with them; #458 also mocks the `client*` element
  sizes in the virtualized test suites, which `virtual-core` 3.19 reads.

## [3.25.0-web] - 2026-10-18

**Requires Platform ≥ v2.30.0 for WebChat.** The widget reaches visitors only through the bundled gateway's
`/ws/` location, and a tenant without an active WebChat channel gets the widget's "chat not available" state from
the `404` that Platform v2.30.0 returns. Behind the gateway of Platform v2.29.0 the widget loads but cannot hold a
conversation.
The registration-trunk form's client-URI rule matches the `client-uri-required` refusal Platform v2.30.0 adds.
Upgrade the console together with the API.

### Added

- **CI: a console API call must name a route the OpenAPI document declares.** A new step in the required `lint`
  job (`npm run lint:api-routes`, `scripts/check-api-routes.py`) reads every `customFetch` /
  `customFetchWithHeaders` call and every raw `fetch('/api/...')` with a literal URL in `src/`. It fails when the
  path is not in `src/core/api/generated/openapi.d.ts`, or is there without that method. A literal segment never
  passes as a `{param}` (so `/notifications/rules` is not `/notifications/{id}`). Not covered: a URL or method
  built in a variable (one `customFetch` today, plus the raw `fetch(url)` calls in the webchat transport, audit
  export and retention run-now), and a route Platform changes after the committed OpenAPI snapshot was generated. This is the class of bug behind the
  route reorder 405 (#413) and the notification rules page (#418): the request compiled and its mocked tests
  passed, and only a real server refused it. The one call left over, the CDR transcript route, is frozen in
  `console-api-routes-baseline.json`, which can only shrink. No change to the console itself. (#423)

### Changed

- **Admin → Channels → WebChat: the only setting is the default queue.** The form now offers one optional field,
  `defaultQueueId` (the queue new WebChat conversations go to), the same queue picker WhatsApp has. Enabling WebChat
  needs no keys, in the channel form and in the setup wizard alike. (#442)

- **Admin → WebChat: the page says who can use the snippet, and when chats cannot start.** A sentence under the
  snippet states that any website that includes it can start chats for the tenant. When the tenant's WebChat
  channel is off or not configured, the page shows a warning that points to Admin → Channels, where it is enabled. (#442)

- **WebChat widget: a tenant without an active WebChat channel gets a clear "chat not available" state.** When
  Platform answers the session request with 404, the widget says the chat is not available, disables the composer
  and makes no further attempts in that page load. Text the visitor typed while the widget was starting is not kept
  for a later session, and the message says it was not sent. Other failures keep retrying with the existing
  backoff, as before. WebChat sessions require the tenant's WebChat channel to be active; enable it in
  Admin → Channels. (#442, Platform #447)

### Fixed

- **Web image: the console and the widget demo page may be framed only by their own origin.** They now send
  `Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`. The WebChat frame under
  `/webchat/embed/` keeps `frame-ancestors *` so customer sites can embed it. (#444)

- **WebChat SDK: a fixed SDK now reaches visitors who already loaded it.** The image served
  `/webchat/v1/verbara-webchat.js` as cacheable for a year and `immutable`, under an address that never changes (the
  snippet customers paste), so a browser that had loaded it kept that copy and never asked again. It is now cached
  for 5 minutes and revalidated (`public, max-age=300, must-revalidate`); the file is about 3 kB. (#433, #441)

- **WebChat widget: it now works when embedded on a site on another domain.** The SDK loaded the widget's frame,
  and pointed its messages, at the origin of the page it was placed on, so on a customer's own site (for example
  `https://shop.example.com` with the script from `https://chat.example.com/webchat/v1/verbara-webchat.js`) the
  frame, its API calls and its socket went to the customer's site and the widget never started. The SDK now takes
  that origin from its own script address (or from `apiBase`, resolved against the script), loads the frame from
  it, and talks to the frame on that origin only. Inside the frame, the session request and the socket always use
  the frame's own origin, whatever `apiBase` the page passes, and messages go to and are accepted from the host
  page's origin only (`location.ancestorOrigins`, or a `hostOrigin` parameter the SDK adds to the frame's address
  in browsers without it). The image's nginx lets any site frame `/webchat/embed/` (`frame-ancestors *`, no
  `X-Frame-Options`) and serves the SDK with `Cross-Origin-Resource-Policy: cross-origin`.
  (#426, #440)

- **WebChat widget: the image now ships it, styled.** The Dockerfile ran only `npm run build`, and the widget's
  output under `public/webchat/` is gitignored, so the image had no `/webchat/v1/verbara-webchat.js` and no
  `/webchat/embed/` page. Even `npm run build:all` left it out on a clean tree, because it built the console (which
  copies `public/` into `dist/`) before the widget. `build:all` now builds the widget first and the Dockerfile runs
  it. The embed page also loaded no stylesheet, so every class in it did nothing; it now has its own Tailwind
  stylesheet, scoped to the widget's files. The widget is built without sourcemaps. CI's `build` job runs the same
  `build:all` and a new step (`scripts/check-widget-in-dist.py`) fails when `dist/` lacks the SDK bundle, the embed
  page, its script or its stylesheet, or carries a sourcemap under `webchat/`; `.size-limit.json` adds budgets for
  the SDK (12 kB gzip) and the embed's JS and CSS. The image's nginx now proxies `/ws/` (the widget's socket,
  `/ws/webchat/{id}` on the Web host) to the API with WebSocket upgrades, which Kubernetes needs because the web
  hostname routes wholesale to this image. Compose deployments route `/ws/` at Platform's gateway instead and need
  a Platform version with its `/ws/` location (Platform #441). (#429, #437)

- **Admin → Outbound routes: Save order now saves.** The console sent the new order with `POST`, but Platform maps
  `/api/v1/admin/routes/reorder` only for `PUT`, so every save got a 405 and the order never changed. The request now
  uses `PUT`, as the OpenAPI document declares. Works with any Platform version that has the route. (#417)

- **Admin → Trunks: a registration trunk now asks for its client URI.** The trunk wizard (register mode) and the edit
  form let a registration URI be saved without a client URI, or with a bare host instead of a `sip:`/`sips:` URI.
  Asterisk refuses such a registration, so the trunk saved and never registered. Both forms now require the client
  URI whenever there is a registration URI and check that both start with `sip:` or `sips:`. They show the problem on
  the field instead of the API's 400 (`client-uri-required` / `invalid-sip-uri`, Platform #429) as a toast. On edit,
  a URI left as stored is not re-checked, so a trunk saved before these rules stays editable. Works with any Platform
  version; Platform #429 adds the same rules on the API side. (#420)

- **WebChat widget: no more history request after a chat starts.** Right after creating a session, the widget asked
  for that session's messages with `GET /webchat/sessions/{id}/messages`. Platform maps no such route, so every new
  chat got a 405, which the widget hid. The session was always new, so there was never history to fetch; a returning
  visitor's history comes from the browser cache (the last 100 messages), and still does. Had the route existed, its
  empty answer would have replaced that cached history on screen. The request and `fetchHistory` are gone. History
  that follows a visitor across browsers or devices is not built. (Platform #434, #425)

- **WebChat widget: the pre-chat form submits again.** The SDK loads the widget in a sandboxed iframe whose
  `sandbox` lacked `allow-forms`, so the browser blocked the pre-chat form ("Blocked form submission … the
  'allow-forms' permission is not set"). No visitor got a session and no message was sent. The sandbox now
  includes `allow-forms`; its other permissions are unchanged. Sites that embed the SDK pick it up with the new
  SDK build. (#428, #436)

- **WebChat widget: visitor messages reach Platform.** The widget sent each message as `{"type":"message","body":…}`,
  but Platform reads the text from `text`, so it saw an empty message and dropped it, both for a message typed
  online and for one queued offline and sent on reconnect. The widget now sends `{"type":"message","text":…}`, the
  shape Platform's own tests and its older widget use. (#430, #436)

- **WebChat widget: agent replies show their text.** Platform sends each agent reply as
  `{"type":"message","data":{"blocks":[…]}}`, but the widget read a `body` field that is not there, so every reply
  showed as an empty bubble. The widget now reads the blocks: text blocks, and the prompt of a quick-reply block,
  become the message text in order (the reply buttons are not shown), and image, video, audio and file blocks
  become attachments (only `http`/`https` links). Location blocks and block types the widget does not know are
  skipped. Works with any Platform version that has the WebChat socket. (#432, #436)

- **WebChat widget: a returning visitor, or one the site identifies, gets a session.** The widget created a session
  and opened its socket only when the visitor submitted the pre-chat form. A visitor whose name and email were
  already known (passed by the site in `visitor`, or saved from the form on an earlier page) never saw the form, so
  no session was created and every message waited in the browser's offline queue. The widget now starts the
  session as soon as it opens with a known visitor, and sends the queued messages, in order, once the socket opens.
  It also keeps the session in the browser: opening the widget again, on a reload or another page of the site,
  within 30 minutes of the visitor's last activity continues the same conversation instead of starting a new one
  on every page. When Platform no longer knows the stored session (it was idle too long, or Platform restarted),
  the widget gives up on it after a few socket attempts and starts a new one, instead of reconnecting forever. The
  status shows "Online" only once Platform confirms the socket. If Platform refuses to create a session (for
  example its per-address limit answers 429), the widget says the chat could not start and tries again, waiting
  longer each time up to 30 seconds; the visitor can keep typing meanwhile. The SDK's `destroy()` forgets the
  visitor, so the next visitor does not resume their session. (#426, #439)

### Removed

- **Admin → Notification rules page.** The page and its `/api/v1/notification-rules` client are gone. Platform never
  mapped that route, and the permission the page required (`notifications:rule:configure`) does not exist in Platform,
  so no one could reach the page and every call would have failed. The notification center (the bell and the
  `/notifications` endpoints) is unchanged. (#418, #422)

- **Admin → Channels → WebChat: the Widget Key and Allowed Origins fields.** WebChat needs no keys. A tenant that
  saved them sees them in the form's legacy section as stored keys, each with **Remove**. (#442)

## [3.24.0-web] - 2026-10-16

**Requires Platform ≥ v2.29.0.** The chat close, the silent listen, the trunk refusal, the sign-in
and MFA refusal codes, the recovery-code throttle and the regeneration banner all read codes and
routes that Platform v2.29.0 adds. Upgrade the console together with the API. Against an older
Platform the no-schema panel's Close of an Active or On hold chat shows the generic failure toast,
because Platform before v2.29.0 refuses that `/close` with a 400 from every agent-held state; the
other items say below what an older Platform shows.

### Added

- **Close a chat that has no typification schema.** When no schema is bound for the conversation,
  the wrap-up sheet now offers "Close conversation" next to Cancel instead of a dead end; it closes
  the chat from Active, On hold or Wrap-up and closes the sheet. A live voice call gets no Close (the
  call ends it). The panel's notes box is gone: `/close` takes no notes, so whatever the agent typed
  there was discarded. The panel's copy no longer tells the agent to "add notes and close". (#400)
- **Silent listen from the operations console (requires Platform ≥ v2.29.0).** A supervisor who
  holds `contacts:conversation:monitor` gets a Listen control on a live voice call, in the voice
  monitor (keyed by the row's `conversationId`, disabled with its reason when the call is not
  tracked as a conversation) and in the conversation detail of a Voice conversation that is Active
  or On hold. Listen offers two destinations: in the browser, through the receive-only listen user
  agent, or on the supervisor's phone, which tells them to answer and press 1 and never shows the
  number. The browser choice is shown unavailable with its reason when the listen user agent is not
  registered. The control shows connecting and listening only from Platform's answer, follows the
  listen until it ends, and stops it; a listen started elsewhere or before a reload is shown with
  Stop listening when the monitor opens. Every refusal shows its localized message with
  `data-error-code`, and "already listening" offers to stop the running listen. (#401)
- **Listen phone in the admin user detail.** An administrator sets or clears the number a
  supervisor's phone listen rings. The number is sent as typed, trimmed; a number that is not in
  international format keeps the editor open with its localized message. (#401)
- **Prompt to regenerate recovery codes (requires Platform ≥ v2.29.0).** While `GET /users/me`
  reports `recoveryCodesNeedRegeneration: true`, the console shell shows a non-blocking banner
  (`data-testid="recovery-codes-banner"`) that links to the recovery-code regenerate page. Dismissing
  it hides it for that user in that tenant on that browser, or for the rest of the session when
  browser storage is unavailable. It is never shown while impersonating. Against an older Platform
  the field is absent and no banner appears. (#415)

### Changed

- **Close refusals by code.** A close answered `typification-required` (the tenant binds a
  published schema) opens the wrap-up sheet for that conversation with a localized message; a close
  answered `conversation-not-closable` shows its message, re-reads the conversation and updates the
  panel to the state Platform holds. Both codes are localized in EN-US, ES-419 and PT-BR and carry
  `data-error-code`. A closed conversation now leaves the inbox at once instead of waiting for the
  state-change event. (#400)
- **Generated API types** regenerated from Platform #375's OpenAPI document: `/close` and `/typify`
  declare their 409 `ErrorResponse`; the same document also brings Partner-channel response types
  already on Platform `main`. (#400)
- **Generated API types** regenerated from Platform #378's OpenAPI document: the silent-listen
  routes and their schemas, and `ActiveSessionDto.conversationId`. (#401)
- The supervisor's "Whisper sent" toast carries `data-toast="whisper-sent"`, and the whisper box
  and its send button carry `data-testid` selectors, for locale-proof end-to-end checks. (#401)
- **Supervision no longer uses the realtime hub (requires Platform ≥ v2.29.0).** The voice
  monitor's "Supervise" and "Stop" buttons are gone: they invoked a hub method Platform never
  implemented, showed "supervising" even when the call failed, sent the Agent Assist session id
  where a conversation id was expected, and were hard-coded English. A silent listen over Platform's
  REST routes replaces them. The hub keeps the supervisor's text whisper. (#401)
- The voice monitor's transcript pill reads "Live transcript" instead of "Listening", so the word
  "listen" names only the silent listen. (#401)
- A supervisor who holds `contacts:conversation:monitor` now registers a receive-only listen user
  agent while the operations shell is open, on deployments that expose `asteriskWssUrl`. It never
  asks for the microphone, never places a call and rejects every call it did not start. (#401)
- **Calls over a trunk with no address to call name the trunk (requires Platform ≥ v2.29.0).**
  Click-to-dial, the voice transfer to an external number and the silent listen on the
  supervisor's phone show a localized message when Platform refuses with `trunk-not-dialable`:
  the trunk (by its `trunkId`) has no address to call, and an admin must set the trunk's host. The
  message is localized in EN-US, ES-419 and PT-BR and carries `data-error-code="trunk-not-dialable"`.
  Click-to-dial and the voice transfer now report their failures by code; every other failure shows
  the same text as before, under `data-error-code="dial-failed"` or `"voice-transfer-failed"`. (#414)
- **Sign-in tells an inactive tenant apart from an inactive account (requires Platform ≥ v2.29.0).**
  The password and API-key forms, and the MFA step, show a tenant-suspended or a
  tenant-pending-deletion message, each telling the user to contact their administrator, when
  Platform refuses with `tenant-suspended` or `tenant-pending-deletion`; `login-error` carries the
  matching `data-error-code`. On the password form they appear whenever a tenant is given, typed or
  taken from the subdomain; on the MFA step as well, because the verify request now carries the
  tenant the sign-in used; on the API-key form only when the console is served on the tenant's
  subdomain. A 403 without one of the sign-in codes still shows the
  account-not-active message, which is what an older Platform's answers keep showing. Both messages
  are localized in EN-US, ES-419 and PT-BR. (#415)
- **The MFA step says what happened (requires Platform ≥ v2.29.0).** Each verify outcome is read by
  status and machine code, never by body text: used-up attempts show their own message and return
  to sign-in; a server error (500 or above) has its own message and keeps the code screen open for
  a retry; an expired challenge is recognised by its code only; a wrong code still asks for another;
  and a 403 or a locked account (423) closes the step and shows the sign-in message. The step's
  message carries `data-testid="login-mfa-error"` with `data-error-code` (`challenge-exhausted`,
  `server-error`, `challenge-expired`, `invalid-code`, `rate-limited`, `mfa-error`). Against an
  older Platform an outcome without its code falls back to today's message. (#415)
- **A throttled recovery-code mint asks the user to wait (requires Platform ≥ v2.29.0).** When
  setting up MFA, completing enrolment or regenerating recovery codes is answered 429, the toast
  shows a localized wait-and-retry message with the `Retry-After` seconds, or without a number when
  the header is missing, under `data-error-code="recovery-codes-throttled"`, instead of the server's
  text. A successful mint now refreshes the signed-in user (`['me']`), so the regeneration banner
  clears at once. An older Platform answers no 429 and nothing changes. (#415)

## [3.23.0-web] - 2026-10-11

**Requires Platform ≥ v2.28.0.** The channel form reads the redacted credential list
(`{ key, isSet }`) and the coded connection test, and the new-conversation dialog sends the
`initialMessage` and template fields and reads the start refusal codes, all of which Platform
v2.28.0 adds. Consoles before v3.23.0-web expect `/admin/channels` to send credential values back,
which Platform v2.28.0 no longer does: their channel detail shows the key list as unreadable
entries instead of values, and their channel form still makes the admin type every secret again on
each save (consoles before v3.22.0-web, which send `ApiToken` and `PhoneNumber`, get
`400 unknown-credential-key` on WhatsApp). Upgrade the console together with the API. The v3.21.0-web and v3.22.0-web
end-to-end specs `conversation-refusals` and `monitor-takeover-and-contact-search` fail against
Platform v2.28.0 because their routing helper gave the WebChat session id to a contact of its own;
this release fixes the helper (see Changed).

The Partner-channel items below (the 409 refusals, the currency refusals, plan inheritance and the
Partner share of the peak day) take effect against Platform v2.28.0, which carries the
Partner-channel pilot fixes.

### Added

- **Connection test on the channel form.** "Test connection" runs the provider test and shows the
  result in place: on success, the WhatsApp number's verified name; on failure, a localized line for
  the code (`provider-rejected`, `provider-unreachable`, `channel-not-configured`, `not-testable`,
  or a generic line for any other code). When the provider rejects the configuration, its own
  message follows. (#395)
- **The webhook URL to give the provider.** For WhatsApp, Messenger and Instagram the channel form
  shows the tenant's webhook URL (`<console origin>/api/v1/webhooks/<tenant>/<channel>`) with a
  copy button. During an impersonation it names the impersonated tenant. The setup wizard's test
  step shows the console's real address instead of `https://your-api.com`. (#395)
- **More WhatsApp settings.** The form and the setup wizard list all seven keys Platform accepts:
  `AccessToken`, `PhoneNumberId`, `AppSecret` and `WebhookVerifyToken` (required), and `WabaId`,
  `ApiVersion` and the default queue for inbound conversations (optional, chosen from the tenant's
  queues). (#395)
- **Start a conversation with a message.** The agent's new-conversation dialog requires a first
  message and starts the conversation in the agent's own name; on success it opens that
  conversation, or the agent's existing open one with the contact. On WhatsApp, "Send a WhatsApp
  template" adds the template name and language (default `en_US`); the template is sent instead of
  the text, and templates with parameters are not supported. (#395)
- **Refused starts are explained in place.** Each refusal code Platform v2.28.0 returns is shown
  inside the dialog in the user's language, with the action it calls for:
  `whatsapp-template-required` opens the template fields; `conversation-not-sendable` offers to open
  the agent's own conversation; `conversation-open-elsewhere` links a supervisor (with
  `contacts:conversation:monitor`) to that conversation in the monitor, and never takes it over;
  `start-persist-failed` tells the agent the contact already got the message, so it must not be sent
  again. (#395)
- **The digital monitor opens from a link.** `/operations/monitor?tab=digital&conversation=<id>`
  opens the digital tab with that conversation's detail. A takeover still asks for confirmation.
  The tab lists only the first 25 conversations, so a linked conversation that closed or sits
  further down shows a "not in this list" notice instead of its detail. (#395)
- **Partner share of the peak day on the licence page.** Each tenant in the peak-day breakdown
  names its channel: its Partner's name, "direct", or "unknown" when the tenant no longer exists.
  Below it, the card lists each Partner's licensed agents on the peak day and the direct remainder
  (the peak minus the Partner subtotals), the figure the monthly self-declaration needs. The export
  still downloads byte for byte, its new `tenants[]` map included. (#396)
- **A new Customer inherits the Partner's plan.** The Partner "create customer" form defaults to
  "Inherit the Partner's plan" and then sends no plan, so the Customer gets its Partner's plan;
  picking Starter, Pro or Enterprise still sends that plan. (#396)

### Changed

- **Saved credentials are never shown again.** Each key carries a "set" or "not set" badge and the
  inputs start empty. A field left blank keeps the stored value, so the form can be saved without
  re-entering secrets, and a required key is only required until it is set. An optional key, or a
  key outside the channel's list (such as the `ApiToken` and `PhoneNumber` that consoles before
  v3.22.0-web saved, listed in their own section), can be removed, with undo until saving.
  `WebhookVerifyToken` is masked like the other secrets. The channel detail shows key names and
  badges, not values. `unknown-credential-key` and `invalid-channel` refusals are shown in the
  user's language. (#395)
- **End-to-end specs route the WebChat visitor's own contact and conversation.** The
  `conversation-routing` helper reads `contactId` and `conversationId` from the WebChat session
  response instead of creating a contact addressed by the session id, which Platform v2.28.0 no
  longer resolves. `conversation-refusals` and `monitor-takeover-and-contact-search` pass against
  Platform v2.28.0 again, and a new spec covers refused starts by code. (#395)
- **A plan above the parent's plan is refused as 409 and explained.** Partner customer create and
  Partner customer settings (until now 400) and host tenant settings (until now 200 without saving)
  answer 409 `plan-exceeds-parent`, as does host tenant create. The console shows a localized
  message naming the requested and the parent plan, keeps the form open with its input and shows no
  success message. (#396)
- **Rate-card currencies are ISO 4217 codes.** Both rate-card forms accept only an active ISO 4217
  currency or fund code — exactly the host's list, so `XAU` (gold), `XDR` (the SDR) and `CUC` are
  refused too — and send it trimmed and upper-cased (`usd` is sent as `USD`); `banana` or `XYZ` is
  refused on the field. The host's `currency-invalid` (rate-card writes and Partner invoice
  generation) and `currency-mismatch` (Partner invoice generation) refusals are shown in the user's
  language, naming the codes, and the rate-card sheet stays open on a refused save. (#396)
- **The tenant create sheet offers only parents the host accepts.** A new Partner can hang only from
  the Platform tenant; a new Customer from the Platform tenant or a Partner. Switching the type to
  Partner clears a Partner parent. (#396)
- **Dunning for a Partner's Customer is a note, not an error.** On the host's billing quotas page,
  the host's 409 `dunning-partner-customer` shows "dunning does not apply: the Partner bills this
  Customer" in place of the dunning banner, with no error toast. The Partner portal no longer
  offers dunning at all (see _Removed_). (#396)

### Removed

- **The dunning toggle on the Partner customer detail page.** Every viewer of that page is a
  Partner administrator, which the dunning routes refuse with 403, and the host never runs dunning
  on a Customer a Partner bills. The toggle, its pause dialog and both dunning requests are gone. (#396)

## [3.22.0-web] - 2026-10-10

**Requires Platform ≥ v2.27.0.** The licence page shows licensed-agent peaks, the per-tenant peak day,
a warning-only advisory over the band and the verifiable ledger export (`GET
/api/v1/management/licensing/agents` and `…/agents/export`, which Platform v2.27.0 adds); against an
older Platform those panels have no data. The WhatsApp channel form now saves the credential keys
Platform v2.27.0 reads, so a WhatsApp configuration saved with an older console must be re-entered.

### Added

- **Licensed agents on the licence page.** A month selector offers the current calendar month and
  the 14 before it; the selected month drives both the figures and the export. The card shows the
  month's peak of licensed agents (counted identities, never sessions or seconds), the peak day and
  the day zone, against the licence's advisory `maxAgents` band as a meter, or "not declared" with
  no meter when the band is empty. The current month carries a "month in progress" hint, and a
  month with no closed day yet shows an empty state instead of a figure. The peak day is broken
  down per tenant (tenant name and licensed agents, largest first) so a BPO can account for the
  number to its customers. No hash, per-day table or chain verification is shown. (#389)
- **Warning-only advisory over the band.** When Platform reports the peak above the band, an amber
  banner says nothing is blocked, the owner declares the band reached in the monthly
  self-declaration, and the licence is then reissued at the new band. The copy is the same for
  every tier. No control is disabled. (#389)
- **Ledger export.** The export button downloads the selected month's verifiable ledger as
  `licensed-agents-<from>-<to>.json`, byte for byte as Platform served it, so an offline verifier
  can recompute every row hash. (#389)
- **The billing quotas page's "Active agents" row explains itself:** it is a per-tenant operator
  quota, not the licence's licensed-agent band. (#389)

### Fixed

- **The licence Tier card shows the tier.** The licence page and the system page showed the
  licensee's name as the tier. Both now read the tier from the licence status, localized, with an
  unknown future tier shown as received and "Unlicensed" when no licence is loaded. The licensee
  is shown as the licensee. (#389)
- **The system page's licence card is translated.** Its "License ID", "Max Nodes", "Last
  Validated", "Perpetual" and "day/days" labels were hard-coded in English. (#389)
- **The WhatsApp channel form saves the keys Platform reads:** `AccessToken`, `PhoneNumberId`,
  `AppSecret` and `WebhookVerifyToken`. It used to save `ApiToken` and `PhoneNumber` and had no
  App Secret field, so a WhatsApp config saved from the console was never read. Each field now has
  a localized label and help text saying where to find the value in Meta's app dashboard; the
  setup wizard uses the same fields. Requires Platform v2.27.0 for WhatsApp to work. A WhatsApp
  config saved with an older console must be re-entered. (#393)

---

## [3.21.0-web] - 2026-10-09

**Requires Platform ≥ v2.25.0; Platform v2.26.1 recommended.** The console now reads what Platform
v2.25.0 and later actually send: refusals are shown by status and machine code in the user's language
(never Platform's English text), user edits are protected by `If-Match` against concurrent changes,
impersonation never borrows the operator's credentials, the recovery pages and single sign-on with MFA
work, and the supervisor monitor, contact search and inbox read Platform's ids. Against Platform v2.26.0
a WebChat visitor's second message fails on the server (fixed in v2.26.1). Measured end to end in the
lab against Platform v2.26.0 and v2.26.1 (verbara-lab #10, #11, #12). (#388)

**Operators:** the web image's access log no longer contains query strings, and API responses that go
through the web image are no longer compressed (the `ETag` must stay strong for `If-Match`); a proxy or
CDN in front of the console that compresses API responses weakens the `ETag` and leaves user edits
without concurrency protection.

### Added

- **A stale user edit is refused instead of overwriting another administrator's change.** The
  console sends back the user's version (`If-Match`, from the strong `ETag` Platform v2.25.0
  returns) and, when Platform answers 412, shows "Someone else changed this user" and reloads the
  user instead of reporting the edit as saved. A weak or absent `ETag` sends no precondition. (H14)
- **The user form warns before a role change that signs the user out:** lowering a role ends the
  user's sessions in Platform v2.25.0. (H15)

### Changed

- **The web image no longer compresses API responses it proxies.** Its nginx gzipped JSON from
  `/api/`, which turned Platform's strong `ETag` into a weak `W/"…"` one; Platform compares
  `If-Match` strongly, so every user save through the web image (the Kubernetes path) would have
  been refused with 412. `/api/` responses now pass through as Platform sends them, as they already
  did behind the compose gateway; the console's own files are still compressed. API JSON travels
  uncompressed between the browser and the web pod.
- **The web image's access log has a new format, without query strings.** Each line records the
  method, the path without its query, the status, the size, the Referer's scheme, host and path, and
  the user agent, the same fields as Platform's gateway (`verbara_noquery`). Point log parsers at the
  new format.

### Fixed

- **An impersonation never borrows the operator's own credentials or tenant.** No page of the
  console starts an impersonation yet, so these are defensive fixes to the request client and the
  session store, ready for when one does:
  - A token refresh during an impersonation no longer installs the operator's own token next to
    the impersonated tenant; the impersonation token is used until it expires.
  - A request Platform refuses with 401 during an impersonation is no longer re-sent with the
    operator's token. The impersonation ends in the browser, the operator is back in their own
    session, and a notice says the impersonation ended. The same happens when the impersonation
    reaches its expiry.
  - Ending an impersonation restores the operator's own token expiry too, so the next request
    refreshes first if that token expired meanwhile.
  - Every request of an impersonation names the impersonated tenant in `X-Tenant-Id` (Platform
    refuses any other), and requests after it name the operator's tenant again.
  - A reload during an impersonation restores the operator in their own tenant, not the
    impersonated one.
- **A refused conversation action says why, in the user's language (H20).** When Platform refused
  sending, accepting, rejecting, holding, resuming, transferring, closing, typifying, taking over,
  reassigning or starting a conversation, the console showed Platform's raw machine code
  (`not-owner`) or its English text ("Agent has no capacity.", "Cannot hold conversation", typify's
  per-field messages). It now shows a localized message chosen from Platform's code (not an agent,
  not your conversation, offered to another agent, the transfer target no longer exists) or, without
  one, from the status: conversation or contact not found, the conversation cannot change in its
  current state, or "check these fields" naming the refused fields by the wrap-up form's own labels.
  Anything else shows a generic failure. The message carries `data-error-code`. Requires Platform
  v2.25.0's conversation refusal codes.
- **The user form offers exactly Platform's roles** (Administrator, Supervisor, Agent, API), with
  labels in all three languages. It offered `readonly`, which Platform refuses with a 400, and a
  user whose role is `api` opened a form that could not be saved. The form now sends Platform's
  role names. (H1)
- **The user edit form shows the email read-only and no longer sends it.** Platform's update
  ignores the email, so a changed address was silently discarded. (H2)
- **The agent form's user picker offers only active users.** A suspended or deactivated user could
  be picked as a new agent with no indication; an agent's current user stays in its form, shown
  with its status. (H3)
- **The user form's titles, descriptions and save button are translated** in ES-419 and PT-BR;
  they were inline English. (H5)
- **The password-reset page explains a refused reset in your language.** It showed Platform's English
  text (for example "Invalid or expired reset token") in every locale. It now shows a translated
  message chosen from the answer: a password that breaks the tenant's policy, a link that is invalid,
  expired or already used, or a generic failure. Each message carries `data-error-code`
  (`reset-policy`, `reset-invalid`, `reset-failed`). (H4)
- **The login page's tenant field is translated.** Its label and placeholder rendered in English in
  ES-419 and PT-BR. (H5)
- **"Forgot password" sends a reset email on single-domain deployments.** The page sent only the
  email, so Platform guessed the tenant from the host, found no user and sent nothing while still
  confirming. The page now always shows a tenant field, prefilled with the tenant typed on the login
  page or else the console's default, and sends it with the request; it still shows one confirmation
  whether or not the email exists. The console no longer takes a tenant from an IP address (a console
  opened at `10.0.0.5` used to guess the tenant `10`); the login page opens its tenant field there
  instead. (H16)
- **Single sign-on with MFA enrolled opens the MFA step.** After the identity provider, Platform sends
  such users to the login page with an MFA challenge, which the console ignored: the user saw the
  sign-in form again with no message. The login page now opens the MFA verification step with that
  challenge and removes it from the address bar. (H22)
- **The session is renewed before the access token expires, in every browser.** Where the browser
  provides Web Locks (Chromium, Firefox, Safari), the console's scheduled renewal a minute before
  expiry found the token still valid and skipped the request, so live connections were renewed only
  when the server closed them at expiry. The scheduled renewal now reaches the server unless the
  token outlives that minute. (H6)
- **Leaving a page while the notification stream waits to reconnect no longer reopens it.** The
  stream's reconnect timer was not cancelled when its page unmounted, so the stream reopened after a
  client-side navigation, possibly with an outdated token. (H8)
- **The web image no longer writes credentials to its logs.** It logged the full request line and
  Referer, so password-reset tokens, SSE stream tokens and the hub's `access_token` landed in the
  container log, and its error log repeated the request line and upstream URL with their queries. The
  error log of the console's server is now discarded; a failed request still shows in the access log
  with its status.
- **The realtime hub connects when the console is served by the web image directly.** On Kubernetes
  the console's host reaches the web image, which had no route for `/hubs/`: SignalR's negotiate
  `POST` fell to the console's static files and was answered `405 Not Allowed`, so the console never
  connected to the hub. The image now proxies `/hubs/` to the realtime service, resolved when a
  request arrives, so the image still starts where none runs. The upstream defaults to
  `platform-realtime.<namespace>.svc.cluster.local:5030` on Kubernetes and `realtime:5030`
  elsewhere, and `VERBARA_REALTIME_UPSTREAM` (`host:port`) overrides it. Behind the compose gateway
  nothing changes: the gateway sends `/hubs/` to the realtime service itself.
- **The supervisor's digital monitor opens a conversation and takes it over.** Its cards read an
  `id` Platform does not send (Platform sends `conversationId`), so every card was the same
  "undefined" card and a takeover went to `/supervisor/conversations/undefined/takeover`, which
  Platform answered with 404. The console now converts Platform's conversation format when the list
  loads. Platform's list carries no contact name, queue name or last message, so the cards leave
  those blank. (N16)
- **Starting a conversation from the contact search works.** The search results read an `id`
  Platform does not send (Platform sends `contactId`), so the request carried no contact and
  Platform refused it with 400. The console now converts Platform's contact format, which also fixes
  the contact pickers on the cases and consent pages and the contact search panel. (N16)
- **The agent inbox shows a conversation as soon as it arrives.** A conversation assigned live
  updated the counter but not the list until the agent switched tabs; the list now updates
  immediately. The conversations the inbox loads from the API are now converted from Platform's
  format too, and a conversation without a usable time shows no time instead of crashing the
  inbox. (N17)

---

## [3.20.3-web] - 2026-10-04

**Hotfix, tagged on its own under the emergency-hotfix exception of
[ADR-0005](docs/decisions/0005-versioning-track-end-tags.md).** Against Platform v2.26.0, opening a
conversation with stored messages in the Agent Workspace crashed with "Invalid time value", in all
three languages. Platform v2.26.0 fixed the error that kept the console from loading a
conversation's message history, so the console received that history for the first time and could
not display it. **Compatible with Platform v2.24.0 and later; with Platform v2.26.0 the Agent
Workspace requires 3.20.3-web.**

### Fixed

- **A conversation with message history opens in the Agent Workspace.** Platform returns each stored
  message with its time in `createdAt` and its text in `content.blocks`, but the console read
  `timestamp` and `text`, which Platform does not send. With no valid time the message's timestamp
  could not be formatted and the whole workspace fell to its error screen. The console now converts
  Platform's message format when the history loads, so the thread shows each message's text
  and time. A message whose time is missing or unreadable now shows no time instead of
  crashing the workspace.
- **Opening a conversation with no messages no longer crashes the Agent Workspace** with React error
  #185 (a render loop: the thread built a new empty list on every render).
- **The supervisor's digital-conversation detail converts Platform's message format too.** It
  showed empty messages stamped with the current time. The monitor still cannot open that detail from
  its cards, which read an `id` Platform does not send; that is planned for 3.21.0-web.
- New regression tests load the history through the real API client from a mock that answers with
  Platform's message format, for the agent thread and the supervisor monitor in all three
  languages. The earlier tests had used the console's own format, so they did not catch this. (#376)

---

## [3.20.2-web] - 2026-10-04

**Hotfix, tagged on its own under the emergency-hotfix exception of
[ADR-0005](docs/decisions/0005-versioning-track-end-tags.md).** 3.20.1-web did not fully restore
password reset from the console: against Platform v2.25.0 a person following a reset link was sent
to the sign-in page before they could use the form, so the reset still failed. **Console password
reset with Platform v2.25.0 requires 3.20.2-web.**

### Fixed

- **The reset-password page works for someone who is not signed in.** The page loaded the tenant's
  password policy from `GET /api/v1/auth/password-policy`, which Platform v2.25.0 serves only to a
  signed-in user. Without a session that request was refused with 401, and the console's 401
  handling signs out and redirects to `/login`, so the page left before the form could be used.
  The page no longer requests the policy: it shows the generic password hint, and Platform still
  checks the new password against the tenant's policy and the page shows its error. Pages used
  while signed in handle a 401 exactly as before. A new regression test renders the app's real
  router with the real API client against Platform's anonymous answers, which the 3.20.1 tests did
  not cover. (#375)

---

## [3.20.1-web] - 2026-10-03

**Hotfix, tagged on its own under the emergency-hotfix exception of
[ADR-0005](docs/decisions/0005-versioning-track-end-tags.md).** Password reset from the console
did not work against any Platform version before this release. **Console password reset with
Platform v2.25.0 requires 3.20.1-web**, and this release also accepts the reset links that Platform
v2.24.x mailed.

### Fixed

- **The reset-password page sends the field Platform expects and shows Platform's error message
  (#373).** The page posted `resetToken`, but Platform's `ResetPasswordRequest` expects `token`
  (with `newPassword`), so every submission was rejected with 400 and the password could not be
  reset. The page now sends `{ token, newPassword }` and reads the failure message from the
  `ErrorResponse` `error` field, falling back to a ProblemDetails `detail`.
- **A reset link whose token contains `+` works, whether the token in the link is unencoded or
  percent-encoded (#374).** Platform v2.24.x put the Base64 reset token into the link without
  encoding it, and about half of those tokens contain `+`. Reading the query string turns an
  unencoded `+` into a space, so the API received a different token and rejected it. Base64 never
  contains a space, so the page now turns spaces in the token back into `+`. Links from Platform
  v2.25.0, which percent-encodes the token, are unaffected.

---

## [3.20.0-web] - 2026-10-03

**Requires Platform ≥ v2.24.0.** The console no longer restarts the realtime hub on token refresh; it
picks up the refreshed token when Platform closes the connection at the token's expiry, which
Platform does from v2.24.0. Against an older Platform a hub connection outlives its token until
sign-out or reload.

### Fixed

- **The realtime hub no longer drops on every other token refresh, keeps its state across a
  refresh, and is no longer restarted by a page after sign-out (#369; openspec
  `a-suspended-account-is-visible-and-enforced-in-the-console`).** The bootstrap hook was keyed on
  the access-token value, so every refresh ran an un-awaited stop followed by a start. The start
  met a connection that was still stopping and failed ("Cannot start a HubConnection that is not in
  the 'Disconnected' state."), which left the hub down until the next refresh, and every refresh's
  stop reset the realtime store, wiping agent presence, the observed-supervision banner and the
  last whisper.
  - `platform-hub.ts` runs start and stop on one serialized chain and reuses its one
    `HubConnection`. A start on a hub that is connected, connecting or reconnecting does nothing.
  - The hook restarts the hub only when the principal changes (sign-in, sign-out, another user or
    tenant, an impersonation starting or ending, the realtime feature turning off). A refresh for
    the same principal restarts nothing; it only revives a hub that is `disconnected`, `failed` or
    `ended`. Platform bounds each connection by its token and closes it at expiry with a reconnect
    allowed, and every (re)connect now presents the token the console holds at that moment,
    refreshing it first when it has expired (never during an impersonation, whose refresh cookie
    is the operator's).
  - Calling a hub method no longer starts the hub. On a hub that is not connected it rejects with
    `HubNotConnectedError`, so a presence page's unsubscribe cleanup can no longer reconnect the
    hub, with no bearer, right after sign-out. A failed supervisor action now always shows its
    translated message instead of the error's English text.
- **The SSE event stream no longer spends its retries on an expired token (#369; openspec
  `a-suspended-account-is-visible-and-enforced-in-the-console`).** Platform ends the stream at the
  token's expiry and refuses a stream opened past it, but EventSource cannot see that 401, so
  `use-sse.ts` retried with its jittered back-off and the expired token, up to ten times, until an
  API request happened to rotate the token or the retries ran out. When the stream errors while the held token has expired, the hook now
  refreshes first, schedules no retry and spends none: the new token reopens the stream, and a
  refused refresh opens nothing (the next API request's pre-flight signs the user out). During an
  impersonation it does not refresh, because the refresh cookie is the operator's: the stream
  reopens when the impersonation ends. An error with a valid token keeps the existing back-off.
- **A suspended or deactivated account is told that the account is not active, instead of
  "Invalid email or password", on the password, MFA and API-key sign-in paths, and a locked
  account is told that it is locked (#369; openspec
  `a-suspended-account-is-visible-and-enforced-in-the-console`).** The login page read a `detail`
  field that Platform's `ErrorResponse` never carries, so every refused sign-in fell through to
  "invalid credentials". The MFA step turned Platform v2.24.0's 403 into "Invalid code" and asked
  for another code against a challenge the server had already consumed, and the API-key form said
  "Invalid API key".
  - The sign-in surfaces choose the message from the HTTP status, never from the server's English
    text: 403 shows "This account is not active. Contact your administrator.", 423 shows the
    account-locked message, and 401 or any other failure keeps "invalid credentials" (or "Invalid
    API key" on the API-key form). The 403 wording also holds for Platform's other 403 on these
    endpoints, a suspended or pending-deletion tenant.
  - On a 403 the MFA step returns to the sign-in form with that message and drops the spent
    challenge. A wrong code, rate limiting and an expired challenge behave as before.
  - The error element carries `data-error-code` (`account-inactive`, `account-locked`,
    `invalid-credentials`, `invalid-key`, `sso-no-tenant`), and every message exists in EN-US,
    ES-419 and PT-BR. The SSO no-tenant message, until now an inline English default, is
    translated.
  - `/login?reason=session-ended`, where the console lands after Platform ends a revoked session,
    shows the session-ended notice (`data-notice-code="session-ended"`). Any other reason value
    shows nothing and is never rendered.
- **Administrators can suspend, deactivate and re-activate users from the console (#369; openspec
  `a-suspended-account-is-visible-and-enforced-in-the-console`).** The user form offered `active` /
  `inactive`, and `inactive` is not one of Platform's account statuses, so choosing it made the
  update fail with a 400. The form also opened on `active` whatever the user's real status, and
  the status badges printed the raw wire value in every locale.
  - The edit form offers exactly Platform's three statuses, Active, Suspended and Deactivated,
    labelled in EN-US, ES-419 and PT-BR, and opens on the user's current status. `inactive` is
    gone. Choosing Suspended or Deactivated shows a hint that saving signs the user out of every
    session and live connection.
  - The update sends `status` (as the enum name Platform takes) only when the administrator chose
    a different status. A name-only edit carries no `status` at all, and a status the console does
    not recognise no longer blocks the form.
  - The create form no longer shows a status field, which the create endpoint ignored: every new
    account starts Active, and the create request no longer carries a status.
  - The users list and the detail page show the status as a translated badge with a variant per
    status and a locale-independent `data-status` (`active`, `suspended`, `deactivated`, or
    `unknown` for a value the console does not recognise, which is shown as reported).

### Security

- **When Platform ends a live connection for an account that lost access, the console now signs
  the user out with a session-ended notice (#369; GHSA-757c-652x-p67g;
  `Verbara.Platform.Web/ADR-0012`, openspec
  `a-suspended-account-is-visible-and-enforced-in-the-console`). Supported pairing: Platform ≥
  v2.24.0.** Since v2.24.0 Platform aborts the realtime hub connections of an account
  that is suspended, deactivated or deleted with a bare `Close` frame (no error, no reconnect
  allowed), and refuses such an account at connect with a `Close` that carries an error. The
  console treated both like an ordinary drop: it reported `disconnected` and kept the session, so a
  suspended user's console looked signed in while nothing reached it, until the access token
  expired.
  - `platform-hub.ts` classifies a close it did not ask for by what the connection was doing, never
    by the close text: a close after the library's reconnect retries ran out stays `disconnected`
    (revived at the next token refresh); every other unrequested close, with or without an error,
    puts the hub in the new `ended` state (`data-realtime-state="ended"` on the app shell).
  - On `ended` the console asks the server whether the session still exists, with a forced
    `POST /api/v1/auth/refresh` that skips the "token not expired" short-circuit (`probeSession`).
    401 or 403: the agent-aware teardown runs (a routable agent is set offline first), the session
    is cleared and `/login?reason=session-ended` opens. 200: the hub reconnects once, and a second
    such close under the same token leaves it `ended` until the next refresh. No HTTP answer: the
    user stays signed in. During an impersonation the check never installs the operator's own
    token.
  - Against a Platform older than v2.24.0 nothing changes: those versions never send these frames.

### Changed — CI

- **A real token expiry is now provable in a browser (#371).** The opt-in Playwright spec
  `tests/e2e/tests/auth/session-expiry.spec.ts` (runs with `E2E_FULL_STACK=true
E2E_TOKEN_EXPIRY=true`) waits out a real 15-minute access token on the full lab stack and asserts
  that the server's expiry close is followed by a new hub socket and SSE stream carrying a fresh
  token, with the user still signed in. It passed first try against Platform v2.24.0.
- **The OpenSpec CLI is pinned to 1.13.1 (#339), and archived changes are gated on having no
  unticked tasks (#342).**
- **Agent instructions and internal process records stay local** (#355; verbara-meta/ADR-0024).

### Dependencies

- **npm pins swept forward — 55 Dependabot merges since `v3.19.0-web`, recorded here as one
  movement** (two of them the `npm-security` group, #327 and #368). Runtime highlights: `react` /
  `react-dom` 19.2.8 → 19.3.0, `@base-ui/react` 1.7.0 → 1.8.0, `react-router` 8.3.0 → 8.4.0,
  `@tanstack/react-query` 5.101.4 → 5.103.2, `zod` 4.4.3 → 4.6.5, `dompurify` 3.4.14 → 3.4.16,
  `i18next` 26.3.6 → 26.4.2; `github/codeql-action` bumped four times.

---

## [3.19.0-web] - 2026-08-26

### Security

- **The browser no longer persists bearer credentials (`#247`; `Verbara.Platform.Web/ADR-0011`,
  openspec `stop-persisting-auth-secrets`).** `auth-store` wrapped its whole state in Zustand's
  `persist` with no `partialize`, so every field reached `sessionStorage` under `verbara-auth` in
  the clear: the **access token**, its expiry, the pre-authentication **`mfaPending.mfaToken`**
  (a credential that bypasses the first factor), and, while impersonating, the operator's own
  **`impersonation.originalToken`** — strictly more valuable than the impersonated tenant's. Any
  script on the origin (an XSS, a compromised dependency, an extension with page access) could
  read them. The persisted slice is now exactly the non-secret session facts — `user`, `tenantId`,
  `permissions`, `features`, `rememberMe`, `sessionIdleTimeoutMinutes` — and the credential is
  **rehydrated instead of stored**, from the httpOnly refresh cookie that has existed since
  ADR-0009 W1 (**Platform ≥ 2.9.0**, so no new floor).
  - **`restoring` phase in `AuthGuard`.** On a reload the store rehydrates with a user but no
    token; rather than bouncing to `/login`, the guard re-mints an access token exactly once per
    page load, rendering `PageSkeleton` meanwhile (carrying a `data-*` attribute and **no text**,
    so no new i18n keys and the parity gate is untouched) and falling back to `/login` — with
    `state={{ from: location }}` preserved — only when the refresh genuinely fails.
  - **One in-flight refresh, shared.** The new `session-restore` module memoises a single promise
    per page load and delegates to the existing `refreshAccessToken`, so the per-tab dedupe and
    the cross-tab Web Locks serialisation keep applying; mounting several guards concurrently
    still issues one request. A `hasSession` selector is the single source of truth for "there is
    a session worth restoring", shared by the guard and `customFetch`'s pre-flight (widened to
    cover the rehydrated-but-tokenless case in **both** the main function and the metrics-aware
    variant), so the two cannot drift. A fresh browser issues no request at all.
  - **Secrets already on disk are erased.** The persist `version` moves to `1` with a `migrate`
    that strips the four fields from any v0 entry. The cleanup happens the first time a user loads
    the new build, **without dropping the session** (verified by hand against a v0 entry).
  - **Two behaviour changes, both deliberate.** Impersonation no longer survives a reload — the
    refresh cookie belongs to the original login, so a refresh already swapped the operator's
    token back in while the store still reported `impersonation.active`; it is now honest instead
    of inconsistent. Within a session `endImpersonation` is unaffected. A reload **mid-MFA
    challenge** now returns to the login step rather than a broken screen.
  - **Rollback impact.** Reverting to a build older than this one forces every open session to log
    in again: the old `AuthGuard` expects a token in storage, finds none, and redirects. No data
    loss, and rolling forward again is clean.
  - Fixes a latent defect the work surfaced: `refreshAccessToken` **keeps the current permission
    set when the server returns `[]`**. `/auth/refresh` serialises an unresolvable RBAC lookup as
    an empty array, indistinguishable from "genuinely none", and overwriting stripped the very set
    the route guards depend on.
  - **E2E fixture rebuilt around the cookie.** `createAuthenticatedPage` now logs in through the
    browser context so the httpOnly cookie lands there, seeding only the non-secret slice; the
    stale `asterisk-auth` key is gone from the ~9 specs that still wrote or read it. Three new
    specs fence the behaviour: a fixture-authenticated page renders a guarded route (so a silently
    unauthenticated fixture fails instead of passing), a reload restores the session, and
    **`sessionStorage` holds no token after login** — the regression fence for the whole change.

### Fixed

- **Audit and impersonation routes gate on the canonical permission keys (`#247`).** Both guards
  required the dot-notation strings seeded in R5.2 P0.9 (`audit.read`,
  `security.impersonation.manage`) rather than the `domain:resource:action` vocabulary the rest of
  the app speaks. The seeder grants both spellings to the same role template, so the guards move
  to `system:audit:view` and `platform:tenant:impersonate`, retiring the app's last two callers of
  the legacy aliases. The API still gates the matching endpoints on the aliases
  (`PlatformAdminRequirement` in Platform's `Program.cs`) — retiring them there is a Platform-side
  follow-up.
- **Every security-admin permission guard moves onto the canonical `domain:resource:action` id
  (`#275`; Platform/ADR-0037).** Five of the six guards below named the dot-notation ids introduced
  by R5.2 P0.9; the sixth named a canonical id, but the wrong one of the two Platform keeps for
  impersonation (see the `security/impersonation` bullet below). Those dot ids were granted by
  `RoleTemplateSeeder` but never catalogued by
  `PermissionSeeder`, and `role_template_permissions` carries a foreign key onto `permissions` —
  the first orphan grant raised `23503` and aborted the whole un-transacted seeding loop, so the
  ids never came to exist and **no principal could ever hold one**. A Web guard naming one had
  nothing to match: even the hardcoded `RoleDefaultPermissions.Admin` list the API serves when the
  RBAC resolver resolves nothing was canonical-only and never listed them either. Server-side those
  surfaces answered at all only through the `Admin`/`SystemAdmin` shortcut in
  `PlatformAdminAuthorizationHandler`, which skips the permission check entirely. Each guard now
  names the id its endpoint's `PlatformAdminRequirement` names, one-for-one:
  - **`src/admin/sidebar.tsx`** — the security-audit entry, `audit.read` → `system:audit:view`.
    `#247` had already moved the router guard for that same destination, so the sidebar entry and
    the route protecting it had been naming two different ids for one destination. The same
    nav-versus-route divergence survives on three destinations this change does not touch:
    `sidebar.tsx` gates `security-mfa` and `security-impersonation` on `system:auth:configure` and
    `retention` on `system:tenant:configure`, while those routes require `system:mfa:manage`,
    `system:impersonation:manage` and `system:retention:view` — all canonical ids, so nothing is
    unsatisfiable, but a user holding the route's permission and not the nav's still sees no entry
    for a page they can reach.
  - **`src/admin/security/audit/audit-viewer-page.tsx`** — the `canExport` check,
    `audit.export` → `system:audit:export`.
  - **`src/router.tsx`, `security/mfa`** — `security.mfa.admin` → `system:mfa:manage`.
  - **`src/router.tsx`, `retention`** — `retention.read` → `system:retention:view`; and the page's
    own write gate `canManage` in `src/admin/retention/retention-admin-page.tsx`,
    `retention.manage` → `system:retention:manage`.
  - **`src/router.tsx`, `security/impersonation`** — `platform:tenant:impersonate` →
    `system:impersonation:manage`. **A behavioural correction, not a rename.** Platform keeps the
    two ids distinct by design: `platform:tenant:impersonate` authorises _starting_ a session,
    `system:impersonation:manage` authorises _administering_ them — and `system_admin` is excluded
    from the former in `RoleTemplateSeeder` while retaining the latter. `ImpersonationAdminPage`
    has no start-impersonation surface; its only data import wraps the three session-admin
    endpoints (list active, revoke, read history), so gating it on the start id asked for a
    permission none of its own endpoints require.
  - **Coverage followed the guards.** `retention-admin-page.test.tsx` is new (7 tests) — the page
    had no test at all, so the `canManage` gate this change moves was entirely unverified; it now
    pins both sides of it plus the table, empty, error and run-now / confirm-before-purge paths,
    and was checked against a mutation (restoring the retired `retention.manage` fails three of
    them). `use-impersonation-sessions.test.tsx` is new (5 tests) — the page spec mocks that module
    wholesale, so neither query hook had ever executed; both now run directly, including that the
    date range is part of the query key and that a new range refetches instead of serving the
    previous window. The MFA, audit and impersonation page specs and the two
    `tests/e2e/tests/platform-admin/` specs (`audit-viewer-flow.spec.ts`,
    `impersonation-lifecycle.spec.ts`) move their gate assertions and skip reasons onto the same
    ids, so no retired spelling is used as a permission id anywhere in `src/` or the specs — the one
    remaining occurrence is an explanatory comment in `retention-admin-page.test.tsx` that names the
    retired `retention.manage` to document the move.
- **Muted text now meets WCAG AA, and icon-only rail controls have accessible names (`#247`).**
  The axe-core baseline had only ever scanned unauthenticated screens: its fixture seeded a token
  under a key the store stopped reading at the rebrand, so every page it asserted on as
  "authenticated" was really the login page. Repairing it pointed the scan at the real shell and
  surfaced a backlog of genuine violations — `text-slate-400` on white fails at 2.8:1 and moves to
  `text-slate-500` (4.6:1) across 36 surfaces; the two link-style buttons using `text-brand` (3.4:1)
  move to `text-brand-dark`; the rail's icon-only search trigger and nav links had no accessible
  name (a tooltip is not one) and now reuse their already-translated label, so the i18n parity gate
  is untouched. Dark-mode variants already passed and are unchanged.
- **The webchat embed page is emitted at the outDir root with prefixed asset URLs (`#247`).**
  `vite.webchat-embed.config.ts` set no `root`, so Rollup kept the entry's source path in the
  output and the page landed at `public/webchat/embed/src/webchat/embed/index.html` — while the
  widget's public contract and `nginx.conf`'s `try_files $uri /webchat/embed/index.html` both
  expect it at the root. Setting `root` alone then emitted assets as `/assets/…`, which 404 against
  the host app's own asset folder, so `base` is pinned to `/webchat/embed/`. The embed's loading
  shell also gained a testid marking the point where the React app has registered its `postMessage`
  listener — `#root` being attached does not imply that, and `postMessage` has no buffering, so a
  spec's config could be dropped silently.

### Changed — CI

- **The patch-coverage mis-wiring trip now arms from the lcov report, not from the line text**
  (verbatim replication of `Verbara.Sdk.Pro` PR #95; the script is byte-identical across the four
  repos that adopt verbara-meta/ADR-0013, and nothing enforces that identity).
  `check-patch-coverage.py`'s second liveness self-test asks _"diff-cover measured 0 lines — did this
  diff add something it was supposed to measure?"_ and answered from `_NON_EXECUTABLE_PREFIXES`, a
  prefix heuristic. It now asks the report: `report_instrumented_lines()` reads every
  `DA:<line>,<hits>` between `SF:` and `end_of_record`, and an added line arms the trip only when its
  **number** is in that file's instrumented set. The numbers line up because the report is built by
  that same job from HEAD and `@@ -a,b +c,d @@` seeds a HEAD-side counter that `+` lines advance and
  `-` lines do not. A file the report does **not** carry and that did not exist at the merge base
  keeps the text heuristic, so the path-normalization break this trip exists to catch — which puts
  _every_ file outside the report — still fires on the first added file. **This repo is where the
  rule is sharper rather than merely more correct**: istanbul emits `DA:` on `import` lines, which
  the heuristic waved through by name; the trip now notices them. That only changes a verdict when
  diff-cover measured 0 on a line the report says it instruments — i.e. when the report is genuinely
  mis-wired, which is the case the trip is for. The C# defect that prompted it (a `[LoggerMessage(…)]`
  attribute line read as executable, when no attribute is ever a sequence point) has no analogue
  here. Suite 7 → 10 cases (`python3 -m unittest discover scripts/tests`: 32 passed). No version
  bump, no image rebuild — CI machinery only. Rationale, alternatives and the rule as a spec: Pro
  `openspec/specs/patch-coverage-liveness/`. (#290)

- **`release.yml` now creates the GitHub Release object itself.** The workflow built and
  cosign-signed the multi-arch image on every `v*` tag but never created the Release, so each
  version reopened the gap — 22 Release objects over 52 tags as of 2026-07-28, with
  `v3.14.0-web` / `v3.15.0-web` / `v3.16.0-web` backfilled by hand. The new final step runs
  **after** `cosign sign` + `cosign verify`, so a Release object can never exist for an image
  whose signature did not verify; it is **idempotent** (an existing themed Release created by
  `/xr:release` §H is left untouched); its body is this repo's own `CHANGELOG.md` section for the
  version, plus the signed digest and the customer verify command; and it claims the `Latest`
  badge **only when the tag is the highest version**, so a hotfix cut on an older line (as
  `v3.13.1-web` was) cannot steal it from a newer minor. Workflow `permissions` widened
  `contents: read` → `write` for this. **Superseded note:** at the time this shipped, Platform's
  `release.yml` and Sdk's `publish.yml` still created no Release. Both closed the gap the same day
  — Platform #207/#208 and Sdk #138 — so all four repos now create the Release object in-workflow
  and `/xr:release` §H verifies rather than creates. (#246)
- **Line-coverage floor ratcheted `38` → `41` after the tests above (`#247`).** The band is
  two-sided on purpose: adding tests without raising the floor leaves a stale number that would let
  a later regression slip back under it unnoticed, so the gate fails on the ceiling too and prints
  the remedy. Measured 41.07% in CI (41.05% locally), so `floor(measured)` = 41. `branch` is a
  one-sided lower bound and stays at `28`.

### Dependencies

- **npm pins swept forward — 45 Dependabot merges across the cycle, recorded here as one movement
  because one tag is how they ship.** Six of them are the `npm-security` group and carry the reason
  this entry is not just housekeeping: **`dompurify` `3.4.12` → `3.4.14`** (the sanitizer standing
  between rendered channel content and the DOM), `undici`, `postcss`, `fast-uri`, `hono` and
  `js-yaml` (#260, #262, #299). The rest of the runtime surface: `@microsoft/signalr` `10.0.0` →
  `10.0.11` (the realtime transport), `@base-ui/react`, `zustand` `5.0.14` → `5.0.15`,
  `react-hook-form` + `@hookform/resolvers`, `react-i18next` + `i18next-http-backend`, `recharts`
  `3.9.2` → `3.10.1`, `@xyflow/react`, `@tanstack/react-virtual`, `libphonenumber-js`,
  `lucide-react` `1.25.0` → `1.31.0` and `sonner`. Dev/toolchain only, never in the bundle: `vite`,
  `typescript-eslint`, the `eslint-toolchain` and `playwright` groups, `@sentry/react`, `tsx`,
  `shadcn`, `globals` and the GitHub Actions pins. **No source change accompanies any of them.**
  Tooling moved alongside: the OpenSpec Validate pin advanced to `@fission-ai/openspec@1.8.0`
  (#277), which brings the archive-blocking validation forward to PR time instead of leaving it to
  discover a bad change at archive.

- **`@base-ui/react` stays the primitive layer.** Recorded because the group Dependabot files these
  under is still named `base-ui-radix`: the migration off Radix is done, the group name is
  historical, and the `render`-prop API (never `asChild`) is unchanged by this sweep.

## [3.18.0-web] - 2026-07-27

**Platform floor: ≥ 2.22.0.** This release's `pendingPauseTimeoutMinutes` editor reads and writes a
field that Platform first exposes in `v2.22.0` (cut in the same release train). Against an older
Platform the `GET` omits the field, so the control falls back to its hard-coded `30`
(`value={form.pendingPauseTimeoutMinutes ?? 30}` in `auth-config-page.tsx`) — it displays a
plausible number that is **not** the tenant's configured value — and a `PUT` carrying the field is
silently ignored by the older server. Degraded and misleading, not fatal. The other new surface,
force-offline, has been live since Platform **2.9.0**.

### Added

- **Agent-presence admin surfaces — ADR-0009 Grupo A W3/W4 UI (`#229`; `Verbara.Platform.Web/ADR-0009`).**
  Closes the two admin-facing affordances deferred when ADR-0009's backend shipped. **The two carry
  different Platform floors** — force-offline consumes an endpoint live since
  **Platform 2.9.0**, while the `pendingPauseTimeoutMinutes` editor requires
  **Platform ≥ 2.22.0**: `TenantAuthConfigResponse` did not carry that field at `v2.21.2`; Platform
  `#198` adds it, and it ships in the same train as this version.
  - **Force-offline button** on the admin agent-detail view (`src/admin/agents/agent-detail.tsx`).
    A destructive, `users:user:edit`-gated action reusing `confirm-delete-dialog.tsx` with
    `confirmationWord="FORCE"` plus a `revokeSessions` toggle (default off). Backed by a net-new
    `useForceOffline` mutation hook (`POST /api/v1/admin/agents/{id}/force-offline`, body
    `{ revokeSessions }`) that invalidates `['agents']` + `['agents', id]` and toasts. The
    operations agent-states stub stays a stub — this is the real admin surface.
  - **`pendingPauseTimeoutMinutes` editor** on the system auth-config page
    (`src/admin/system/auth-config-page.tsx`), mirroring the `sessionIdleTimeoutMinutes` control
    (`min={0}`, where `0` disables the deferred-pause force-apply per tenant). Backed by extending
    the hand-written `AuthConfig` type + `useAuthConfig`/`useUpdateAuthConfig`
    (`GET`/`PUT /api/v1/admin/auth/config`, partial PUT).
  - New i18n keys added across all three locales (`en-US`, `es-419`, `pt-BR`) so
    `scripts/i18n-parity-check.mjs` stays green. Unit tests for both hooks and a `data-testid`-only
    Playwright E2E cover both surfaces. All three consumed wire shapes are pinned to committed
    golden fixtures.

### Changed

- **ci: docs/data-only CI fast-path (gate job, ADR-0016) (`#231`).** `ci.yml` gains a lightweight
  `gate` job that classifies the PR/`merge_group` diff against the event-specific base
  (`scripts/ci/classify-docs-only.sh`, fail-closed strict allowlist: `docs/**`, `openspec/**`,
  `CHANGELOG.md`, top-level `*.md`, `**/README.md`). The six heavy required jobs (`build`, `test`,
  `coverage`, `i18n`, `lint`, `audit`) take `needs: gate` + a fail-closed `if:` guard and report
  `skipped` (which satisfies the required check) on a docs-only diff; `openspec` stays always-run
  with no gate edge. Additive §2 optimization: `codeql.yml` gains a `paths-ignore` (non-required,
  no `merge_group`) and the non-blocking Lighthouse workflow drops its `synchronize` trigger. The
  classifier ships with bash unit tests in the `Coverage Script Tests` job. No ruleset change. The
  **ADR-0016 §6 canary passed on 2026-07-27 in both phases**: `#242` (a throwaway docs-only PR,
  closed unmerged) exercised `pull_request` and `#243` exercised `merge_group`, each with `gate`
  green and `build`/`test`/`coverage`/`i18n`/`lint`/`audit` reporting `skipped` while still
  satisfying their required contexts. The fast path is validated and in effect
  (verbara-meta/ADR-0016).

### Security

- **`@hono/node-server` forced to the patched 2.x via `overrides` — GHSA-frvp-7c67-39w9 (`#244`).**
  Path traversal in `serve-static` through an encoded backslash (`%5C`). **MEDIUM, CVSS 5.9, and
  development-scope only** — the package is reachable exclusively through the `shadcn` CLI
  (a `devDependencies` entry since v3.17.0-web) → `@modelcontextprotocol/sdk` →
  `@hono/node-server`, so `npm ls --omit=dev @hono/node-server` is empty and it **never reaches the
  shipped bundle**; the exploit is additionally Windows-only and the hono server is never run in
  this repo. The installed `@modelcontextprotocol/sdk@1.29.0` declares `@hono/node-server: ^1.19.9`,
  which cannot reach the patched 2.x, so an `overrides` entry (`"@hono/node-server": "^2.0.5"`)
  forces it — resolving 1.19.14 → 2.0.12. Upstream has since caught up:
  `@modelcontextprotocol/sdk@1.30.0` (published 2026-07-27) widens the range to
  `^1.19.9 || ^2.0.5`, so the override becomes redundant once the lockfile picks that up and can be
  dropped then. Dependabot alert `#11` was already in state `fixed` before
  this release was cut, and the repo carries **zero open Dependabot alerts**. Recorded for
  completeness; **this is not an emergency and did not expedite the release.**

### Housekeeping

- **Routine dependency bumps (`#232`–`#240`)** — runtime: `react` + `react-dom` 19.2.8,
  `@tanstack/react-query` 5.101.4 + `@tanstack/react-virtual` 3.14.8, `react-i18next` 17.0.11,
  `react-is` 19.2.8, `@fontsource-variable/geist` 5.3.0; dev/tooling: `@vitejs/plugin-react` 6.0.4,
  `prettier` 3.9.6, `shadcn` 4.14.1; CI actions: `docker/login-action` 4 → 4.4.0 (`#238`) — note
  this one lives in `release.yml`, so this release is its first real execution. All are patch/minor,
  no behavior change.
- **OpenSpec housekeeping** — archived `surface-agent-presence-admin-controls` (`#230`). Grupo B
  (offline deferred sign-off + a dedicated `agent.pending_state_changed` push) stays deferred per
  ADR-0009 — no new open change.
- **Fast-path operator doc (`#243`)** — `docs/ci-docs-fast-path.md` records the ADR-0016 classifier
  allowlist and what a docs-only PR looks like in CI. This PR doubled as the §6 `merge_group` canary
  noted above.
- **ADR-0009 status markers refreshed** — the two W3.x/W4.x entries that `#229` actually built
  (admin force-offline UI, `PendingPauseTimeoutMinutes` editor) no longer read "deferred", so the
  `decision_ref` in these notes resolves to a document that agrees with them.

## [3.17.0-web] - 2026-07-25

### Security

- **`react-router-dom@7` → `react-router@8.3.0` — remediate the RSC-mode CSRF advisory
  GHSA-qwww-vcr4-c8h2 (`#223`; Platform/ADR-0010).** v8 consolidates the packages (every symbol
  imports from `react-router`, only `RouterProvider` from `react-router/dom`): 82 import rewrites + 7
  `vi.mock` specifier updates. This SPA is data-mode with zero route actions/loaders, so the advisory
  was not exploitable here, but `react-router` is a production dependency, so it gets a real version
  fix, not an allowlist. `shadcn` (a CLI scaffolding tool, zero `src/` imports) moved from
  `dependencies` → `devDependencies` where it belongs. The required `audit` merge-queue gate is scoped
  to production dependencies — clearing the **7 HIGH** advisories (2 production, remediated on merits;
  5 build/dev-only — `brace-expansion`/`minimatch` ReDoS et al., never shipped) that had frozen the
  queue for all Web PRs. **Compile-time only for the app — no runtime behavior change** beyond the
  react-router import surface.

### Changed

- **OpenAPI numeric wire-union extinct at the source — Analytics migration completed + coercion
  class retired (`openapi-numeric-schema-truth` #222; Platform/ADR-0036).** Regenerated
  `src/core/api/generated/openapi.d.ts` from Platform's corrected OpenAPI document: the spurious
  .NET 10 `number | string` AOT wire-union (543 occurrences, root cause dotnet/aspnetcore #64145) is
  now stripped upstream by an `IOpenApiSchemaTransformer`, so every numeric body/response field
  collapses to single-typed `number` / `number | null`. This unblocks and **completes the held
  Analytics typed-client migration** (`openapi-typed-client-analytics`): the now-cleanly-matching
  shapes in `use-analytics.ts`, `use-surveys.ts`, `use-recording.ts`, and `use-csat.ts` adopt
  `components['schemas'][...]` behind `client.ts`'s generic `<T>`, and **retires the whole `Number()`
  coercion class** (~30 wire-boundary sites across `use-billing.ts`, `use-partner.ts`,
  `use-queue-metrics.ts`, `use-analytics.ts`, `use-teams.ts`, `use-notifications.ts`,
  `use-supervisor.ts`, `use-typification-llm.ts`) that only existed to strip the never-arriving
  `string` arm. Structural-divergence shapes stay hand-written and are logged as separate Platform
  contract bugs (`TopicTrendsResponse` `topics`→`trends` rename, `ComplianceRuleSummaryDto.severity`
  literal-union widening, the `PagedResult` envelope). Adoption ratchet floor 39 → 37
  (`use-recording` + `use-surveys` adopted). **Compile-time only — no runtime behavior change**
  (Platform's transformer is document-only; the serializer stays lenient).
- **Residual contract-shape shadows retired — TopicTrends + compliance severity adopt the generated
  types (`openapi-residual-contract-shapes` #226; Platform/ADR-0036).** Consumer-side follow-up to the
  migration above: Platform's host change corrects two of the three logged structural divergences at
  the source, so the stale hand-written shadows in `use-analytics.ts` are dropped and repointed to
  `components['schemas'][...]` behind `client.ts`'s generic `<T>`. **`TopicTrendsResponse`** adopts
  the generated `{ trends, totalAnalyzed }` (the `topics`→`trends` rename; `from`/`to` gone) and the
  consumer `speech-analytics-page.tsx` reads `data?.trends` instead of `data?.topics`.
  **`ComplianceRuleSummaryDto` / `ComplianceSummaryResponse`** adopt the generated types now that
  Platform narrows `severity` back from bare `string` to the `Info | Warning | Critical` literal
  union, so the severity display/filter/sort drives off the generated union. The `PagedResult`
  envelope stays hand-written by design (its `PagedResultOf<T>` monomorphization already matches; the
  `AuditEventsPagedResult` retirement is a separate future migration). Adoption ratchet floor
  **unchanged at 37** (`use-analytics.ts` already adopts `components`). **Compile-time only — no
  runtime behavior change** (same resolved field values under generated type names).

## [3.16.0-web] - 2026-07-24

Maintenance + internal-quality release — **no user-facing feature or behavior changes.**
Advances the OpenAPI typed-client migration (Operations + Agent modules), clears the npm
audit gate (one HIGH), and stands up the ADR-0012 Ola-2 / ADR-0013 CI invariant-gate suite.

### Changed

- **OpenAPI typed-client migration — Operations + Agent modules (`openapi-typed-client-operations`
  #215, `openapi-typed-client-agent` #219; Platform/ADR-0035).** Two more per-module children of the
  swap-the-T trilogy land on the generated `src/core/api/generated/openapi.d.ts`: the 3 Operations
  REST hooks (`use-cluster.ts`, `use-queue-metrics.ts`, `use-supervisor.ts` — 14 hand-written
  declarations) and the 8 Agent-module hook files (22 declarations) now consume
  `components['schemas'][...]` behind `client.ts`'s generic `<T>`, so contract drift against Platform
  is caught at `tsc -b` instead of at runtime (the csat-runner / v3.13.1-web failure class).
  Compile-time only — no runtime behavior change; `number | string` AOT wire-unions normalized at the
  hook boundary. The 3 Operations `*-state-stream.ts` hub-event hooks stay hand-written (SignalR
  payloads have no REST path — ADR-0020 deferred follow-up, owner Pro). The **Analytics** child
  (`openapi-typed-client-analytics`) remains open and ships in a later release.
- **Domain isolation + component-size caps (ADR-0012 Ola 2, #210).** Removes 14 cross-domain imports
  that had let the admin / agent / analytics / operations modules reach into each other: 4 shared UI
  primitives relocated to their true home `@/core/ui` and `agent-ai-store` to `@/core/stores` (~90
  importers rewritten — relocation, not an eslint-disable allowlist). Compile-time refactor; no
  runtime behavior change.

### Security

- **`fast-uri` HIGH advisory remediated (#216).** `npm audit fix` bumps transitive `fast-uri`
  3.1.3 → 3.1.4 (lockfile-only, non-breaking), clearing the host-confusion HIGH
  (GHSA-v2hh-gcrm-f6hx / GHSA-4c8g-83qw-93j6) that had turned the blocking
  `npm audit --audit-level=high` CI gate red repo-wide.
- **Four npm audit advisories cleared (#212).** `js-yaml` HIGH (GHSA-52cp-r559-cp3m, YAML merge-key
  quadratic CPU — forced to patched 4.x via an `overrides` past redocly's exact pin),
  `brace-expansion` HIGH (GHSA-3jxr-9vmj-r5cp, DoS), and `body-parser` LOW, all in dev/tooling-
  transitive deps. `npm audit` now reports 0 vulnerabilities; no runtime dependency touched.

### Added

- **CI invariant-gate suite — ADR-0012 Ola 2 + ADR-0013 (#199, #209, #210).** New PR-blocking gates,
  all wired into existing required jobs (no ruleset change): **coverage gate v2** (patch-coverage +
  two-sided band + exclusion baseline, byte-identical to the Sdk reference; verbara-meta/ADR-0013),
  **bundle-size budget** (`size-limit`, brotli app-JS frozen at 1.45 MB, ratchet-down; Gate #10),
  **generated-types adoption ratchet** (every `src/core/api/hooks` file must import the generated
  module; 45-hook frozen shrinking baseline; Gate #5), **domain-isolation** `no-restricted-imports`
  (Gate #4) and a **`max-lines: 1250`** component cap (Gate #9b).

### Fixed

- **Patch-coverage liveness self-test over-fired on non-executable diffs (#213, ADR-0013).** The
  liveness guard now trips only when a diff adds a plausibly-executable line in a non-test file under
  a coverage-instrumented root — so import-path refactors, pure renames, comment/type-only edits, and
  config-only changes correctly measure 0 and pass as n/a, while a genuinely mis-wired report still
  fails loud. Byte-identical to the Sdk/Pro/Platform coverage-gate-v2 parity roll.

### Housekeeping

- **Architecture charter docs (#214)** — `architecture.md` + `gates.yaml` (ADR-0014 §1 charter + §2
  gate manifest).
- **Dependabot CI-load reduction (#200)** (R-010) and routine dependency bumps — runtime:
  `wavesurfer.js` 7.12.11, `libphonenumber-js` 1.13.9; dev/tooling: `prettier` 3.9.5, `@types/node`,
  `@sentry/vite-plugin`, `allure-playwright`, `@axe-core/playwright`, `actions/setup-python`.
- **OpenSpec housekeeping** — archived `openapi-typed-client-operations` (#218) and
  `openapi-typed-client-agent` (#220).

## [3.15.0-web] - 2026-07-20

### Changed

- **Admin-remainder API hooks bind to Platform's named response schemas (`openapi-response-adoption`,
  Platform/ADR-0035).** Regenerates `src/core/api/generated/openapi.d.ts` from the Platform
  `openapi-response-schemas` document (183 → 391 named schemas) and migrates the admin-remainder
  hooks — `use-users`, `use-queues`, `use-teams`, `use-agents` (+ `use-agent-memberships`),
  `use-api-keys`, `use-tenants`, `use-system`, `use-billing`, `use-partner`, `use-webhooks`,
  `use-impersonation`, `use-typification-llm` — from hand-written response interfaces to the
  generated `components['schemas'][...]` types via swap-the-T, so contract drift against Platform is
  now caught at `tsc -b`. Client-only display fields the DTOs don't emit are preserved via
  intersections; `EntityId` (`unknown`) and AOT `number | string` wire-unions are normalized at the
  hook/render boundary. Compile-time only — no user-facing behavior change (1456 unit tests green).
  The three HELD trilogy children (`openapi-typed-client-agent`/`-analytics`/`-operations`) un-gate
  on this thread but run as their own backlog items. (#183)
- **Admin-module hooks migrated to generated OpenAPI request/value types (`openapi-typed-client-admin`, Platform/ADR-0035).** Migrates the Admin-module API hooks onto `src/core/api/generated/openapi.d.ts` via swap-the-T. Honest outcome: of 44 Admin files / 199 hand-written declarations reviewed, **6 were genuine non-breaking migrations** and 38 were audited and kept hand-written (annotated) — the generated document is overwhelmingly request-body schemas (134 `*Request`/`*Body`) plus a few nested `*Dto` value objects, with almost no top-level response DTOs. Compile-time only. (#181)

## [3.14.0-web] - 2026-07-14

### Added

- **Scope-wide CSAT KPI card + realtime refresh (`csat-completion`, Platform/ADR-0020)** — the
  supervisor wallboard CSAT card now reads the NEW scope-wide aggregate endpoint
  `GET /api/v1/analytics/csat` (envelope roll-up: `totalResponses` / `averageRating` /
  `rangeStart` / `rangeEnd`, with `queues[]` rows) instead of the first sorted queue's per-queue
  read — fulfilling the `csat-operator-views` promise ("the queues in the supervisor's scope") and
  resolving ADR-0020's wallboard-card scope question in favor of aggregation. New
  `useCsatAggregateAnalytics` hook in `use-analytics.ts` (keyed `['analytics','csat','aggregate']`)
  mirrors `useCsatQueueAnalytics`' `number | string` AOT-union `select` normalization — the second
  concrete call site of the pattern `openapi-typed-client-phase2` tracks (interim wire type declared
  1:1 to the golden fixture until Platform ships the endpoint and `openapi.d.ts` is regenerated,
  API-first). Realtime: the typed `OnCsatResponseRecorded` SignalR push (payload `tenantId`,
  `responseId`, `surveyId`, `conversationId`, `channel`, `queueName`, `rating`, `comment` nullable,
  `capturedAt`) now invalidates the aggregate query so the score refreshes on push, not only on the
  poll — pure enrichment (poll stays authoritative if realtime is down); a `null` `comment` (voice
  DTMF) does not suppress the refresh. `CsatKpiCard` drops its `queueId` prop; new `csat.scope` i18n
  key added across EN-US / ES-419 / PT-BR. The shared TanStack `queryClient` singleton moved to
  `src/core/api/query-client.ts` so the realtime hub can invalidate it from outside React.
- **Generated Platform API types (`openapi-typed-client`, Platform/ADR-0035)** (#161).
  `openapi-typescript` codegen (`npm run generate:api-types`) produces the committed
  `src/core/api/generated/openapi.d.ts` (324 paths, 182 schemas) from Platform's CI-exported
  OpenAPI document (`openapi-document-<sha>` artifact). First migrated slice: the CSAT analytics
  hook (`use-analytics.ts`) — its response types now come from the generated file instead of
  hand-written interfaces, eliminating at the source the drift class that caused v3.13.1-web
  (AOT numeric `number | string` unions normalized once at the hook boundary via `select`).
  Realtime SignalR payloads (`src/core/realtime/`) stay hand-written — out of scope per
  ADR-0020's deferred typed-hub follow-up (owner: Pro).

---

## [3.13.1-web] - 2026-07-12

Star item: **fix the supervisor CSAT KPI card's analytics contract** (csat-runner follow-up).

### Fixed

- **Supervisor CSAT KPI card read the wrong analytics fields** — `CsatQueueSummary`
  (consumer of `GET /api/v1/analytics/csat/queues/{queueId}`) declared
  `queueId` / `avgScore` / `responseCount`, none of which the Platform
  `CsatResponseDto` actually returns. The card deserialized `undefined` for both
  the score and the count and silently fell through to its empty state even when
  responses existed. The interface now mirrors the server DTO camelCased over the
  wire (`queueName` / `channel` / `totalResponses` / `averageRating` /
  `rangeStart` / `rangeEnd`).
- **Empty-state gate keyed off a never-null score** — Platform returns
  `averageRating: 0` (not `null`) for a period with zero responses, so the old
  `avgScore !== null` check never triggered the placeholder. Emptiness is now
  derived from `totalResponses === 0`, so an empty queue shows the placeholder
  instead of a misleading "0".

### Tested

- Added `csat-kpi-card.test.tsx` locking the analytics contract: score +
  response count render on real data, and the empty state shows when
  `totalResponses` is 0 despite `averageRating` being `0`.

---

## [3.13.0-web] - 2026-07-11

Star item: **CSAT UI — csat-runner consumer** (Platform/ADR-0020; coordinated CSAT
train with Pro `2.9.0-pro` + Platform `2.18.0`).

### Added

- **Webchat embed rating panel** — posts to `POST /api/v1/csat/responses/webchat`
  (all 9 wire fields verbatim) from the embed transport, independent of the
  auth-gated app shell.
- **Supervisor CSAT KPI card** — aggregated per-queue CSAT score + response count
  on the Operations wallboard, reading `GET /api/v1/analytics/csat/queues/{id}`.
- **Admin CSAT template tab** — per-tenant CSAT template management surface.
- i18n keys added across EN-US / ES-419 / PT-BR (3-locale parity gate); contract
  test + vitest units + Playwright E2E for the rating panel.

---

## [3.12.0-web] - 2026-07-05

Star item: **AI credit exhaustion action + near-exhaustion warning** (#136).

### Added

- **AI credit exhaustion action + near-exhaustion warning** (#136) — the AI credits readout now surfaces the server-reported `actionOnExhaustion` policy (`Warn` / `SoftBlock` / `HardBlock`) as a badge, plus a near-exhaustion warning band shown once usage reaches 80% (hidden for unlimited plans). i18n parity maintained across EN-US / ES-419 / PT-BR.

### Changed

- Dependency maintenance — Dependabot bumps since `v3.11.0-web`: `@sentry/react`, `libphonenumber-js`, `react-router-dom`, `@base-ui/react`, `react-hook-form`, `@types/node`, `lucide-react`, `prettier`, the TanStack group, the eslint-toolchain group, and `actions/checkout` (#118–#137).
- Docs/CI housekeeping (#138–#144) — adopted the `decision_ref` + H2 architectural-risk OpenSpec rules, documented the Web/Platform OpenSpec hub split and the E2E/Playwright anti-flake rule, added an OpenSpec-validate CI job (made required), and fixed docs-drift audit findings (stale version/links/claims, changelog, misfiled plan).

---

## [3.11.0-web] — 2026-06-24 — Typification P2c.2 (platform-managed AI / AI Credits)

The UI for **P2c.2** (pairs with **Platform v2.15.0**): a tenant can switch its Typification AI provider between **BYO** and **Verbara-managed** (metered in AI Credits), gated by the `PlatformLlm` plan entitlement.

### Added

- **"Use Verbara-managed AI (credits)" toggle** on the LLM-config admin page — when on, the BYO provider/key/test fields are hidden and a **credit-usage readout** (allowance / consumed / remaining / usage %) is shown. Disabled (with an upgrade hint) when the tenant's plan lacks the entitlement — but never blocks switching **back** to BYO if entitlement was lost.
- `useAiCredits()` hook (`GET /admin/ai/credits`); `aiSource` + `platformLlmAvailable` on the LLM-config types.
- i18n for the new strings in **EN-US / ES-419 / PT-BR**.

---

## [3.10.0-web] — 2026-06-21 — Typification P2c.1 (per-tenant BYO LLM config UI)

Client half of Typification **P2c.1** ([ADR-0029](https://github.com/verbara/verbara-platform/blob/main/docs/decisions/0029-typification-cascading-conditional-ai-module.md)) — an admin page to configure a per-tenant **BYO** LLM provider. Pairs with **Platform v2.14.0**. PR #117. i18n parity EN-US / ES-419 / PT-BR maintained.

### Added

- **Per-tenant LLM provider config** (`/admin/typification/llm`) — provider-type selector (OpenAI-compatible / Azure OpenAI / Anthropic) with **conditional fields by type**, a **write-only masked API key** (shown as `••••last4`, only sent when changed), an `enabled` toggle, and a **"Test connection"** probe. "No provider configured" is surfaced as a **valid manual mode** (AI stays strictly opt-in). Gated on `typification:ai:configure`. New `use-typification-llm` hooks (`['typification','llm']`).

---

## [3.9.0-web] — 2026-06-21 — Typification AI AutoFill (safe) + entity prefill (P2b)

Client half of Typification **P2b** ([ADR-0029](https://github.com/verbara/verbara-platform/blob/main/docs/decisions/0029-typification-cascading-conditional-ai-module.md)) — human-in-the-loop AI **AutoFill** of the agent wrap-up form, gated by measured calibration. Pairs with **Platform v2.13.0** + **Pro v2.8.0-pro**. PRs #112 (frontend) + #113 (npm audit fix). i18n parity EN-US/ES-419/PT-BR maintained.

### Added

- **Calibration-gated AI mode selector + bands + status panel** (`src/admin/typification/*`) — admin sets the AutoFill band (Off / Shadow / SuggestOnly / AutoFill); the selector is gated by the server's calibration status, with a muted note when AI is enabled on a brand-new schema (the calibration panel is existing-schema only).
- **Anti-clobber AutoFill UX** in the agent wrap-up (`<DynamicTypificationForm>`) — when the band is `AutoFill`, the form prefills with an **Undo** affordance + a confidence badge; Undo restores any prior P1 prefill (the snapshot path is copied so it can never alias a later-mutated array).
- **Entity-field-map + PII allow-list editor** in the schema designer — configure entity extraction → field bindings under an explicit PII allow-list.

### Fixed

- **Cross-conversation AI-suggestion leak** — the wrap-up reused a single `<DynamicTypificationForm>` instance across conversation switches, so a band=`AutoFill` suggestion from conversation A could auto-fill (and tag AI-accepted) conversation B's freshly-loaded form. The form is now keyed `key={conversationId}` so it remounts per conversation (fresh suggestion mutation + clean state) while preserving in-progress state on reopen; internal cross-conversation scrubbing kept as defense-in-depth.
- **Autonomous + token-budget config wiped on designer save** — the schema PUT is a full replace and the designer hard-coded `autonomous:false` / omitted `dailyTokenBudget`, so any save (even a rename) silently reset a persisted `autonomous:true` and wiped a configured `dailyTokenBudget`. Both fields now round-trip (passthrough in `aiConfigSchema` + the schema mappers).

### Security

- **npm audit fix** (#113) — patched the 4 transitive advisories (2 HIGH) the CI `audit` gate flagged on every PR and on `main`: `ws` GHSA-96hv-2xvq-fx4p (HIGH, via `@microsoft/signalr`) 7.5.10→7.5.11, `hono` GHSA-wwfh-h76j-fc44 (HIGH, via shadcn→MCP SDK) 4.12.23→4.12.26, `js-yaml` GHSA-h67p-54hq-rp68 (moderate) 4.1.1→4.2.0, plus `@babel`.

### Changed

- Dependency maintenance — ~26 Dependabot bumps since `v3.8.0-web` (dompurify, wavesurfer.js, lucide-react, shadcn, react-hook-form, undici, the tailwind / eslint / vite / playwright toolchain groups, `github/codeql-action`, etc.). Build + lint + i18n parity + 1396 unit tests green.

---

## [3.8.0-web] — 2026-06-10 — Typification AI auto-disposition (P2a)

Client half of Typification **P2a** ([ADR-0029](https://github.com/verbara/verbara-platform/blob/main/docs/decisions/0029-typification-cascading-conditional-ai-module.md)) — the agent wrap-up gains an AI suggestion overlay. Pairs with **Platform v2.12.0** + **Pro v2.8.0-pro**. PR #93. i18n parity EN-US/ES-419/PT-BR maintained.

### Added

- **Wrap-up AI suggestion** (`<DynamicTypificationForm>`): after the form loads, calls `POST /conversations/{id}/typification-suggestion` → "AI analizando…" spinner → a suggestion card (suggested cascade path + confidence badge + translated sentiment) with **Accept** (seeds the cascade, reusing the P1 prefill seeding, and submits `Source=AutoAi` provenance) / **Dismiss**. Additive and agent-triggered — never auto-applies; a 402 (unlicensed) silently hides the AI affordance (via a new `suppressPaymentRequiredModal` option on `customFetch`).
- **`useTypificationSuggestion`** hook + **AiConfig** section in the schema designer (enable / confidence threshold / sentiment gating; mode shown read-only as `SuggestOnly` in P2a).

---

## [3.7.0-web] — 2026-06-08 — Typification shared taxonomy capture — P1

Client half of Typification **P1** ([ADR-0029](https://github.com/verbara/verbara-platform/blob/main/docs/decisions/0029-typification-cascading-conditional-ai-module.md)) — the agent wrap-up is now **pre-selected + pre-filled** from what the IVR/bot/routing captured. Pairs with **Platform v2.11.0**. PR #92. i18n parity EN-US/ES-419/PT-BR maintained.

### Added

- **Wrap-up prefill hydration** (`<DynamicTypificationForm>`) — seeds the cascade from `prefilledNodePath` (exact inverse of the subtree ancestor-chain) and fields from `prefilledFieldValues`; one-shot per form, agent can override.
- **`collect_reason`** flow designer node (palette + node with `collected`/`error` outputs + property panel: schema picker, subtree, prompts).
- **Reason-hints admin** (`/admin/reason-hints`) — list + form (scope Did/Channel/Queue; Channel as an exact-enum dropdown; codes↔JSON reason-path UX) + hook + lazy route + sidebar, gated `system:typification:configure`.
- **Field PrefillSource control** in the typification schema designer (metadata-key prefill).

### Fixed

- **Flow designer node-type casing** — the designer persisted PascalCase while the engine matches snake_case (no publish-time validation), so designer-built flows threw at runtime. Fixed with a pure bidirectional map in `flow-utils.ts` (wire/engine vocabulary = snake_case; PascalCase is a render-only detail).
- **Branch edge conditions** — `onConnect`/`toDomain` ignored the source handle, so `collected`/`error` (and Condition's `true`/`false`) all serialized to `'default'` and were indistinguishable. The source-handle id is now persisted as the edge condition and restored on load.

---

## [3.6.0-web] — 2026-06-07 — Typification (cascading + conditional disposition forms) — P0

Client half of the **Typification** feature ([ADR-0029](https://github.com/verbara/verbara-platform/blob/main/docs/decisions/0029-typification-cascading-conditional-ai-module.md)) — replaces the flat single-select disposition wrap-up with cascading, conditional, schema-driven disposition forms. Pairs with **Platform v2.10.0** + **Pro v2.7.5-pro**. PR #82 (+ release prep). i18n parity EN-US/ES-419/PT-BR maintained.

### Added

- **`use-typification.ts`** — TanStack Query hooks + types for schemas, bindings, publish, and the runtime form/typify.
- **`<DynamicTypificationForm>`** (agent wrap-up) — renders the resolved schema: level-by-level cascading node selectors (depth-aware, leaf-only submit) + conditional fields evaluated reactively (client mirror of the server `VisibleWhen`/active-field logic). Graceful no-schema fallback.
- **Admin Typification designer** (`src/admin/typification/`) — schema list + structured designer (nodes / fields / conditions / leaf outcomes / bindings) with publish + server-validation error surfacing. New route + sidebar item behind `system:typification:configure`.

### Changed

- Date fields submit as UTC ISO-8601 (so dialer callbacks schedule at the correct instant); `customFetch` now surfaces server field-level errors (`errors[].message` / `error`), not just `detail`.

### Removed

- Flat-disposition surfaces (`use-dispositions`, the old `useWrapUp`) and their orphaned i18n keys. The Pro Dialer campaign `DispositionCode` admin (campaign detail) is unchanged — it feeds the dialer bridge.

---

## [3.5.0-web] — 2026-06-07 — Session/Auth overhaul: presence, idle UX & work continuity (ADR-0009 W1–W6)

The client half of the [ADR-0009](docs/decisions/0009-agent-presence-session-work-continuity.md) north-star, shipped as six sequenced tracks (W1–W6, 2026-06-05→06-07) over PRs #75–#80. Pairs with **Platform v2.9.0**. i18n parity EN-US/ES-419/PT-BR maintained throughout.

### Added

- **W3 — client liveness (`src/core/presence/*`).** Activity-independent heartbeat (~20s) to `POST /agents/me/heartbeat` + `pagehide` graceful-departure beacon.
- **W5 — supervisor stuck-work view.** Tab listing orphaned digital work with manual reassign (queue/agent).
- **W5b — voice caller-rescue in supervisor stuck-work.** Voice callback-stuck rows (Phone icon, "Callback failed N×") with Retry-callback + Close.
- **W6 — agent channel-capacity UI.** Per-agent override form (MaxVoice pinned read-only to 1, async fields 0–50, inherited-default placeholders, reset-to-inherited, MaxTotal-below-cap advisory), effective-capacity detail card (inherited/overridden tags), and tenant default capacity in operational settings.

### Changed

- **W1+W2 — agent-aware idle timeout (`src/core/session/*`).** Activity-aware 30-min idle timeout + warning + proactive token refresh + cross-tab coordination (BroadcastChannel + Web Locks) + agent-aware safe Offline teardown. Closes the silent-logout / forced-logout UX.
- **W4 — deferred-pause pending UX** + agent-status casing fix.

### Dependencies

- June hygiene batch (#81, consolidating Dependabot #64/#68/#69/#72): libphonenumber-js 1.13.4, lucide-react 1.17.0, @sentry/react 10.55.0, shadcn 4.10.0. `npm audit` 0 vulnerabilities.

---

## [3.4.0-web] — 2026-06-01 — Telephony admin UX: trunk form, DID module, wizard, connectivity test

Pairs with **Platform v2.8.0**. Makes SIP telephony configurable from the admin UI (previously curl-only).

### Added

- **Complete trunk form** — connection/auth/IP-ACL fields (`matchHost`, `authUsername`/`authPassword`, `registrationUri`, `clientUri`) as Basic + `codecs`/`transport`/`context` as Advanced; `authPassword` write-only; client IP/CIDR validation. (Was a 5-field stub that couldn't create a working trunk.)
- **DID / inbound-routes module** (`/admin/did-routes`) — list + form + sidebar entry; target queue mandatory (no DID without destination).
- **Guided trunk creation wizard** — provider templates (Twilio/Telnyx/Flowroute/VoIP.ms/genérico) → connection/auth → media → outbound route → DID → summary, creating trunk + route + DID in one flow (reusable `WizardLayout`).
- **Trunk connectivity test** — "Probar conectividad" per trunk + result dialog (semaphore + per-check + server diagnostics).

### Notes

- i18n parity EN-US/ES-419/PT-BR maintained.

---

## [3.3.0-web] — 2026-06-01 — In-browser voice softphone (Inbound Conversation Delivery)

MINOR bump shipping the in-browser voice agent — pairs with **Platform v2.7.0**. An inbound call rings the agent's tab, they answer with two-way WebRTC audio, and the call is a tracked voice Conversation (screen-pop + agent-assist + wrap-up) with full in-call control.

### Added

- **SIP.js/WebRTC softphone (3A).** `core/voice/softphone-manager.ts` (`Web.SimpleUser` REGISTER over WSS from `config.json` `asteriskWssUrl`, path `/ws`), `voice-call-store`, floating `call-card` (ringing/active/timer), `<audio>` sink. Starts only when the agent has `extension` + `sipPassword` (self-scoped from `/agents/me`). Admin UI provisions agent extension + SIP password (generate button).
- **Voice as a tracked Conversation (3B.1).** `voice.screenpop` SSE → upsert voice Conversation + auto-nav; per-conversation agent-assist (transcript/sentiment/suggestions keyed by conversationId); wrap-up on hangup.
- **In-call control (3B.2).** hold/unhold, mute/unmute, DTMF dialpad; per-agent + per-queue **auto-answer** cascade (tri-state Select + zip-tone, gated on secure-context + granted mic); **blind transfer** dialog (queue/agent/external); **outbound click-to-dial** from contact info + "Dialing" call-card variant; tenant outbound caller-ID setting.

### Notes

- The agent app must run in a **secure context** (`https://` or `http://localhost`) for the microphone; the self-signed WSS cert at `https://host:8089` must be accepted once. i18n parity EN-US/ES-419/PT-BR maintained.

---

## [3.1.3-web] — 2026-05-18 — Dependency hygiene track: 20 Dependabot bumps (runtime + dev + CI), no product-surface changes

PATCH bump closing the v3.1.x dependency-hygiene track that accumulated after the `v3.0.3-web` Dependabot bootstrap (CI + Dependabot config landed 2026-05-17). All 20 PRs auto-merged or were merged manually after `build`, `test`, `coverage`, `i18n`, `audit`, `lint` checks passed. **No product-surface changes** — pure dependency hygiene. Follows the precedent set by `v3.0.3-web` ("Operations + CI hardening release, no new product surface").

### Runtime dependency bumps (npm)

- `@fontsource-variable/geist` 5.2.8 → 5.2.9 ([#39](https://github.com/verbara/Verbara.Platform.Web/pull/39))
- `@tanstack/react-query` group ([#29](https://github.com/verbara/Verbara.Platform.Web/pull/29))
- `ag-grid-community` 35.2.1 → 35.3.0 ([#34](https://github.com/verbara/Verbara.Platform.Web/pull/34))
- `ag-grid-react` 35.2.1 → 35.3.0 ([#33](https://github.com/verbara/Verbara.Platform.Web/pull/33))
- `date-fns` 4.1.0 → 4.2.1 ([#42](https://github.com/verbara/Verbara.Platform.Web/pull/42))
- `dompurify` 3.4.2 → 3.4.5 ([#41](https://github.com/verbara/Verbara.Platform.Web/pull/41)) — XSS sanitizer used by markdown rendering in WebChat
- `i18next` + ecosystem group ([#31](https://github.com/verbara/Verbara.Platform.Web/pull/31))
- `jspdf-autotable` 5.0.7 → 5.0.8 ([#38](https://github.com/verbara/Verbara.Platform.Web/pull/38))
- `lucide-react` 1.14.0 → 1.16.0 ([#40](https://github.com/verbara/Verbara.Platform.Web/pull/40))
- `react-hook-form` forms group ([#32](https://github.com/verbara/Verbara.Platform.Web/pull/32))
- `react-router-dom` react-ecosystem group ([#27](https://github.com/verbara/Verbara.Platform.Web/pull/27))
- `wavesurfer.js` 7.12.6 → 7.12.7 ([#37](https://github.com/verbara/Verbara.Platform.Web/pull/37)) — voice recording playback

### Dev dependency bumps (npm)

- `@sentry/react` 10.52.0 → 10.53.1 ([#36](https://github.com/verbara/Verbara.Platform.Web/pull/36))
- `@sentry/vite-plugin` 5.2.1 → 5.3.0 ([#43](https://github.com/verbara/Verbara.Platform.Web/pull/43))
- `@types/node` 24.12.3 → 24.12.4 ([#35](https://github.com/verbara/Verbara.Platform.Web/pull/35))
- `eslint-toolchain` group ([#28](https://github.com/verbara/Verbara.Platform.Web/pull/28))
- `vite-toolchain` group ([#30](https://github.com/verbara/Verbara.Platform.Web/pull/30))

### CI / GitHub Actions bumps

- `docker/build-push-action` 6 → 7 ([#25](https://github.com/verbara/Verbara.Platform.Web/pull/25))
- `docker/login-action` 3 → 4 ([#26](https://github.com/verbara/Verbara.Platform.Web/pull/26))
- `docker/setup-buildx-action` 3 → 4 ([#24](https://github.com/verbara/Verbara.Platform.Web/pull/24))

### Validation

- All 20 PRs passed CI (`build`, `test`, `coverage`, `i18n`, `audit`, `lint`) before merge
- 1047/1047 Vitest tests remain passing
- `release.yml` rebuilt successfully against the new docker-action major versions

### Coordinated cross-repo state (post-ship)

SDK `2.1.2` · Pro `2.4.0-pro` · Platform `2.2.0` · Web **`3.1.3`** (this release).

---

## [3.1.2-web] — 2026-05-18 — Follow-up i18n hotfix: drop `nonExplicitSupportedLngs` + `load: 'currentOnly'` (closes i18n hotfix track)

PATCH bump. Track-end closure for the v3.1.x i18n hotfix track (2 patches: 3.1.1 Suspense boundary + 3.1.2 supported-languages chain). Backfilled CHANGELOG entry — annotated tag not retroactively applied because the ghcr.io image `ghcr.io/verbara/platform/web:v3.1.2-web` was already built + cosign-signed against the existing lightweight tag (commit `8f2bf36`); the GitHub release was created post-hoc against that same tag to preserve image-tag mapping.

### Problem

After `v3.1.1-web` shipped the top-level `<Suspense>` boundary, a second i18n defect surfaced: the configured `supportedLngs: ['en-US', 'es-419', 'pt-BR']` chain was being silently emptied at runtime because i18next's `nonExplicitSupportedLngs: true` was promoting partial matches (`'en'`, `'es'`, `'pt'`) into the supported list, then the language-detection pipeline failed to converge on any of them and fell back to an empty languages array. The result was the same Suspense throw + raw-key render, just for a different reason.

### Fix

`src/core/i18n/init.ts`:

- **Removed** `nonExplicitSupportedLngs: true` (was overriding the explicit 3-locale list)
- **Changed** `load: 'currentOnly'` (was the default `'all'`, which queried `/locales/en/common.json` and `/locales/en-US/common.json` — the unqualified-language fetches always 404'd, polluting devtools + slowing first paint)

### Validation

- Playwright reproduction against rebuilt image confirms every `auth.*` and `app.*` key resolves
- Single fetch per locale (`/locales/en-US/common.json` only — no more `/locales/en/common.json` 404)
- `npm run build` succeeded, 1047/1047 Vitest pass

---

## [3.1.1-web] — 2026-05-18 — Critical UX fix: missing top-level Suspense boundary caused unauthenticated routes to render raw i18next keys

> **Superseded by [3.1.2-web]** — this patch fixed the Suspense protocol but left the supported-languages chain broken. Track closed at 3.1.2.

PATCH bump for a one-line UX bug visible on every unauthenticated route (login, forgot-password, reset-password, unauthorized). The i18next runtime was configured with `react: { useSuspense: true }` but the App tree had **NO** top-level `<Suspense>` boundary. When `useTranslation()` was called before `i18next-http-backend` finished fetching `/locales/{lng}/{ns}.json`, the thrown Promise (React Suspense protocol) bubbled past the only Suspense in the tree (which lives inside `router.tsx` `LazyLoad` and wraps lazy-loaded admin/agent pages only). The root `ErrorBoundary` silently absorbed the throw, the hook fell back to `ready: false`, and every `t('...')` call returned the raw key string.

### Symptom (reproduced via Playwright against the K8s lab v3.1.0-web image)

- `/login` rendered: `app.name` (header), `auth.sign_in` (subtitle), `auth.email`, `auth.password`, `auth.remember_me`, `auth.forgot_password`, `auth.sign_in`, `auth.or`, `auth.sign_in_sso`, `auth.use_api_key`, `a11y.required` — all as raw key strings
- Translation values WITH explicit `t(key, fallback)` defaults rendered the fallback (`'e.g. demo, platform'` for tenant placeholder)
- `0` network requests to `/locales/*` during initial page load (HttpBackend never fired)
- A manual `fetch('/locales/en-US/common.json')` in DevTools returned HTTP 200 + correct JSON → backend perfectly fine
- `localStorage.verbara.lang = 'en-US'`, `navigator.language = 'en-US'`, both supported

### Fix

`src/app.tsx` wraps `<RouterProvider>` in a top-level `<Suspense fallback={...}>` boundary so the Suspense protocol works as designed. This unblocks i18next-http-backend's first fetch + lets React resume the render once translations are loaded.

The router-internal `<LazyLoad>` wrappers for lazy-loaded admin/agent pages remain untouched (they catch the dynamic-import suspense for those routes specifically).

### Affected versions

- All v3.x-web releases prior to v3.1.1-web: the same gap existed since the original app.tsx scaffolding. Pre-v3 (Asterisk-rebrand era) had different routing + may have had different defaults; not investigated.
- Single-line gap: adding `import { Suspense }` + wrapping `<RouterProvider>` is the entire fix.

### Validation

- `npm run build` succeeded (8 chunks, dist size unchanged)
- Playwright reproduction against rebuilt image confirms every `auth.*` and `app.*` key now resolves to its English value
- Network panel: `/locales/en-US/common.json` HTTP 200, 16965 bytes, fired within ~10 ms of page load
- No regression in lazy-loaded admin/agent routes (their inner Suspense boundaries still fire for dynamic imports)

---

> **Note on the gap between [1.13.17] (2026-04-30) and the 3.x series**: the
> v1.14.x → v2.4.x cycles + the v3.0.0-web Verbara rebrand + v3.0.x post-rebrand
> tags shipped without inline CHANGELOG entries. The v3.x entries below are
> **backfilled 2026-05-18** sourced from `git log` ranges between tags +
> GitHub Releases page (https://github.com/verbara/Verbara.Platform.Web/releases)
>
> - cross-repo memory cross-refs. The v1.14 → v2.4 gap remains and may be
>   backfilled in a separate sweep if/when needed.

---

## [3.1.0] — 2026-05-18 — License upgrade modal (HTTP 402 UX) — closes Platform v2.2.0 follow-up

MINOR bump because this release introduces a new global modal that surfaces actionable upgrade / trial / contact-sales CTAs when the Platform API returns **HTTP 402 Payment Required** (the contract shipped in Platform v2.2.0 + Pro v2.4.0-pro per ADR-0012). Before this release, the Web client surfaced 402 errors via the generic Sonner error toast — losing the `tier_required` / `trial_url` / `upgrade_url` / `contact_sales_url` extension members that Pro v2.4.0-pro's `LicenseGuard.Evaluate` populates. Web 3.1.0 closes the loop end-to-end.

**Coordinated cross-repo state (post-ship):** SDK `2.1.2` · Pro `2.4.0-pro` · Platform `2.2.0` · Web **`3.1.0`** (this release).

### Added

- New cross-cutting module [`src/core/licensing/`](src/core/licensing/) with 6 files:
  - `types.ts` — `PaymentRequiredProblemDetails` interface mirroring the RFC 9457 ProblemDetails contract Platform v2.2.0 emits + `isPaymentRequiredProblemDetails` type-guard.
  - `payment-required-error.ts` — `PaymentRequiredError` typed exception (mirrors the existing `UnauthorizedError` pattern in `core/api/client.ts`).
  - `payment-required-store.ts` — Zustand singleton (`usePaymentRequiredStore`) bridging non-React API errors into the React render tree. Most-recent-wins semantics on concurrent 402s.
  - `payment-required-dialog.tsx` — `<PaymentRequiredDialog />` built on the existing `@base-ui/react` Dialog primitive. Renders tiered CTAs based on which extension members Pro populated (NotLicensed/Expired/GraceExhausted → Trial + Upgrade; Revoked → Contact Sales; UnauthorizedImage → acknowledge-only, no actionable URLs).
  - `payment-required-host.tsx` — `<PaymentRequiredDialogHost />` mounted once near app root, subscribes to the store, renders the dialog.
  - `index.ts` — barrel export.

### Changed

- [`src/core/api/client.ts`](src/core/api/client.ts) — `executeRequestRaw` now detects `response.status === 402`, parses the body via `isPaymentRequiredProblemDetails`, calls `usePaymentRequiredStore.getState().show(body)` to display the modal, then throws `PaymentRequiredError` so mutation/query callers still receive a typed error. Malformed 402 bodies fall through to a generic throw (defensive fail-closed).
- [`src/app.tsx`](src/app.tsx) — mount `<PaymentRequiredDialogHost />` inside `<ApiQueryProvider>` next to the existing `<Toaster />`. Order: theme → query → router + toaster + payment-required-host.

### i18n

- Added 8 new keys under `common:license_required.*` (3-locale parity enforced by `scripts/i18n-parity-check.mjs`):
  - `title` · `default_detail` · `tier_required` (with `{{tier}}` interpolation) · `dismiss` · `acknowledge` · `start_trial` · `upgrade` · `contact_sales`
- Translations for **en-US**, **es-419** (baseline), **pt-BR**. `npm run i18n:check` passes.

### Tests

- 17 new unit tests across 3 files:
  - `payment-required-store.test.ts` — 5 tests (init, show, replace-on-second-show, dismiss-keeps-payload, reopen).
  - `types.test.ts` — 7 tests for the `isPaymentRequiredProblemDetails` type-guard (valid shape, omitted extensions, wrong status, missing fields, null/primitive defenses).
  - `payment-required-dialog.test.tsx` — 5 render tests (NotLicensed → Trial+Upgrade buttons; Revoked → ContactSales; UnauthorizedImage → no CTAs; tier label interpolation; null-payload safety).

### What this release does NOT do

- No changes to existing 401/403/404/5xx handling paths — those continue to flow through the existing `UnauthorizedError` refresh-retry, route-error boundary, and per-mutation `onError → toast.error` patterns.
- No global TanStack Query `onError` override at the `QueryClient` defaults level — the 402 path is handled directly in the fetch layer (`client.ts`) before the error reaches TanStack Query.
- No new locale namespace — the new keys live in the existing `common` namespace under `license_required.*`.

### Cross-repo coordination

- Closes the follow-up explicitly called out in **Platform v2.2.0 CHANGELOG** "Risks / open questions": _"a follow-up Web PR should detect 402 + parse `upgrade_url` to render an upgrade modal instead of the generic error toast"._
- No Platform-side changes required.

---

## [3.0.3] — 2026-05-17 — CI + Dependabot bootstrap + ADR-0007 trigger mirroring

Backfilled 2026-05-18. **Operations + CI hardening release**, no new product
surface. Closes the post-rebrand setup gap between v3.0.1-web (2026-05-09)
and the v2.2.0 Platform consumer migration of v3.1.0-web (2026-05-18).

### Added

- **`feat(ci): release workflow for ghcr.io/verbara/platform/web image`** ([c67ef1e](https://github.com/verbara/Verbara.Platform.Web/commit/c67ef1e)) — first GitHub Actions release workflow for the Web repo. Triggered on `v*-web` tags; builds + pushes cosign-signed image to `ghcr.io/verbara/platform/web`. Mirrors the Platform API release pipeline so Web image-binding (ADR-0011 cascade) can verify the Web side of the deploy.
- **Dependabot bootstrap** — 9 incoming PRs ([#1-5, #15, #16, #18, #20, #21](https://github.com/verbara/Verbara.Platform.Web/pulls?q=is%3Apr)) covering: GitHub Actions version bumps (actions/checkout 5→6, github-script 7→9, upload-artifact 4→7, setup-node 5→6, dependabot/fetch-metadata 2→3); npm dependencies (`@tanstack/react-query` group, `i18next` group, `vite-toolchain` group, `@playwright/test` group, `msw 2.14.5→2.14.6`).
- **`fix(hooks): allow nested scopes in commit-msg`** ([763d1f9](https://github.com/verbara/Verbara.Platform.Web/commit/763d1f9)) — relaxes Commitlint to accept Dependabot's `chore(ci)(deps)` nested-scope convention.

### Changed

- **`fix(ci): add .npmrc with legacy-peer-deps`** ([c2a2478](https://github.com/verbara/Verbara.Platform.Web/commit/c2a2478)) — unblocks `npm ci` on the new release workflow against the current `@base-ui/react` peer-dep graph.
- **`fix(docker): copy .npmrc into build stage`** ([ed6c0e6](https://github.com/verbara/Verbara.Platform.Web/commit/ed6c0e6)) — Dockerfile build stage was missing the `.npmrc`, causing peer-dep resolution failures in CI build.

### Docs

- **ADR-0007 trigger mirroring** ([43ee6f8](https://github.com/verbara/Verbara.Platform.Web/commit/43ee6f8), [f4ee9b9](https://github.com/verbara/Verbara.Platform.Web/commit/f4ee9b9), [c51a053](https://github.com/verbara/Verbara.Platform.Web/commit/c51a053)) — mirrors Platform [ADR-0018](https://github.com/verbara/Verbara.Platform/blob/main/docs/decisions/0018-visibility-decision-3-private-now-public-on-trigger.md) visibility-flip trigger status into the Web repo's own ADR-0007 so the Web repo has an authoritative record of its share of the visibility-flip closure. Triggers 3, 5, 7 marked GREEN.
- **Plan archival** — Verbara rebrand + v1.14.x roadmap moved to `docs/plans/completed/` post-flip cleanup.

### Versioning note

v3.0.2-web was skipped intentionally — no functional work between v3.0.1-web (Track 7C-polish, 2026-05-09) and v3.0.3-web (this release, 2026-05-17) other than CI/deps housekeeping that didn't warrant a dedicated patch.

---

## [3.0.1] — 2026-05-09 — Track 7C-polish — 12 audit gaps + missing tests for WebChat Widget v1

Backfilled 2026-05-18. **Polish patch for v3.0.0-web's WebChat Widget v1**. Closes 12 quality-audit gaps identified in the post-3.0.0 review + the missing-tests gap for the new webchat-embed surface.

### Added

- **Sentry breadcrumbs at key lifecycle events** ([dce1a15](https://github.com/verbara/Verbara.Platform.Web/commit/dce1a15)) — webchat-embed iframe emits breadcrumbs at session-create / WS-open / WS-close / agent-message-received / visitor-message-sent for observability.
- **Virtualized message list** ([0a701f6](https://github.com/verbara/Verbara.Platform.Web/commit/0a701f6)) — `@tanstack/react-virtual` integration so long conversations (>500 messages) don't degrade scroll perf on low-end devices.
- **`prefers-reduced-motion` support** ([26d2635](https://github.com/verbara/Verbara.Platform.Web/commit/26d2635)) — iframe respects OS-level motion preference; disables transitions for accessibility.
- **Favicon badge for unread messages** ([c3e5cb4](https://github.com/verbara/Verbara.Platform.Web/commit/c3e5cb4)) — visitor sees count badge on the host page tab favicon when the iframe is in the background.
- **Inactivity timeout banner** ([b8b0aec](https://github.com/verbara/Verbara.Platform.Web/commit/b8b0aec)) — after 5 min of no agent activity, banner appears with "still here?" prompt.
- **Composer auto-focus on chat transition** ([fadaab2](https://github.com/verbara/Verbara.Platform.Web/commit/fadaab2)) — a11y: when pre-chat form completes, composer receives focus automatically.
- **Sound notifications with toggle UI** ([00869a5](https://github.com/verbara/Verbara.Platform.Web/commit/00869a5)) — visitor can mute incoming-message sound; preference persisted in localStorage.
- **Cross-visit message cache** ([23646de](https://github.com/verbara/Verbara.Platform.Web/commit/23646de)) — messages stored in localStorage so resumed visits show prior conversation history.
- **Theme CSS-var injection** ([327b1a3](https://github.com/verbara/Verbara.Platform.Web/commit/327b1a3)) — iframe consumes theme tokens (primary, accent, font) from the SDK init-config so each tenant brands the widget.

### Fixed

- **Drain offline queue on WS reconnect** ([837e963](https://github.com/verbara/Verbara.Platform.Web/commit/837e963)) — visitor messages queued while offline now drain reliably when the WebSocket reconnects.
- **`useFieldA11y` adoption in pre-chat-form** ([89e7178](https://github.com/verbara/Verbara.Platform.Web/commit/89e7178)) — pre-chat form now uses the same a11y field hook as the main app for parity with Track 5C accessibility baseline.
- **Lint cleanup** ([2a49e11](https://github.com/verbara/Verbara.Platform.Web/commit/2a49e11)) — rename `autoFocus`, defer `setMessages`, init ref in effect; satisfies the WebChat iframe's stricter ESLint config.
- **WebSocket attachment propagation** ([51b4f2d](https://github.com/verbara/Verbara.Platform.Web/commit/51b4f2d)) — agent-side attachments now propagate from WS frames into the message list (previously dropped).

---

## [3.0.0] — 2026-05-09 — WebChat Widget v1 + ROADMAP COMPLETE 🎉

Backfilled 2026-05-18. **MAJOR release closing the entire Web product roadmap.** Track 7C ships the customer-facing WebChat Widget v1 (embeddable iframe + JS SDK + shadow-DOM bubble + admin embed-snippet UI) — the last remaining roadmap item. All 7 niveles closed; the Web ROADMAP is declared **COMPLETE 🎉**.

The release is delivered as a 28-commit train, structured in 7 phases per the active spec at `docs/plans/completed/2026-05-08-track-7c-webchat-widget-mvp-spec.md`.

### Added — WebChat SDK (host page side)

- **`src/webchat/sdk/`** — JS SDK consumed by tenant host pages via `<script src="…/webchat-sdk.js">`. Auto-init on `[data-verbara-tenant]` body attribute.
- Shadow-DOM bubble button ([7247e99](https://github.com/verbara/Verbara.Platform.Web/commit/7247e99)) with unread count badge.
- Lazy iframe loader ([bd4d47e](https://github.com/verbara/Verbara.Platform.Web/commit/bd4d47e)) — sandbox, mobile breakpoint detection, responsive positioning.
- postMessage bridge ([b8c1092](https://github.com/verbara/Verbara.Platform.Web/commit/b8c1092)) with origin + source validation for security.
- Visitor-storage ([bd859ba](https://github.com/verbara/Verbara.Platform.Web/commit/bd859ba)) — localStorage UUID + profile so returning visitors resume sessions cleanly.
- API surface + index entrypoint ([469d3e9](https://github.com/verbara/Verbara.Platform.Web/commit/469d3e9)) with auto-init wiring.

### Added — WebChat embed (iframe side)

- **`src/webchat/embed/`** — isolated React app loaded inside the iframe; separate i18n bundle + Sentry init.
- iframe entrypoint with isolated i18n + Sentry ([76b846c](https://github.com/verbara/Verbara.Platform.Web/commit/76b846c)).
- DOMPurify-safe markdown renderer ([d565cde](https://github.com/verbara/Verbara.Platform.Web/commit/d565cde)).
- Pre-chat form (RHF + Zod, a11y baseline) ([b96a958](https://github.com/verbara/Verbara.Platform.Web/commit/b96a958)).
- Composer, message-list, message-bubble (a11y log + markdown) ([069c0da](https://github.com/verbara/Verbara.Platform.Web/commit/069c0da)).
- Chat-widget shell + status banner ([5ff3862](https://github.com/verbara/Verbara.Platform.Web/commit/5ff3862)).
- Notifications + a11y wiring ([19a8703](https://github.com/verbara/Verbara.Platform.Web/commit/19a8703)).
- Session-API client ([2fc82cd](https://github.com/verbara/Verbara.Platform.Web/commit/2fc82cd)) — createSession + fetchHistory.
- WebSocket client with exponential-backoff reconnect ([b52ee11](https://github.com/verbara/Verbara.Platform.Web/commit/b52ee11)).
- Offline message queue with localStorage + cap ([65de279](https://github.com/verbara/Verbara.Platform.Web/commit/65de279)).

### Added — Admin + demo

- **Admin embed-snippet UI** ([4dbdd42](https://github.com/verbara/Verbara.Platform.Web/commit/4dbdd42)) — replaces the `webchat-page` placeholder with a real UI that generates the per-tenant embed `<script>` snippet, copy-to-clipboard, preview.
- **`demo.html` page** ([181c440](https://github.com/verbara/Verbara.Platform.Web/commit/181c440)) — public demo page bundled with the SDK so E2E + customer pre-sales demos have a stable target.
- **Embedding guide README** ([3e0a758](https://github.com/verbara/Verbara.Platform.Web/commit/3e0a758)).

### Added — i18n + infrastructure

- **New `webchat` namespace** ([7eab2a0](https://github.com/verbara/Verbara.Platform.Web/commit/7eab2a0)) — 3 locales (en-US, es-419, pt-BR); parity check extended to enforce 6 namespaces (was 5).
- **Multi-config Vite build** ([d15009b](https://github.com/verbara/Verbara.Platform.Web/commit/d15009b)) — separate Vite configs for main app + webchat-sdk + webchat-embed iframe so each ships as an independent bundle.
- **Nginx location blocks** ([608758f](https://github.com/verbara/Verbara.Platform.Web/commit/608758f)) — `/webchat/sdk/*`, `/webchat/embed/*`, `/webchat/demo/*` served with appropriate CSP + cache headers.

### Tests

- **E2E Playwright spec** ([de5a6df](https://github.com/verbara/Verbara.Platform.Web/commit/de5a6df)) — full visitor flow: host page loads, bubble appears, click → iframe opens, pre-chat form, message exchange, close.
- **Integration test for full visitor flow** ([aef03e8](https://github.com/verbara/Verbara.Platform.Web/commit/aef03e8)) — exercises the cross-frame postMessage protocol end-to-end.

### Docs

- **Track 7C spec** ([7704280](https://github.com/verbara/Verbara.Platform.Web/commit/7704280)) — comprehensive design doc for the MVP (~600 lines): 7 phases, 25 tasks, security model, theming, embed UX, accessibility.
- **Track 7C plan** ([5f15287](https://github.com/verbara/Verbara.Platform.Web/commit/5f15287)) — execution plan, 25 tasks.
- **Scope correction** ([6f09fba](https://github.com/verbara/Verbara.Platform.Web/commit/6f09fba)) — marketing pages moved out of Platform.Web scope (handled by `verbara-website` repo).
- **Roadmap closure** ([b08b22b](https://github.com/verbara/Verbara.Platform.Web/commit/b08b22b)) — Nivel 7 marked complete, roadmap declared **COMPLETE**, plan moved to `docs/plans/completed/`. **End of the multi-month Web roadmap arc.**

---

## [1.13.17] — 2026-04-30 — i18n Coverage Phase 4K (campaign-detail extraction)

**Extracts the largest remaining hardcoded-string concentration.**
The hardcoded-strings audit flagged `campaign-detail-page.tsx` as
the top file with 43 untranslated UI strings — info-card section
labels, the disposition CRUD dialog, the dispositions table, the
contact-lists section, the stop confirmation, and the disposition
delete confirmation. All extracted in one pass.

### Refactored to `useTranslation`

**`src/admin/campaigns/campaign-detail-page.tsx`** — added
`useTranslation` to the inner `DispositionDialog` sub-component
and wired the main `CampaignDetailPage` body.

- **Header / actions**: "Campaign not found." fallback, Cancel /
  Saving... / Save / Edit / Delete buttons, Description (optional)
  placeholder.
- **Info card** (5 sections): Basic / Dialing / Schedule /
  Compliance / Contacts headers + 18 row labels (Queue, Team,
  Mode, Max Concurrent Calls, Power Ratio, Target Abandon Rate,
  Timezone, Campaign Period, Weekly Schedule, Closed,
  Holidays (No Dialing), DNC List Enabled, Yes/No, Max Attempts,
  Retry Interval, Time Between Attempts, Notes, Total Contacts,
  Contacts Dialed). `min` minutes-suffix shared.
- **Dispositions table**: heading, Add Disposition CTA, empty
  state, 6 column headers, 3 aria-labels, Edit row button.
- **DispositionDialog**: dialog title (add vs. edit), Code +
  Label fields with localized placeholders ("e.g. SALE" /
  "e.g. Sale Made"), Category select with 7 localized options
  (Success/Failure/Callback/No Answer/Busy/DNC/Other), Trigger
  Retry checkbox + Retry Delay (minutes), Trigger Callback
  checkbox, Cancel + Saving.../Update/Add submit.
- **Contact Lists**: heading, empty state, plural counts
  (`{{count}} total/pending/completed`).
- **Pending Callbacks** + **History** section headings.
- **Stop dialog**: prefix/suffix split around `<strong>{name}</strong>`,
  Stop Campaign confirm label.
- **Disposition delete dialog**: title, description, confirm.

### Locales

`admin.json` (3 locales) — 80 keys added under
`admin.campaigns.{detail,dispositions}.*`. Plural forms
(`{{count}}`) used for contact-list summaries.

### Verification

Tests: 199/199 Vitest · 0 TS errors · prod build clean.
Post-pass scan of campaign-detail-page reports zero remaining
JSX text or `placeholder/title/aria-label/label` props.

### Coverage

Top hardcoded-strings file (43 hits) reduced to **0**. The
remaining audit findings are concentrated in
`partner/customer-detail-page` (29), `agent-assist-config-page`
(13), and a long tail of smaller files.

---

## [1.13.16] — 2026-04-30 — i18n Coverage Phase 4J (cross-namespace audit + Loading literals)

**Two systematic cleanups in one commit.** A repo-wide audit found
177 `t()` calls referencing keys missing from the JSON; 13 pages
also had bare `Loading…` literals slipping past the existing
i18n wiring. Both gaps are closed.

### Audit-driven JSON fills (177 keys across 3 namespaces)

A Python audit walked every `t('ns:key')` call in `src/`,
cross-referenced against `es-419/{admin,agent,common}.json`,
and flagged 177 missing keys. Filling these means switching
languages now actually translates these surfaces; previously
they fell through to inline English defaults (or rendered raw
key strings where no default was provided).

**`admin.json`** (172 keys added):

- `agents.extension` (1)
- `auth.*` (43): full auth-config, auth-events, auth-sessions
  pages — password policy, MFA policy, session timeouts, OIDC
  config, lockout, all event/session columns + relative-time
  formatters (`{{count}} min ago` / `{{count}} hr ago`).
- `campaigns.{launching, saving}` (2): launch + save in-flight
  states for the campaign wizard.
- `deadLetter.*` (22): full webhook DLQ page — title,
  description, all column headers, search, retry, pagination,
  empty state.
- `knowledge.*` (21): full KB form + list — title/content/tags/
  language/published fields with placeholders, hints, columns,
  empty/no-results, create/edit/delete confirmations.
- `retention.*` (22): retention-admin-page — all column
  headers, dry-run mode toggle, run-now buttons, confirm-purge
  dialog, error/empty states.
- `security_admin.audit.*` (34): full audit-viewer-page —
  6 columns, 11 filters with placeholders, 4 drawer tabs +
  before/after/no-diff/no-metadata + retention disclosure,
  3 export options.
- `setup.*` (22): full setup wizard — agent/queue/channel/test
  steps, validation messages, test-message bubbles, step
  instructions.
- `users.*` (10): user-detail — assign role, auth provider,
  force logout (with `{{name}}` interpolation), MFA status,
  last login, role list.

**`agent.json`** (4 keys): `context.knowledge`,
`knowledge.{empty_state, no_results, search_placeholder}`.

**`common.json`** (1 key): `cancel`.

### Loading literal sweep (13 files)

Replaced bare `Loading…` / `Loading...` JSX text in 13 pages
with `{t('common:status.loading')}`:

- admin: `bots`, `campaigns/list`, `campaigns/detail`,
  `canned-responses`, `features/agent-assist`, `reports`,
  `routes`, `skills`, `surveys`, `system/auth-events`,
  `trunks`, `agent-assist/config` (3 instances),
  `profile/security`.

`auth-config-page` and `role-detail-page` already used
`t('status.loading')` (resolves via `defaultNS=common`) and
were left untouched.

### Verification

- Re-running the audit shows **0 missing keys** across all
  scanned namespaces (admin, common, agent, analytics,
  operations).
- Tests: 199/199 Vitest · 0 TS errors · prod build clean.
- Side note: this commit reformats the 3 admin.json files
  (~172 deep insertions made the textual-append approach
  impractical). The reformat normalizes a few inline-style
  objects to multi-line; locale content is unchanged for any
  pre-existing key.

### Coverage

This brings every `t()` call site in the codebase to a
fully-resolvable key. Future i18n work can focus on
extracting _more_ hardcoded strings rather than backfilling
already-extracted-but-unmapped ones.

---

## [1.13.15] — 2026-04-30 — i18n Coverage Phase 4I (fill missing JSON keys for canned-responses + roles + webhooks)

**Closes the inline-fallback gap.** Three admin pages
(`canned-responses-page`, `roles-page`, `webhooks-page`) were
already calling `t('admin:…')` for every user-facing string but
had no matching JSON keys. Two of them (roles, webhooks) used
the inline-default-value pattern (`t(key, 'English fallback')`)
so the English UI worked but Spanish/Portuguese fell through to
the same English. Canned-responses had no fallbacks at all and
was rendering raw key strings (e.g. `cannedResponses.shortcut`)
in the column headers.

This phase adds the 35 missing JSON keys across 3 locales —
no TSX changes required. Switching languages now actually
translates these surfaces.

### Locales

`admin.json` (3 locales):

- **`cannedResponses`** — `title`, `create`, `shortcut`,
  `titleColumn`, `body`, `category`, `tags`, `searchPlaceholder`,
  `noResults`, `empty` (10 keys; section previously held only
  `entity_type`).
- **`roles`** — `title`, `description`, `create`, `name`,
  `name_placeholder`, `description_label`,
  `description_placeholder`, `template`, `no_template`, `clone`,
  `clone_name`, `default`, `custom`, `source`, `permissions`,
  `users` (16 keys; section previously held only `entity_type`).
- **`webhooks`** — `title`, `description`, `create`,
  `searchPlaceholder`, plus a new `columns` sub-section with
  `name`, `endpointUrl`, `eventTypes`, `status`, `created`
  (9 keys total under existing `webhooks.{status, detail, form,
entity_type}`).

### Verification

Tests: 199/199 Vitest · 0 TS errors · prod build clean.
Post-merge audit confirms zero missing-key gaps in these 3
files (40 total keys called, 40 found in es-419).

### Coverage

Three full pages move from "calls `t()` but renders English
everywhere" to fully localized. The remaining hardcoded strings
in these pages are limited to a `Loading…` literal in
canned-responses (cosmetic, deferred to a future polish pass).

---

## [1.13.14] — 2026-04-30 — i18n Coverage Phase 4H (remaining ConfirmDeleteDialog callers)

**Closes the entityType migration loop.** All 9 remaining
`ConfirmDeleteDialog` callers that were still passing English
literals into the now-localized template (which would render
as broken Spanglish like "Delete Bot?" inside an otherwise
Spanish UI) now read their entity noun from i18n.

### Migrated callers

| File                                               | Before                   | After (key)                         |
| -------------------------------------------------- | ------------------------ | ----------------------------------- |
| `admin/bots/bot-list-page.tsx`                     | `"Bot"`                  | `admin:bots.entity_type`            |
| `admin/canned-responses/canned-responses-page.tsx` | `"Canned Response"`      | `admin:cannedResponses.entity_type` |
| `admin/campaigns/campaign-detail-page.tsx`         | `"Campaign"`             | `admin:campaigns.entity_type`       |
| `admin/reports/reports-page.tsx`                   | `"Report"`               | `admin:reports.entity_type`         |
| `admin/roles/roles-page.tsx`                       | `"role"`                 | `admin:roles.entity_type`           |
| `admin/routes/routes-page.tsx`                     | `"Route"`                | `admin:routes.entity_type`          |
| `admin/surveys/survey-list-page.tsx`               | `"Survey"`               | `admin:surveys.entity_type`         |
| `admin/trunks/trunks-page.tsx`                     | `"Trunk"`                | `admin:trunks.entity_type`          |
| `admin/webhooks/webhooks-page.tsx`                 | `"webhook subscription"` | `admin:webhooks.entity_type`        |

### Locales

`admin.json` (3 locales):

- Added `entity_type` to existing sections: `bots`, `campaigns`,
  `reports`, `routes`, `surveys`, `trunks`, `webhooks`.
- Created new minimal sections: `cannedResponses.entity_type`
  and `roles.entity_type`. The full canned-responses and roles
  page i18n is a separate follow-up — those pages already call
  `t('admin:cannedResponses.*' / 'admin:roles.*')` keys with
  inline default-value fallbacks, so the existing display does
  not change.

`AuditTimeline entityType="user" / "campaign"` props are
intentionally **not** migrated — those are domain identifiers
sent to the audit log API, not display strings.

### Verification

Tests: 199/199 Vitest · 0 TS errors · prod build clean.

### Coverage

ConfirmDeleteDialog migration is now 100%: every literal-string
caller has been moved to `t()`. The remaining ~9 admin pages
themselves still have hardcoded copy (column headers, button
labels, etc.), but their delete dialogs now render correctly
in Spanish/Portuguese.

This concludes the broader Phase 4 i18n batch (4A → 4H, 9
sub-phases shipped 2026-04-29 / 2026-04-30).

---

## [1.13.13] — 2026-04-30 — i18n Coverage Phase 4F (flow designer + 11 node types)

**Closes the visual flow editor.** The XYFlow-based flow designer
is the most visual surface in admin — operators drag node types
from a palette, drop them on a canvas, and edit per-node
properties in a side panel. Every label, header, group title,
field label, and placeholder fallback is now translated.

### Refactored to `useTranslation`

**`src/admin/flows/node-palette.tsx`** — "Nodes" header, 4 group
titles (Standard / Routing / Integration / AI), 11 draggable item
labels (Send Message / Collect Input / Condition / Set Variable /
Wait / End / Enqueue / HTTP Request / Knowledge Search / AI
Classify / AI Generate). Refactored `PaletteItem.label` →
`labelKey` and `PaletteGroup.title` → `titleKey` so the data
shape carries i18n keys instead of frozen English strings.

**`src/admin/flows/property-panel.tsx`** — "Properties" header,
"No configurable properties." empty state, 14 unique field labels

- 2 disambiguating keys (`collect_input_variable` for "Save to
  Variable", `set_variable_name` for "Variable") so the same `data`
  key can carry different labels across node types. "Queue ID"
  input placeholder. Refactored `PropertyField.label` → `labelKey`
  under `flows.fields.*`.

**`src/admin/flows/flow-designer.tsx`** — default `flowName`
state value reads `flows.untitled` instead of hardcoded "Untitled
Flow".

**`src/admin/flows/flow-list-page.tsx`** — `handleCreate` payload
also uses `flows.untitled` so newly-created flows ship with a
locale-correct default name.

**11 node components in `src/admin/flows/nodes/`** — each pulls
its title from `flows.node_types.*` and any in-card fallback text
from `flows.node_body.*`:

- `send-message-node`: title + "No message" fallback.
- `collect-input-node`: title + "Ask..." prompt + "?" variable
  fallback.
- `condition-node`: title + "if ..." expression placeholder +
  "True"/"False" handle labels.
- `set-variable-node`: title + "var" / `""` fallbacks.
- `wait-node`: title + "0s" duration fallback.
- `end-node`: title + "hangup" disposition fallback.
- `enqueue-node`: title + "Queue" name fallback.
- `http-request-node`: title + "https://..." url placeholder
  (HTTP method `GET` left literal — it's a protocol token).
- `knowledge-search-node`: title + "input" query default + "query:"
  prefix label.
- `ai-classify-node`: title + 2 default categories ("Category 1",
  "Category 2") shown when none configured.
- `ai-generate-node`: title + "Generate..." prompt fallback.

`base-node.tsx` is a layout wrapper with no user-facing strings.

### Locales

Added under `admin.json` → `flows.*` (extends existing `flows.{title,
create, name, version, status, lastModified, publishedLabel, draft,
saveDraft, publish, ...}`):

- `flows.untitled`, `flows.nodes_header`, `flows.properties_header`,
  `flows.no_properties`, `flows.queue_id_placeholder`
- `flows.palette_groups.{standard, routing, integration, ai}`
- `flows.node_types.*` (11 keys)
- `flows.fields.*` (16 keys including the 2 variable-disambiguators)
- `flows.node_body.*` (16 keys for default placeholders, true/false
  handle labels, query prefix, etc.)

### Verification

Tests: 199/199 Vitest · 0 TS errors · prod build clean.

### Coverage

The 14 admin flow files (designer + list + toolbar + palette +
property-panel + 11 nodes) are now all translated. base-node
counts as scaffolding (no strings). Combined with prior phases,
admin coverage continues climbing.

This wraps the originally-planned Phase 4 i18n batch (4A → 4G).
The remaining ~10 untranslated admin files (bots, surveys,
reports, roles, routes-page, trunks-page, webhooks-page,
canned-responses, campaigns/campaign-detail) are smaller
follow-ups; their `entityType` callers will migrate as each
page is i18n'd.

---

## [1.13.12] — 2026-04-30 — i18n Coverage Phase 4G (confirm-delete-dialog + 9 callers)

**Translates the shared deletion dialog and migrates 9 already-i18n'd
callers to pass localized `entityType` props.** Until now those
callers were passing English nouns (e.g. `"rate card"`,
`"Caller ID Pool"`) into a hardcoded English template, producing
broken Spanglish like "Delete tarjeta de tarifa?" once the rest of
the page was translated. This phase closes that loop for the 9
callers whose containing pages are already localized; the remaining
~10 callers (bots, surveys, reports, etc.) will be migrated when
their respective pages are i18n'd in later phases.

### Refactored to `useTranslation`

**`src/core/ui/confirm-delete-dialog.tsx`** — sources all dialog
strings from `common.confirm_delete_dialog.*`. Title interpolates
the caller-provided `entityType`. Description uses split prefix /
suffix around the bolded entity name. The confirmation-word path
(used for high-stakes deletes like cluster force-drain) translates
the "Type X to confirm." instruction. Button label cycles through
`Wait {{seconds}}s...` → `Delete` → `Deleting...`.

### Migrated callers (9 files, 10 dialog instances)

- `src/agent/context/contact-info.tsx` — "Contact" →
  `agent.context.contact_entity_type`.
- `src/admin/billing/rate-cards-page.tsx` — "rate card" →
  `admin.billing.rate_cards.entity_label` (re-introduced after
  Phase 4A pruning, now with a real consumer).
- `src/admin/partner/partner-rate-cards-page.tsx` — "rate card" →
  `admin.partner.rate_cards.entity_type` (partner-specific so
  Spanish can read "tarjeta de tarifa de partner" vs. plain
  "tarjeta de tarifa").
- `src/admin/caller-id-pools/caller-id-pools-page.tsx` — "Caller
  ID Pool" → existing `admin.caller-id-pools.entity_type`.
- `src/admin/holiday-calendars/holiday-calendars-page.tsx` →
  existing `admin.holiday-calendars.entity_type`.
- `src/admin/dnc-lists/dnc-lists-page.tsx` → existing
  `admin.dnc-lists.entity_type`.
- `src/admin/tenants/tenants-page.tsx` — "tenant" →
  `admin.tenants.list.entity_type`.
- `src/admin/cluster/cluster-page.tsx` — TWO instances: regular
  remove (`admin.cluster.remove_entity`) and force-drain
  (`admin.cluster.force_drain_entity`, also keeps the literal
  `confirmationWord="FORCE"` typed-gate, untranslated by design).
- `src/admin/gdpr/gdpr-page.tsx` — TWO instances: contact-data
  (`admin.gdpr.purge.contact_entity_type`) and user-data
  (`admin.gdpr.purge.user_entity_type`).

### Locales

- `common.confirm_delete_dialog.{title, description_prefix,
description_suffix, type_to_confirm_prefix,
type_to_confirm_suffix, cancel, delete, deleting, wait_seconds}`
  added in 3 locales.
- New entity nouns: `agent.context.contact_entity_type`,
  `admin.billing.rate_cards.entity_label`,
  `admin.partner.rate_cards.entity_type`,
  `admin.tenants.list.entity_type`,
  `admin.gdpr.purge.contact_entity_type`,
  `admin.gdpr.purge.user_entity_type`.

### Test mocks

`tests/unit/core/ui/confirm-delete-dialog.test.tsx` — adds a
`react-i18next` mock with a small lookup table mapping the dialog's
9 keys back to their English values. This keeps existing
assertions (`expect(btn.textContent).toBe('Delete')` and
`/Wait/`) passing without coupling the test to internal key names.

### Verification

Tests: 199/199 Vitest · 0 TS errors · prod build clean.

### Coverage

`core/ui/confirm-delete-dialog` (1 file) is now translated;
9 callers migrated. The remaining ~10 untranslated callers will
be migrated as their respective pages get i18n'd (bots, surveys,
reports, roles, routes, trunks, webhooks, canned-responses,
campaigns/campaign-detail).

---

## [1.13.11] — 2026-04-29 — i18n Coverage Phase 4E-2 (DNC lists + GDPR)

**Closes the compliance surfaces.** DNC list management (CRUD +
detail with phone-add/check + CSV import wizard) and GDPR data
ops (export, contact/user purge with preview, retention policy
sheet, and purge log) — the screens compliance officers and DPO-
designate admins use daily.

### Refactored to `useTranslation`

**`src/admin/dnc-lists/dnc-lists-page.tsx`** — page header, Create
CTA, loading/empty/no-results, 4 column headers (Name/Scope/
Entries/Created), localized scope badge (Global/Campaign),
Create/Edit dialog (title, name + scope labels, scope options,
Cancel/Saving.../Update/Create).

**`src/admin/dnc-lists/dnc-list-detail.tsx`** — loading + not-
found states, Back button, scope_summary header with `{{scope}}`

- `{{count}}`, Import Numbers CTA, Add Number section + 2 input
  labels (phone/reason) + placeholders + Add button, Check Number
  section + button + result messages via `<Trans>` with `<strong>`
  component for `{{phone}}`, blocked-by-list suffix with `{{list}}`,
  not-blocked variant, Entries section + Importing.../Import CSV
  toggle, loading-entries, no-entries, 3 column headers, never
  expiry placeholder, Previous/`Page {{n}}`/Next pagination, remove
  ConfirmDialog (title/description/confirm).

**`src/admin/dnc-lists/dnc-import-wizard.tsx`** — dialog title,
3 step descriptions (upload/preview/result), drop hint + Browse
button, preview count `{{total}}/{{shown}}`, 2 column-mapping
labels + None option, imported count `{{count}}`, Back/Importing.../
Import/Done buttons.

**`src/admin/gdpr/gdpr-page.tsx`** — page header + description,
2 tab labels (By Contact / By User), Data Export card (heading,
contact-id label + placeholder, Exporting.../Export Data button,
summary heading + 5 lines with `{{count}}` interpolation +
Found/Not-found token, Download JSON), Data Purge card (heading,
2 warning paragraphs for contact vs user, contact-id/user-id
labels + placeholders, reason label + placeholder + length-
validation message, Purge Contact Data + Purge User Data buttons),
Preview button + heading + 4 preview-line labels, Purge Complete
result heading + Purge ID via `<Trans>` with mono `<span>` + per-
entity line.

**`src/admin/gdpr/purge-log-page.tsx`** — page header +
description, 7 column headers (Purge ID/Tenant ID/Subject/
Performed By/Reason/Entities Deleted/Purged At), filter labels
(Tenant ID + placeholder, From, To), Apply/Clear buttons, search
placeholder + no-results.

**`src/admin/gdpr/retention-policy-section.tsx`** — sheet title,
description split with embedded `<span>` for `{{tenantId}}`,
4 retention fields (label + description per entity type:
conversation/auth_event/audit/usage), Saving.../Save button,
days input placeholder + suffix. Refactored `RetentionFieldConfig`
to use `i18nKey: 'conversation' | 'auth_event' | 'audit' | 'usage'`
instead of hardcoded label/description strings.

### Locales

Added under `admin.json` (3 locales):

- `dnc-lists.*` (incl. `.detail.*` + `.import_wizard.*`)
- `gdpr.*` (incl. `.tabs.*`, `.export.*`, `.purge.*` shared
  between contact + user variants)
- `purge-log.*` (new top-level)
- `retention.policy.*` (extends existing `retention.{title, nav}`)

### Verification

Tests: 199/199 Vitest · 0 TS errors · prod build clean.

### Coverage

Admin section: 109/133 (82%) → 115/133 (86%).

This closes Phase 4E. Remaining: 4F (flows + 12 nodes — ~15
files) and 4G (`core/ui/confirm-delete-dialog` with caller
migration).

---

## [1.13.10] — 2026-04-29 — i18n Coverage Phase 4E-1 (webchat + cases + telephony admin)

**Closes 5 mid-tier admin features.** WebChat widget config, cases
CRUD, caller-ID pool management (list + detail), and holiday
calendar management (list + detail) — admin features used by
tenant managers configuring outbound dialing and customer
ticketing.

### Refactored to `useTranslation`

**`src/admin/webchat/webchat-page.tsx`** — page header + description,
Embed Snippet section heading + HTML badge + insertion instructions
(split prefix/suffix around `<code>`), Configuration section + 2
field labels (API URL, WebSocket URL).

**`src/admin/caller-id-pools/caller-id-pools-page.tsx`** — page
header + description, Create CTA, loading/empty/no-results, Name
column header, Create/Edit dialog (titles, name label, Cancel,
Saving.../Update/Create).

**`src/admin/caller-id-pools/caller-id-pool-detail.tsx`** — loading
state, not-found state, Back button, page description, Add Entry
section + 2 input labels, Adding.../Add button, Entries section
title with `{{count}}`, no-entries empty state, 3 column headers
(Phone Number, Area Code, Active), aria-label for Active switch.

**`src/admin/holiday-calendars/holiday-calendars-page.tsx`** — page
header + description, Create CTA, loading/empty/no-results, Name
column header, Create/Edit dialog (titles, name label, Cancel,
Saving.../Update/Create).

**`src/admin/holiday-calendars/holiday-calendar-detail.tsx`** —
loading/not-found states, Back button, page description, Add
Holiday section + 4 input labels (Name + placeholder, Date,
Allowed Start/End), Adding.../Add Holiday button, Holidays
section title with `{{count}}`, no-holidays empty, 4 column
headers.

**`src/admin/cases/cases-page.tsx`** — page header, Create CTA,
loading/empty/no-results, 6 column headers (Case #, Subject,
Priority, Status, Conversations, Created), localized priority
(Low/Normal/High/Urgent) + status (Open/Pending/Resolved/Closed)
labels in cells AND select options, Create/Edit case sheet (title
with `{{number}}` interpolation when editing, Subject + placeholder,
Priority + Status selects, Contact label + Change button + search
placeholder + min-chars hint, Assigned Agent label + Unassigned
option, Create/Update submit). `contactDisplayName` helper now
takes a fallback string parameter so the unnamed-contact label
stays translatable.

### Locales

Added top-level under `admin.json` (3 locales):

- `webchat.*`
- `caller-id-pools.*` (incl. `.detail.*` sub-section)
- `holiday-calendars.*` (incl. `.detail.*` sub-section)
- `cases.*` (incl. `.priority.*`, `.status.*`, `.form.*`)

### Verification

Tests: 199/199 Vitest · 0 TS errors · prod build clean.

### Coverage

Admin section: 104/133 (78%) → 109/133 (82%).

`entityType="Caller ID Pool"` / `"Holiday Calendar"` props on
ConfirmDeleteDialog left untranslated (interpolate into the
dialog's hardcoded English template — addressed when the dialog
itself is translated).

---

## [1.13.9] — 2026-04-29 — i18n Coverage Phase 4D (campaigns wizard + callbacks)

**Closes the campaigns wizard.** The 5-step campaign creation wizard
(Basic / Dialing / Schedule / Compliance / Contacts) is the most
visible long-form UX in admin — partner managers and tenant admins
walk through it whenever they spin up a new outbound campaign.
Plus the callbacks tab on campaign detail.

### Refactored to `useTranslation`

**`src/admin/campaigns/steps/basic-step.tsx`** — 4 input labels +
4 placeholders (Campaign Name, Description, Queue, Agent Team).

**`src/admin/campaigns/steps/dialing-step.tsx`** — Mode + Pacing
fieldset legends, 5 dialing-mode option labels + descriptions
(Preview/Progressive/Predictive/Power/Agentless), 3 pacing-strategy
option labels + descriptions (Fixed/Adaptive/Time-Based), Use
Global Defaults switch label + help, 3 global-readonly field
labels (Max Global Channels, Ring Timeout, Max Concurrent
Campaigns), 3 custom-pacing field labels (Lines per Agent, Target
Wait, Max Channels), Caller ID Pool label + help + select
placeholder + None option. Removed local `DIALING_MODES` /
`PACING_STRATEGIES` arrays-of-objects in favor of t-keyed lookups
on bare value arrays.

**`src/admin/campaigns/steps/schedule-step.tsx`** — Calling
Windows label, "to" connector, Timezone label, Start/End Date
labels, Holiday Calendar label + help + select placeholder + None
option, Manual Holiday Exclusions label + Add button.

**`src/admin/campaigns/steps/compliance-step.tsx`** — DNC List
label + help + select placeholder + None option + plural entry
count badge, 3 attempt-limit field labels (Max Attempts, Retry
Interval, Time Between Attempts), Compliance Rule Summary label

- placeholder.

**`src/admin/campaigns/steps/contacts-step.tsx`** — Upload Contact
List label, drop hint, Select File button, validation report
(File processed: {{name}}, plural counts for loaded/skipped/
duplicates/total_rows), Column Mapping label + skip option,
Preview header with `{{count}}` plural, +N more columns header,
empty cell placeholder, Upload Different File button.

**`src/admin/campaigns/callbacks-tab.tsx`** — Loading state,
Pending Callbacks heading, Schedule Callback CTA + dialog title,
empty state, contact label with `{{id}}` interpolation, 4 input
labels (Phone Number, Contact ID, Scheduled Time, Agent ID),
phone/agent placeholders, Cancel + Scheduling…/Schedule footer.

### Locales

Added under `admin.json` → `campaigns.{basic_step, dialing_step,
schedule_step, compliance_step, contacts_step, callbacks}`
(3 locales). Plural forms used for `compliance_step.dnc_entries`
and `contacts_step.preview_label`.

### Verification

Tests: 199/199 Vitest · 0 TS errors · prod build clean.

### Coverage

Admin section: 98/133 (74%) → 104/133 (78%).

---

## [1.13.8] — 2026-04-29 — i18n Coverage Phase 4C-2 (admin forms)

**Closes the 5 admin CRUD form sheets.** Webhooks, trunks, routes,
endpoint profiles, and dialer settings — the configuration entry
points platform admins use to provision the platform's plumbing.
Reuses existing `trunks.*`, `routes.*`, `realtime.*` field labels
from prior phases; new `*.form.*` sub-sections add only the
form-specific overrides (titles, descriptions, placeholders,
submit copy).

### Refactored to `useTranslation`

**`src/admin/webhooks/webhook-form.tsx`** — sheet title (create vs
edit), description, Name + placeholder, Endpoint URL + placeholder,
Active switch label (edit only), Event types group (label + error
fallback + loading state), submit button (Create/Save), Webhook
secret post-create dialog (title, description, HMAC warning, Done
button).

**`src/admin/trunks/trunk-form.tsx`** — sheet title (create vs
edit) + description, Name + placeholder, Display Name +
placeholder, Type label (reuses `trunks.type`) + select-type
placeholder, Max Channels label, Active switch label, submit
(Add/Save).

**`src/admin/routes/route-form.tsx`** — sheet title + description,
6 input labels (reuses `routes.{priority,pattern,patternType,
trunk}`), select-type/select-trunk/no-overflow/dial-prefix-optional
placeholders, submit (Add/Save).

**`src/admin/realtime/profile-form.tsx`** — sheet title + 9 input
labels (Name + placeholder, Type with Agent/Trunk options,
Transport, Codecs, Max Contacts, Context, Qualify Frequency,
WebRTC switch, Direct Media switch), submit (Add/Save).

**`src/admin/dialer-settings/dialer-settings-page.tsx`** — page
header (title + description), loading state, 4 section headings
(Capacity / Timing / Jitter / Blend Mode), 8 input field labels,
jitter help text, blend-mode label + help + aria, save button
(Saving…/Save Settings).

### Locales

Added under `admin.json` (3 locales):

- `webhooks.form.*` (new sub-section under existing `webhooks.*`)
- `trunks.form.*` (new sub-section)
- `routes.form.*` (new sub-section)
- `realtime.form.*` (new sub-section under realtime added in 4C-1)
- `dialer-settings.*` (new top-level, kebab-case to match URL)

### Verification

Tests: 199/199 Vitest · 0 TS errors · prod build clean.

### Coverage

Admin section: 93/133 (70%) → 98/133 (74%).

This wraps Phase 4C — all admin ops dashboards + forms now
i18n-ready. Next batches: 4D (campaigns/cases/holidays/dnc/
caller-id-pools/webchat/gdpr — ~14 files), 4E (flows + 12 nodes —
~15 files), 4F (`core/ui/confirm-delete-dialog` with caller
migration).

---

## [1.13.7] — 2026-04-29 — i18n Coverage Phase 4C-1 (admin ops dashboards)

**Closes the platform-admin operations surfaces.** Tenants, cluster,
system diagnostics, and endpoint profiles are the screens platform
operators (not partners) use to provision and observe the platform —
extracting hardcoded copy here unblocks Spanish/Portuguese rollouts
for the platform-admin role.

### Refactored to `useTranslation`

**`src/admin/tenants/tenants-page.tsx`** — page header, New CTA,
loading state, empty state, 5 column headers (ID/Name/Status/Max
Channels/Max Campaigns), 4 row-action tooltips (Retention, Manage
Billing, Suspend, Activate), Create sheet (title, description,
Tenant ID + placeholder, Name + placeholder, Max channels, Max
campaigns, Submit), Suspend confirm dialog (title + split
prefix/suffix description with embedded tenant name), Edit dialog
(title, 4 input labels, status select with 3 options, Cancel,
Saving…/Update).

**`src/admin/cluster/cluster-page.tsx`** — page header, Add Node
CTA, 4 SummaryCard titles (Nodes, Capacity, Agents, Instances) +
healthy count + capacity-of-max subtitles, search placeholder, no
nodes state, 6 column headers (Node ID/State/Max Capacity/Weight/
Tier/Asterisk + N/A fallback), 5 row dropdown actions (Edit, Drain,
Cancel Drain, Force Drain, Remove), Active Drains section title +
plural calls remaining/completed/force-disconnected + Cancel/Force
buttons, Platform Instances section title + empty state +
last-seen/channels/owned-nodes labels, Add Node sheet (title,
description, 8 input labels + 2 placeholders, submit), Edit Node
sheet (title with `{{nodeId}}` interpolation, 3 input labels,
submit), Drain Node dialog (title, prefix/suffix description with
embedded `{{nodeId}}`, grace period label, Cancel/Submit).

**`src/admin/system/diagnostics-page.tsx`** — page header, loading
state, 4 status pill labels (connected/error/warning/unknown), 3
StatusCard titles (Platform/License/Cluster), 9 field labels
across cards (Version, Tenant, Setup, Status, Max Nodes, Features,
Nodes, Total Channels, Total Agents) + Complete/Pending badge +
N/A fallback + Manage cluster link + auto-refresh footer.

**`src/admin/realtime/realtime-page.tsx`** — page header (title +
description), Seed Defaults + Create Profile CTAs, loading state,
empty state, search placeholder, no-results message, 6 column
headers (Name/Type/Default/Transport/Codecs/WebRTC) + Default
badge, Delete confirm dialog (title, description with `{{name}}`
interpolation, Confirm).

### Locales

Added under `admin.json` (3 locales):

- `tenants.list.*` (new sub-section under existing `tenants.{detail,
settings}` block)
- `cluster.*` (new top-level — distinct from existing
  `cluster-nodes.detail` for the node-detail drawer)
- `system.diagnostics.*` (new sub-section under existing `system.*`
  block)
- `realtime.*` (new top-level)

Plural forms (`_one`/`_other`) used for cluster `drains.remaining`.

### Verification

Tests: 199/199 Vitest · 0 TS errors · prod build clean.

### Coverage

Admin section: 89/133 (67%) → 93/133 (70%).

`entityType="tenant"` / `"node"` / `"force drain on node"` props
on `ConfirmDeleteDialog` left untranslated — they interpolate into
the dialog's hardcoded English `Delete {{entityType}}?` template,
which will be addressed when `core/ui/confirm-delete-dialog`
itself is translated (deferred phase).

---

## [1.13.6] — 2026-04-29 — i18n Coverage Phase 4B (partner portal)

**Closes the partner portal CRUD surfaces.** The 4 partner pages
(customers, rate cards + form, settings) are how partner managers
provision and price their downstream tenants — extracting hardcoded
copy here unblocks Spanish/Portuguese partner deployments.

### Refactored to `useTranslation`

**`src/admin/partner/`**

- `customers-page.tsx` — page header, Add customer CTA, 5 column
  headers (Name, Tenant ID, Status, Plan, Created), search
  placeholder, Create Customer dialog (full: title, description,
  Tenant ID + placeholder, Display name + placeholder, Plan,
  Template + None option, Cancel/Creating…/Create), Edit Customer
  sheet (title, description, Name, Max channels/campaigns + shared
  "Leave empty to keep current" placeholder, Cancel/Saving…/Save).
- `partner-rate-cards-page.tsx` — page header, New CTA, search
  placeholder. Column headers + Default badge + plural entries cell
  reuse `billing.rate_cards.*` keys (identical copy).
- `partner-rate-card-form.tsx` — sheet titles reuse
  `billing.rate_cards.form.{create_title,edit_title}`; descriptions
  and name placeholder are partner-specific (partner pricing /
  Standard partner pricing). All other form labels (Name, Currency,
  Effective from/to, Default rate card, Rate entries, Add rate,
  Rate #, Unit price, Included qty, Select usage type, Create/Save)
  reuse `billing.rate_cards.form.*` to avoid duplication.
- `partner-settings-page.tsx` — page header, Edit settings CTA,
  loading state, Operational settings heading, 3 Field labels
  (Platform name, Default timezone, Default language), platform-
  managed-by-admin note, Edit dialog (title/description, 3 input
  labels with locale-aware tz/lang placeholders, Cancel/Saving…/
  Save).

### Locales

Added under `admin.json` → `partner.{customers, rate_cards, settings}`
(3 locales: es-419, en-US, pt-BR).

`partner.rate_cards.form.{create_description, edit_description,
name_placeholder}` are intentionally narrow — only partner-specific
overrides; other rate-card form keys are shared with billing.

### Verification

Tests: 199/199 Vitest · 0 TS errors · prod build clean.

### Coverage

Admin section: 85/133 (64%) → 89/133 (67%).

---

## [1.13.5] — 2026-04-29 — i18n Coverage Phase 4A (admin shared + billing)

**Closes the billing surface and shared admin building blocks.** Rate
cards, invoices, quotas, and usage are the screens billing operators
and tenant admins use daily; the admin shared components (data-table,
confirm-dialog, contact-search-panel, placeholder-page) propagate
translated copy across every CRUD surface that consumes them.

### Refactored to `useTranslation`

**`src/admin/shared/`**

- `placeholder-page.tsx` — `Pending implementation` body label.
- `data-table.tsx` — search placeholder default, no-results default,
  pagination footer (`Page X of Y`, Previous, Next). Default props for
  `searchPlaceholder` / `noResultsMessage` are now derived from i18n
  when the caller omits them, preserving call-site overrides.
- `confirm-dialog.tsx` — Cancel and Confirm button defaults; caller
  may still override `confirmLabel`.
- `contact-search-panel.tsx` — search placeholder, searching/empty
  states, min-chars hint, Unknown name fallback.

**`src/admin/billing/`**

- `rate-cards-page.tsx` — page header title/description, New rate
  card CTA, table column headers (Name, Currency, Default, Effective
  from/to, Rates), `{count} entries` plural cell, search placeholder,
  Default badge, no-tenant message via `<Trans>` (Tenants page link).
- `rate-card-form.tsx` — sheet title/description (create vs edit),
  form labels (Name, Currency, Effective from/to, Default rate card),
  rate-entries list (Rate #, Add rate, no-entries hint, Unit price,
  Included qty, Select usage type), submit button label.
- `invoices-page.tsx` — page header, Generate invoice CTA, table
  column headers (Invoice, Period, Total, Status, Generated), search
  placeholder, no-tenant message, Generate dialog (title, description,
  Period start/end, Cancel, Generating…/Generate), Invoice detail
  sheet (Subtotal, Tax, Total, Issued/Due dates, Line items + per-row
  `{type} · {qty} units @ {price}` summary).
- `quotas-page.tsx` — page header, Edit quotas CTA, dunning banner
  (Account overdue, `{count} day(s) overdue`, overdue amount, View
  Invoice), no-quota empty state, Enforcement label, all 6 QuotaRow
  labels, edit dialog title/description, all 7 input labels, save
  button (Saving…/Save), no-tenant message via `<Trans>`.
- `usage-page.tsx` — page header, filter labels (From, Until, Type,
  All types), Usage by type chart heading, summary cards `{count}
records` plural, Detailed records heading, search placeholder, all
  6 table column headers (Time, Type, Quantity, Unit, Channel,
  Reference), no-tenant message via `<Trans>`.

### Locales

Added under `admin.json` (3 locales: es-419, en-US, pt-BR):

- `shared.{placeholder_pending, data_table.*, confirm_dialog.*,
contact_search.*}`
- `billing.{select_tenant_*_prefix/suffix, tenants_link, rate_cards.*,
invoices.*, quotas.*, usage.*}`

Plural forms (`_one` / `_other`) used for `entries_count`,
`records_count`, and dunning `days`.

### Test mocks

`tests/unit/admin/partner/revenue-{chart,csv}.test.tsx` —
`react-i18next` mock now interpolates `{{key}}` placeholders when
the second argument is an object (was previously treating it as a
default-string fallback). Required because these tests render
`PartnerRevenuePage` → `DataTable`, which now uses interpolation for
`Page {{current}} of {{total}}`. Also added a `Trans` stub.

### Verification

Tests: 199/199 Vitest · 0 TS errors · prod build clean · lint:
167 pre-existing errors, no new errors introduced.

### Coverage

Admin section: 76/133 (57%) → 85/133 (64%).

Skipped (no user-facing strings): `page-header.tsx`, `empty-state.tsx`
(both accept all text via props).

Deferred to a follow-up phase: `core/ui/confirm-delete-dialog.tsx` —
shared dialog used by every CRUD delete; needs coordinated update of
all callers and a `common`-namespace keyset.

---

## [1.13.4] — 2026-04-28 — i18n Coverage Phase 3 (analytics + operations)

**Closes the highest-traffic supervisor surfaces.** The wallboard,
digital monitor, and analytics dashboards are the screens supervisors
and managers spend the most time on. Phase 3 extracts hardcoded strings
across the analytics dashboard, agent intervals, CDR transcript, and
operations digital-monitor + wallboard live states.

### Refactored to `useTranslation`

**`src/analytics/`**

- `agents/agent-intervals-page.tsx` — page title (`Agent Intervals`),
  table headers (Agent, Interval, Handled, AHT, Occupancy, RNA,
  Transfers), empty state, loading state.
- `dashboard/overlay-chart.tsx` — `volumeLabel` / `slaLabel` /
  `emptyLabel` props now fall back to translated `dashboard.volume_label`
  / `dashboard.sla_label` / `dashboard.no_data` instead of hardcoded
  English defaults.
- `dashboard/current-interval-card.tsx` — title + 4 metric labels
  (Offered, Answered, SLA, AHT).
- `dashboard/bot-analytics-card.tsx` — card title (`Bot Performance`),
  4 KPI labels, 3 progress-bar tooltip prefixes, 3 legend labels.
- `dashboard/heatmap.tsx` — `dayLabels` prop now defaults to translated
  `dashboard.day_*` keys; `emptyLabel` falls back to `dashboard.no_data`.
- `cdr/synced-transcript.tsx` — speaker badges (Agent / Caller).

**`src/operations/`**

- `monitor/digital-conversation-detail.tsx` — Takeover / Close buttons,
  empty state ("No messages yet"), Coaching Note label + placeholder,
  Takeover dialog title + description, Close dialog title + description.
- `monitor/digital-monitor-tab.tsx` — empty list message, "Select a
  conversation to monitor" instruction.
- `wallboard/wallboard-page.tsx` — empty state, "Live Queue States"
  heading, plus 4 inline labels (Available, On Call, Paused, Wrap-Up)
  on each live-state card.

### Skipped (no user strings)

- `analytics/dashboard/kpi-card.tsx`, `trend-chart.tsx` — pure
  prop-renderers / composition.
- `analytics/cdr/waveform-player.tsx`, `audio-player.tsx` — only
  numeric speed selectors and timer formatting.
- `analytics/qa/score-gauge.tsx` — pure numeric data display.
- `operations/monitor/session-card.tsx` — pure data render.

### Added translation keys

**`analytics.json`** (3 locales):

- `agent_intervals.{title,col_agent,col_interval,col_handled,col_aht,col_occupancy,col_rna,col_transfers,empty}`
- `current_interval.{title,offered,answered,sla,aht}`
- `bot_analytics.{title,conversations,resolution,handoff,avg_turns,resolved_prefix,handed_off_prefix,failed_prefix,resolved_label,handoff_label,failed_label}`
- `transcript.{agent,caller}`

**`operations.json`** (3 locales):

- `monitor.{no_digital_sessions,select_to_monitor,no_messages_yet,takeover,close,coaching_note_label,coaching_note_placeholder,takeover_dialog_title,takeover_dialog_desc,close_dialog_title,close_dialog_desc}`
- `wallboard.{on_call,paused,live_queue_states,empty}`

### Tests

- 199/199 Vitest unchanged · 0 TS errors · 42 test files.

### Coverage check

analytics/ moved from 12/24 (50 %) to **18/24 (75 %)**; operations/
moved from 10/14 (71 %) to **13/14 (93 %)**. The remaining 6 files
across both areas are pure data-display / composition with no user
strings. Repo-wide: **153/267 ≈ 57 %** (was 144/267 ≈ 54 %).
Visibility-weighted gain is again significantly larger because the
wallboard + digital monitor are the supervisor's daily home screens.

---

## [1.13.3] — 2026-04-28 — i18n Coverage Phase 2 (agent workspace)

**Closes the agent workspace gap.** The agent UI is the highest-traffic
surface in production tenants — every conversation touches it. Phase 2
extracts the remaining hardcoded strings so toggling to `en-US` /
`pt-BR` produces a fully-translated experience for the agent role,
including date-fns relative time in the user's locale.

### Refactored to `useTranslation`

**`src/agent/conversation/`**

- `reply-composer.tsx` — `Write your reply…` placeholder, attach-file
  tooltip + aria-label, send tooltip + aria-label, `Ctrl+Enter` shortcut
  hint, attachment remove `aria-label` with `{{name}}` interpolation.
- `canned-responses.tsx` — search placeholder, search hint
  ("Start typing…"), loading state, empty state.
- `message-bubble.tsx` — image `alt` fallback, file fallback, plus
  `formatTimestamp` now uses the active i18next language for
  `date-fns` (was hardcoded `'h:mm a'` / `'MMM d, h:mm a'`; now `'p'` /
  `'PP p'` with the locale).

**`src/agent/inbox/`**

- `new-conversation-dialog.tsx` — title, contact label, search
  placeholder, change button, channel label, initial-message label +
  placeholder, submit button, "Unnamed contact" fallback.
- `inbox-item.tsx` — `formatDistanceToNow` now uses the active
  i18next-resolved `date-fns` locale.
- `agent-status-selector.tsx` — replaced the `label` field on each
  `AGENT_STATUSES` entry with a `labelKey` (`agent_status.*`), so all 8
  states (Available, Busy, Break, Lunch, Training, DND, ACW, Offline)
  translate.

### Skipped (no user strings)

- `message-thread.tsx` — pure composition.
- `system-event.tsx` — message text comes from backend data; only the
  icon is selected client-side.
- `sentiment-gauge.tsx` — speaker / label come from backend AI output.

### Added translation keys (under `agent.json`, all 3 locales)

- `composer.{attach_file,send,send_shortcut,remove_attachment}` (the
  last with `{{name}}` interpolation).
- `messages.{image_alt,file_fallback}`.
- `new_conversation.{title,contact,channel,initial_message,message_placeholder,search_placeholder,change,submit,unnamed_contact}`.
- `agent_status.{available,busy,on_break,lunch,training,dnd,acw,offline}`.
- `canned.{search_hint,loading}` (alongside existing
  `canned.search_placeholder` and `canned.no_results`).

### Tests

- 199/199 Vitest unchanged · 0 TS errors · 42 test files · prod build
  703 ms.

### Coverage check

agent/ moved from 15/24 (62 %) to **21/24 (88 %)**. The remaining 3
files (`message-thread`, `system-event`, `sentiment-gauge`) have no
user-facing strings — only data render and composition — so they are
effectively complete. Combined repo-wide coverage:
**144/267 ≈ 54 %** (was 138/267 ≈ 52 %); visibility-weighted gain is
again significantly larger because the agent workspace is the
highest-frequency surface for active users.

---

## [1.13.2] — 2026-04-28 — i18n Coverage Phase 1 (shell + pages + auth)

**Direct follow-up to 1.13.1.** Closes the highest-visibility part of the
i18n coverage gap documented in
`docs/research/i18n-coverage-gap-2026-04-28.md`. Switching to `en-US` or
`pt-BR` now produces a fully-translated experience across the parts of
the app every user touches on every session: the notification drawer
(seen on every page via the bell badge), the unauthorized error page
(rendered on RBAC failure), the agent workspace shell (visible to every
agent on every conversation), and the impersonation banner (visible to
support staff acting on tenant context).

### Refactored to `useTranslation`

- `src/shell/notification-bell.tsx` — accessible label
  (`notifications.aria_label_with_count` with `count` interpolation).
- `src/shell/notification-drawer.tsx` — sheet title, "Mark all read",
  "Loading…", "No notifications", "Load more", and the 5 category tabs
  (All, Operational, System, Security, Billing) keyed under
  `notifications.category.*`. Replaced the duplicated `CATEGORIES`
  array with a slim `CATEGORY_VALUES` list since labels now come from
  the translation table.
- `src/shell/notification-item.tsx` — `formatDistanceToNow` now uses the
  active i18next language to render `date-fns` relative time in the
  user's locale (e.g., "hace 5 minutos" / "5 minutes ago" /
  "há 5 minutos").
- `src/pages/unauthorized.tsx` — 403 title, description, "Go Home"
  button (`errors.*`).
- `src/pages/agent/agent-layout.tsx` — context-panel toggle `title`
  attribute.
- `src/pages/agent/conversation-view.tsx` — empty-state "Select a
  conversation".
- `src/core/auth/impersonation-banner.tsx` — "Operating as", "Read-Only"
  badge, "End Impersonation" button.

### Added translation keys

Under `common.json` for all 3 locales:

- `notifications.{title,aria_label,aria_label_with_count,mark_all_read,load_more,loading,empty,category.*}`
- `errors.{unauthorized_title,unauthorized_description,go_home}`
- `agent_layout.{toggle_context,select_conversation}`
- `impersonation.{operating_as,read_only,end}`

### Out of scope (still hardcoded — follow-up)

The remaining 8 files in the original Phase-1 list are pure
composition / routing wrappers with no user-visible strings
(`app-shell.tsx`, `rail-icon.tsx` — receives label as prop,
`admin-layout.tsx`, `operations-layout.tsx`, `analytics-layout.tsx`,
`auth-guard.tsx`, `permission-guard.tsx`, `role-guard.tsx`). They are
counted in the coverage gap purely on the `useTranslation` import
heuristic; no functional translation work is needed there.

### Tests

- 199/199 Vitest unchanged · 0 TS errors · 42 test files · prod build
  717 ms. No new test files; existing tests cover the refactored code
  (the `notification-item.test.tsx` already mocks `react-i18next`).

### Coverage check

7 files moved from "hardcoded" to "wired"; 138/267 `.tsx` files
(≈52 %) now use `useTranslation` (was 131/267 ≈ 49 %). The
visibility-weighted improvement is significantly larger than the 3-pp
raw-count gain, because the touched files are present on every page
view (notification bell + impersonation banner) or on the highest-
traffic surface (agent workspace).

---

## [1.13.1] — 2026-04-28 — Language Switcher + i18n Persistence

**First user-facing i18n feature.** Brings the existing translation
infrastructure (15 JSON bundles, 131 components already wired with
`useTranslation`) within reach of end users, who previously had no way
to change away from the default `es-419`.

### Added

- `i18next-browser-languagedetector` integrated into the i18n init
  (`src/core/i18n/i18n.ts`). Detection order: `localStorage` →
  `navigator` → `htmlTag`. Persisted in `localStorage` under the key
  `asterisk.lang`.
- `LanguageSwitcher` component (`src/core/i18n/language-switcher.tsx`)
  with two variants:
  - `icon` — globe icon button (used in unauthenticated screens).
  - `inline` — short-code chip with globe icon (default).
- Login page (`src/core/auth/login-page.tsx`) — language switcher
  pinned to top-right corner so users can pick their language before
  authenticating.
- User menu (`src/shell/user-menu.tsx`) — language sub-menu added next
  to the existing theme sub-menu, with check-mark indicating the active
  language.
- Translation keys for the switcher in all three locales (`common.json`):
  `language.label`, `language.es-419`, `language.en-US`,
  `language.pt-BR`, plus `theme.label` for symmetry with the new sub-menu.
- 6 Vitest unit tests covering: inline/icon variants, default variant,
  unknown-language fallback, prefix-match resolution, and click-to-switch.

### Exported

- `SUPPORTED_LANGUAGES` and `SupportedLanguage` type from
  `@/core/i18n/i18n` so the user menu (and any future consumer) can
  iterate the canonical list without duplication.
- `LANGUAGE_STORAGE_KEY` (`asterisk.lang`) for tooling that needs to
  read or clear the persisted choice.

### Tests

- 199/199 Vitest (was 193/193) · 0 TS errors · 42 test files (was 41).

### Known coverage gap

136 of 267 `.tsx` files (≈51 %) still hold hardcoded strings (default
`es-419`). That gap is now visible — switching to English or Portuguese
will only translate the ≈49 % of components already wired. A follow-up
plan (`docs/research/i18n-coverage-gap-2026-04-28.md`) catalogues the
gap by domain so subsequent work can extract strings incrementally
without blocking this slice.

---

## [1.13.0] — 2026-04-27 — Track Platform 1.14.0 "AHH Auth Hotpath Hardening"

**Cosmetic version bump only — no source change.** Coordinated with the
Platform-side AHH (Auth Hotpath Hardening) train shipped 2026-04-27 as
`Verbara.Platform 1.14.0`. AHH lifts the `POST /auth/login` knee from
~75 req/s → ~220 req/s single-replica (~880 req/s 4-replica aggregate
projected) via:

1. Hot-read caching (`CachedTenantAuthConfigStore` + `CachedUserStore`)
   with cross-replica Redis pubsub invalidation.
2. Write-path deferral via `AuthWriteQueue` (`LastLoginAt`, lockout
   reset, success-path `AuthEvent` move off the request critical path;
   failure-path audit logging stays synchronous).
3. JWT rotation pool wire-up + RS256-aware `JwtKeyEntry` schema +
   `RedisJwtKeyStore` CAS upsert + multi-replica startup gate.
4. Argon2id password migration (OWASP-2025 floor m=19 MiB, t=2, p=1)
   with on-login transparent rehash from legacy BCrypt12.
5. Horizontal scaling baseline + operations runbook + 5 ADRs (0010-0014).

The login API contract is unchanged — token shape, refresh-token
semantics, MFA challenge flow, lockout responses all preserve verbatim
behavior. The Web UI is byte-identical to 1.12.0 builds; only `package.json`
moves to keep the version-track convention with the Platform release.

### Changed

- **Bump to track Platform 1.14.0:** `package.json` version 1.12.0 → 1.13.0.

### Tests

- 193/193 Vitest unchanged · 0 TS errors · 41 test files.

---

## [1.12.0] — 2026-04-26 — R5.4 "Production Validation"

**Final release of the R5 Production Readiness Release Train.** Coordinated
ship with **Pro 1.15.0-pro** + **Platform 1.13.0**. No frontend feature
changes — Web 1.12.0 bump is exclusively to track the Platform 1.13.0
contract (Pro NU1902 fix + JWT rotation infrastructure + suspend reason
payload + IAgentTenantResolver required-by-default).

### Changed

- **Bump to track Platform 1.13.0:** `package.json` version 1.11.0 → 1.12.0.

### Tests

- 193/193 Vitest unchanged · 0 TS errors · 41 test files.

### R5 train acceptance

R5.1 (1.9.0) + R5.2 (1.10.0) + R5.3 (1.11.0) + R5.4 (1.12.0) — **R5 Production
Readiness Release Train COMPLETE**. R4 Track A previously declared COMPLETE
in R5.3.
