# Motion and onboarding Implementation Plan

> Steps use checkbox (`- [ ]`) syntax for tracking. One PR per piece: A ([#106](https://github.com/Devansh217/family-tax-harvesting/issues/106)), B ([#107](https://github.com/Devansh217/family-tax-harvesting/issues/107)), C ([#108](https://github.com/Devansh217/family-tax-harvesting/issues/108)). B and C start once A is merged, and can run in parallel.

**Goal:** Smooth, calm motion across the app, a "start with you" onboarding, clear import feedback, and a rewarding but honest savings moment on the Plan.

**Architecture:** One new dependency, `motion`. A first-load shell (`LazyMotion`, `MotionConfig`, the `m` component) and an async features chunk (`domMax`). Every shared value (springs, the house curve, durations, `buzz()`, the figure-changed cue) lives in `ui/motion.ts` or `ui/Figure.tsx`. Screens use `m.*` elements; nothing animates until the features chunk arrives, and elements render at their final state until then. No engine change.

**Tech stack:** TypeScript, React 18.3, Vite, Vitest, Playwright smoke, `motion@14.14.0` (pinned).

**Spec:** `docs/superpowers/specs/2026-11-30-motion-and-onboarding-design.md` (signed off 2 Dec 2026, PR #98). Its "Rules every piece keeps" are binding on every task here.

## Global constraints

- `motion` pinned to the exact version `14.14.0` (released 13 Nov 2026; peer `react ^18 || ^19`). The PR gives the reasons (GUARDRAILS §7).
- Bundle baseline (2 Dec, `vite build` on `main`): `index` 158.91 KB gzip, Import 27.13, Simulate 2.89, Admin 2.14, CSS 4.42. Budget: first-load script at most +8 KB gzip; features chunk at most 30 KB gzip. Each PR reports before and after per chunk.
- Reduced motion means instant, with the same text and figures. `MotionConfig reducedMotion="user"` only drops transform and layout animations, so every opacity transition also reads `useReducedMotion()` and uses duration 0.
- Smoke tests run with `reducedMotion: 'reduce'` (Playwright `use`), so motion never makes them flaky (GUARDRAILS §8).
- Springs only in `ui/motion.ts`; the house curve `cubic-bezier(.16,1,.3,1)` is the one easing for fades and fills.
- No new saved fields in piece A. Piece B adds one (`noFiles`), with a migration test.

## Review focus

- **Nothing waits on motion** (rule 7): `popLayout`, never `mode="wait"`; the Suspense fallback is hidden for 200 ms, not delayed.
- **Focus** moves to the new screen's `h1` after a route change, never on first load.
- **Viewing mode** wraps `toast`: the action slot must pass through `viewedContext` unchanged.
- **Onboarding trigger** never shows for the sample family, for a family with a second member, or once a file is imported.

---

## Piece A: motion foundation and onboarding (#106, branch `motion-foundation`)

### What the build of piece A changed from this plan

- **A3 spike:** a shared `layoutId` does not survive the `hashchange` scroll to the top: a card below the fold flies in from off screen. The build uses a viewport FLIP instead (`ui/expand.ts`): the tapped avatar's screen position is kept, and the Member header avatar plays from it over 340 ms on the house curve (Web Animations, no extra script). Raised on #106.
- **A5:** the live sentence goes through one app-wide `#announcer` region, not a span inside each figure, so it doesn't change heading names.
- **A7:** `readyToContinue` became `whatIsMissing`, which returns the first thing that stops Continue (or null) and is also the hint. Onboarding comes back after a reload while a card is incomplete, so no one lands on Home with an unnamed member.
- **Toast:** one element for every toast; a new toast replaces the text in place, so two never show at once.
- **Bundle:** over budget. First load +20.6 KB gzip (budget 8): the `m` component's core alone is that size. Features chunk 36.8 KB with `domMax` (budget 30); `domAnimation` would make it 20.1 KB but drops the layout slides. The founder chose to keep `domMax` (2 Dec 2026): the chunk loads after first paint, and the slides keep cards from jumping.

### Task A1: Install and the shell

**Files:** `package.json`, `package-lock.json`, new `src/ui/motion.ts`, new `src/ui/motionFeatures.ts`, `src/ui/App.tsx`, `playwright.config.ts`.

- [ ] `npm install --save-exact motion@14.14.0`.
- [ ] `motionFeatures.ts`: `export { domMax as default } from 'motion/react'` (its own chunk).
- [ ] `motion.ts`: `EASE` (house curve), `DUR` (`fast` 0.1, `out` 0.12, `in` 0.16, `toast` 0.2, `fill` 0.45), `SPRING.snappy` (about 420/30), `SPRING.soft` (about 220/26), `loadFeatures = () => import('./motionFeatures').then((m) => m.default)`, `buzz(ms = 10)` (guarded `navigator.vibrate`, off under reduced motion), and `useInstant()` (true under reduced motion).
- [ ] `App.tsx`: wrap the shell in `<LazyMotion features={loadFeatures} strict><MotionConfig reducedMotion="user">`.
- [ ] Playwright `use: { reducedMotion: 'reduce' }`.
- [ ] Build and record the bundle numbers.

### Task A2: Screen transitions and focus

**Files:** `src/ui/App.tsx`.

- [ ] Wrap the routed screen in `<AnimatePresence mode="popLayout" initial={false}>` with an `m.div` keyed by route: exit opacity 0 over 120 ms; enter from opacity 0, y 8 to 1, 0 over 160 ms on the house curve; instant under reduced motion. The `Suspense` boundary sits inside the `m.div`.
- [ ] `DelayedFallback`: the "Loading…" text renders after 200 ms only.
- [ ] After a hashchange, focus the new screen's first `h1` (`tabIndex={-1}` set on it at focus time), not on first load.
- [ ] The stale-deploy reload still works: covered by `staleDeploy.test.ts`; smoke loads a lazy screen.

### Task A3: Spike the Home card to Member page expansion

**Files:** `src/ui/screens/Home.tsx`, `src/ui/screens/Member.tsx`, `src/ui/App.tsx`.

- [ ] Shared `layoutId={`member-${id}`}` on the Home person card's avatar and name, and on the Member page header's, `soft` spring. Sections after it fade in, staggered 40 ms, at most 6.
- [ ] The scroll conflict: `App.tsx` scrolls to the top on hashchange. Try (1) scroll after the exit snapshot (in a `requestAnimationFrame` after the route state change), then (2) `layoutScroll`/no scroll for member routes. Pick the one that doesn't jump, at phone width, in the running app.
- [ ] If neither works under `popLayout`, drop the expansion, keep the fade, and raise it on #106 before going on.

### Task A4: Toast with one optional action

**Files:** `src/ui/app-context.ts`, `src/ui/App.tsx`, `src/ui/viewing.ts` (+ test), `src/styles.css`.

- [ ] `toast: (msg: string, action?: ToastAction) => void`, `ToastAction = { label: string; run: () => void }`. 5 s with an action, 3.5 s without. Running the action closes the toast.
- [ ] Rendered in `AnimatePresence`: fades in and rises 8 px over 200 ms, out the same way; instant under reduced motion. `role="status"`; the action is a real `button` with a 44 px target.
- [ ] `viewedContext` passes `toast` through unchanged (test).

### Task A5: The figure-changed cue

**Files:** new `src/ui/Figure.tsx` (+ test of the sentence logic), `src/styles.css`, call sites.

- [ ] `<Figure value={paise} text={inr(value)} say={(t) => ...} />`: renders the text; when the value changes while mounted (not on mount), the digits cross-fade over 200 ms and one fern underline flashes at 0.3 opacity; an `sr-only` `aria-live="polite"` span states the sentence. Never counts, never overshoots. Instant under reduced motion; the sentence still updates.
- [ ] Apply to: Home's room and gain figures, Member Today/After, Simulate's verdict and room left, Import's "Moves use N%", Placement figures, and Plan's done figure.

### Task A6: Tap scale, hero cap, Family re-sorts

**Files:** `src/styles.css`, `src/ui/screens/Family.tsx`.

- [ ] `.btn:active { transform: scale(.97) }` with a 100 ms transition, under `prefers-reduced-motion: no-preference` only. No hover lift.
- [ ] `.hero-figure`: `clamp(40px, 7vw, 44px)` on a 50 px line (rule 1).
- [ ] Family rows: `m.div layout` on the `snappy` spring, `AnimatePresence` for add and remove; more than 12 rows: cross-fade (no `layout`).

### Task A7: "Start with you" onboarding

**Files:** new `src/ui/screens/Onboarding.tsx`, new `src/ui/onboarding.ts` (+ test), `src/ui/screens/Home.tsx`, `src/ui/screens/memberFields.tsx`.

- [ ] `onboarding.ts` (pure, tested):
  - `showsOnboarding(state)`: not sample; no imports; members are empty, or exactly one member with relation `self`.
  - `chipMember(kind, id)`: Spouse (`spouse`), Mom and Dad (`parent`, no name), Sibling (`sibling`), Family HUF (`type: 'huf'`, relation `other`). Persons start resident (`resident` undefined).
  - `familyRoom(members, rules)`: members × `rules.ltcgExemption`.
  - `readyToContinue(members, managerId, asOf)`: at least one member besides "You"; every card has a name; every person has a DOB; every non-manager has consent; an HUF has at least one coparcener.
- [ ] `PersonFields` gets `compact`: hides relation, type, PAN and links; keeps name, DOB, "Lives in India", the non-resident warning, the consent tick and the HUF members field.
- [ ] `Onboarding`:
  - `FirstRunNotice` at the top; chips are disabled until it is acknowledged.
  - Heading "Start with you, then add your family"; the approved lead line with the exemption from `rules`.
  - With no members yet, the "You" card is created on first render by `startOwnFamily()` through `update` (one write).
  - Cards in the list (`layout` entry), × removes a member (not "You").
  - The room card: "Up to ₹X of tax-free room for the family", "before any gains already booked this year", the `.stackbar` with one fern segment per member, the figure through `Figure`.
  - Continue (enabled by `readyToContinue`) goes to Import. Before another member is added, the hint "Add at least one person to see how much more the family can make tax-free together." "Just me for now" goes to Import. "Show the sample family" stays.
  - "Just me for now" sets an in-memory flag so the onboarding doesn't come back this load; it comes back after a reload only while the family still has only "You" and no files (Claude's call: no saved field in piece A).
- [ ] `Home.tsx`: render `Onboarding` when `showsOnboarding(state)` (and not skipped); the old empty state goes.

### Task A8: Docs, tests, reviews

- [ ] Rewrite `docs/DESIGN.md` "Space, shape, motion" for this system.
- [ ] `npm run typecheck`, `npm test`, `npm run build` (bundle numbers), `npm run test:smoke`.
- [ ] Run the app at phone width: transitions, toast, figure cue, onboarding, reduced motion, 130% text.
- [ ] `/code-review`, thermo-nuclear review, `guardrail-reviewer`; fix, then PR with `Closes #106`.

---

## Piece B: import clarity (#107, branch `import-clarity`)

Outline; the session that takes #107 refines it against the code then on `main`.

- **B1 `noFiles`:** optional `Member.noFiles?: true`; `normalizeState` keeps it only as `noFiles: m.noFiles === true || undefined` (§5) with a migration test (§3); the guide counts it as done unless the member has an account; `planGaps` drops "nothing imported yet" for it. Tapping the answer again clears it.
- **B2 `BROKER_WHERE`:** lift the `where` text from `zerodhaSteps`, `angelSteps`, `otherSteps` and `fundSteps` in `importGuide.ts` into one map of functions; both the guide and the switcher read it (test: the guide's text is unchanged).
- **B3 "Where's the file?" switcher** on Import, per broker, from `BROKER_WHERE`.
- **B4 file cards:** one per file added: tick, what was read, member tag; enter with `AnimatePresence`; wrong password shakes the field; read errors keep their wording.
- **B5 "That's everything we need":** when `familyGuide(...).members.every((g) => g.done)`, the toast "All N files read. That's everything we need." once, and a page button "See the plan".

## Piece C: the savings moment and living plan (#108, branch `savings-moment`)

Outline; refined by the session that takes #108.

- **C1 Harvest done helper** in `ui/plan.ts` (test): live and done counts without `switch_direct` moves not yet due.
- **C2 the reveal:** `importAndDetect` sets an in-memory "import pending" marker; the next `'shown'` effect run consumes it and, if it appends countable moves, sets a pending reveal of their `taxFreeGainOf`. Tests: a price-only change sets nothing, even when it creates a move; saving then deleting a planned sale doesn't replay; an import that adds no countable move plays nothing; the sample family plays once per load.
- **C3 headline and basket:** the figure counts up over 1.1 s ease-out-expo, exact landing, final value in the DOM from the start; "about" when an approx move counts; basket fills on first view per load, then follows `gainDone / gainTotal` on the spring; zero state; cap 44 px.
- **C4 "How it adds up" sheet:** one row per countable move with a tax-free gain.
- **C5 tick and swipe:** swipe values from the spec (24 px dead zone, direction lock, threshold `max(120px, 40%)`, `snappy` snap-back); the toast's Undo writes what "Not done" writes; flagged copy gives the move's reason.
- **C6 grains and Harvest done:** 7 fern grains under 700 ms, only for a tick here or a detected done; the Harvest done kicker and toast.
- **C7 Home sentence** on `planView`'s `gainTotal`.
- **C8 share line:** "made" only for `gainDone`, "estimated" always; hidden for the sample family and in viewing mode.
