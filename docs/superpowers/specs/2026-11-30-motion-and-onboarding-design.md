# Motion, onboarding and the savings moment

30 Nov 2026, revised 2 Dec 2026 (H1 [#104](https://github.com/Devansh217/family-tax-harvesting/issues/104)) from two design reviews and the founder's 1 Dec decisions. Design only; the implementation plan follows sign-off.

**Decision status.** Each rule below is one of:
- **Founder, 30 Nov** (in conversation, recorded in [PR #98](https://github.com/Devansh217/family-tax-harvesting/pull/98)): the Motion library; the voice; the flow starts from "you"; the figure is gains made tax-free (`gainTotal`); what a member card asks.
- **Founder, 1 Dec** ([decisions comment on #104](https://github.com/Devansh217/family-tax-harvesting/issues/104)): the new-moves reveal rule; keep swipe-to-done, the Home → Member expansion and the `layout` re-sorts; a "Nothing to import" answer.
- **Claude's call**: listed in "Calls made" at the end, with where each came from. The founder can overrule any of them.

**Sources.**
- Round 1 review (egm, rules and state): the review comment on #104, and per-piece findings on [#106](https://github.com/Devansh217/family-tax-harvesting/issues/106) (A-1…A-9), [#107](https://github.com/Devansh217/family-tax-harvesting/issues/107) (B-1…B-7) and [#108](https://github.com/Devansh217/family-tax-harvesting/issues/108) (C-1…C-9).
- Round 2 review (impeccable, how each motion looks): the review comment on epic [#110](https://github.com/Devansh217/family-tax-harvesting/issues/110).
- Mockups: [`2026-11-30-motion-mockups/README.md`](2026-11-30-motion-mockups/README.md) and its boards. Where the mockups and this doc disagree, this doc wins; raise the gap on #110.

**Words used here.**
- A **move** is one suggested action in the plan (a `Move` from the engine: a harvest, a gift, a switch, a wait).
- A **flagged** move is one the engine marks `oldData` or `roomMayBeSmaller` (`isMarked` in code). It is shown, but left out of every headline figure and count, open or done ([#105](https://github.com/Devansh217/family-tax-harvesting/issues/105), merged as PR #113).
- A **countable** move is open or done, not flagged, not `noRoom` and not placement: it is what `gainTotal` sums.

## Why

The engine is steady enough for a friends-and-family beta and demos. Testers said the app is not intuitive:

- They did not know **what to upload**.
- After uploading, they could not tell clearly **whether the file went in**. The progress bar helped, but not enough.
- It looks **boring and like every other finance app**.

The founder wants saving tax to feel rewarding: smooth transitions, a clear payoff, and short guiding lines that make the next step obvious. Beta users are mostly 25–40 year olds managing their family's money. Parents may also open the app.

## Goals

1. A new user knows what to do at every step, from opening the app to seeing the plan, without help.
2. Every file added gives an unmistakable "got it, here's what we found, and whose it is".
3. Seeing the family's gains made tax-free feels like a reward: a moment people want to screenshot and share.
4. The app moves smoothly between screens, and every figure that changes says so.
5. The framing is clear from the first screen: **one family account; everyone you add brings their own tax-free room.**

## Non-goals

- No change to the tax engine, readers or what a move is.
- No dark theme, no new colours or fonts (Botanical stays).
- No native app work. The motion settings should carry to Expo later, but nothing is built for it now.
- No sound.
- Text cuts, the "Why?" disclosure and the notification panel belong to E1 [#34](https://github.com/Devansh217/family-tax-harvesting/issues/34), not here. The mockups show them because E1 lands first.

## Rules every piece keeps

These turn the anti-goals into checks. A build that breaks one fails review, even if it works.

1. **Display type is 44 px on a 50 px line**, the DESIGN.md token. Never the spike's 56 px. Today's `.hero-figure` is `clamp(40px, 7vw, 56px)`, so piece C caps it at 44 px.
2. **Marigold is for bonus stripes only.** Never a fill, a basket, a toast or a figure.
3. **A money figure is read as part of a sentence** (DESIGN §1.1): "This plan can make ₹2,38,636 of gains tax-free this season, estimated." Never a bare stat tile.
4. **Meters fill on first view only** (DESIGN §2), never again on a revisit.
5. **No motion loops.** No infinite repeat anywhere: no nudging arrows, no wiggling sprouts. At most one 4 px nudge on first view.
6. **No overshoot on any rupee figure.** A spring may scale a container, never the digits. Counts land exactly on the true value.
7. **Nothing waits on motion.** Every control works while an animation runs. No transition holds the next screen back.
8. **Every figure that changes says so**, with the shared "figure changed" cue (piece A).
9. **Reduced motion means instant**, with the same text and figures. Haptics off too.
10. **Every gesture has a tap alternative**, and the tap is the main control.
11. **Every rupee shown is the engine's estimate and says so** ("estimated" or "about"). Nothing shows a number the engine did not produce.
12. **Copy is warm and plain, about the family.** No slang, no lifestyle lines, no emoji, no trophies, no confetti, and no flow framed around one member.
13. **The house curve** `cubic-bezier(.16,1,.3,1)` is the one easing for fades and fills. Springs live in `ui/motion.ts` only.

**Strings that never ship** (rejected in the spike): "Estimated tax the family won't pay", "stays in the family this year", "Nicely handled.", "a weekend in Goa", and any "₹X of tax saved" headline. The spike in `2026-11-30-motion-spike/` is throwaway: copy ideas, never files or text.

## Constraints

- `docs/GUARDRAILS.md` §6: estimates, not advice; plain English; rupees in Indian grouping; every screen with a move keeps `Disclaimer`. Shareable text includes "estimated".
- §7: one new dependency, `motion` (the Motion library, formerly Framer Motion), pinned to an exact version that supports React 18.3. The PR states why (see Approaches).
- **Bundle budget** (measured 2 Dec 2026 on `main`, `vite build`): the first-load script `index-*.js` is 158.9 KB gzip.
  - First-load script may grow by **at most 8 KB gzip** (to about 167 KB). That covers `LazyMotion`, `MotionConfig` and the `m` component.
  - Motion's features (`domMax`: animation, gestures, drag and layout) load **after first paint** through `LazyMotion features={() => import(…)}`, as their own chunk of **at most 30 KB gzip**.
  - Family, Member and Plan are not separate chunks today (only Admin, Simulate and Import are lazy), so "load `domMax` only in those chunks" is met by the async features import instead. Until features arrive, elements render at their final state.
  - Measure before and after, per chunk, and report both in each PR. Over budget: say why in the PR, and the founder decides.
- CSP (`csp.ts`) allows `style-src 'unsafe-inline'`; Motion writes styles through the CSSOM. No CSP change is expected, but `csp.test.ts` must still pass.
- Accessibility: `MotionConfig reducedMotion="user"`; focus moves to the new screen's `h1` after it mounts; a 2 px `plan` focus ring with 2 px offset on every control; text works at 130% font scale (DESIGN §2).
- `docs/DESIGN.md` "Space, shape, motion" is rewritten in piece A to describe this motion system.

## Voice

Warm, plain and short, the way a sharp friend who knows tax would talk. Headings speak to the family ("Add your family's files"). Member names appear as tags on files and moves, never as the subject of the flow.

Approved examples:
- "Start with you, then add your family"
- "Each person, and a family HUF, can take up to ₹1.25 lakh of long-term gains tax-free every year. Everyone you add brings their own room." (The ₹1.25 lakh is read from `rules`, never typed into the copy.)
- "All 3 files read. That's everything we need."
- "This plan can make ₹2,38,636 of gains tax-free this season, estimated."
- "₹2,38,636 of gains made tax-free this season, estimated. See you next March."

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| 1 | Plain CSS animations and the View Transitions API, no library | Lightest. Hard to animate things leaving the screen, lists that re-sort, shared elements and drag gestures. |
| **2** | **Motion library (picked)** | About 35 KB in full, with a small first-load shell through `LazyMotion`. Handles exits, layout re-sorts, shared elements, gestures and springs, with all of the tuning in one place. |
| 3 | Lottie illustrated animations | Richest single scene, but needs art made or licensed, heavy files, and a canned feel on repeat. |

The founder picked option 2 for its room to grow. A throwaway demo was approved: https://claude.ai/artifact/VFgV2J239yFk3AXvcZRzHp. Its source is in `2026-11-30-motion-spike/`. The reviews and mockups replace its values and copy.

## The design

Three pieces, each one issue and one PR, built in order: A ([#106](https://github.com/Devansh217/family-tax-harvesting/issues/106)), then B ([#107](https://github.com/Devansh217/family-tax-harvesting/issues/107)) and C ([#108](https://github.com/Devansh217/family-tax-harvesting/issues/108)) in parallel. E1 #34 (less text) lands first by order but does not block A.

### A. Motion foundation + "start with you" onboarding

#### Motion foundation
- **`ui/motion.ts`** holds everything shared, and no screen defines its own: two springs (`snappy`, about 420/30, about 250 ms; `soft`, about 220/26, 300–350 ms), the house curve, standard durations, the figure-changed cue and `buzz()`.
- **`buzz()`** is one short vibration where supported (`navigator.vibrate`; it does nothing on iOS Safari). No payoff is designed around it.
- **App root:** `LazyMotion` (async `domMax`, see Constraints) and `MotionConfig reducedMotion="user"`.
- **Screen transitions:** `AnimatePresence mode="popLayout"` around the routed screen. The old screen fades out over 120 ms while the new one fades in over 160 ms, rising 8 px. No blur, no sideways slide. Never `mode="wait"`, which holds every navigation back.
  - The `Suspense` boundary stays inside the transition (`App.tsx`, around line 184). Its "Loading…" fallback is hidden for its first 200 ms, so it doesn't flash.
  - The stale-deploy reload (`ui/staleDeploy.ts`) must still work: add a smoke check.
- **Buttons:** tap scale 0.97 over 100 ms. No hover lift (touch-first; colour change only).
- **The existing toast** (`App.tsx`, around lines 81–85) fades in and rises 8 px over 200 ms, and fades out the same way. It gets **one optional action** (`toast(msg, action?)`, changing `app-context.ts:20`), used for "Undo" (piece C). A toast with an action lasts 5 s; one without lasts 3.5 s (today 2.6 s).
- **Figure-changed cue.** One shared cue for every money figure that changes while on screen:
  - the digits cross-fade over 200 ms (no count, no overshoot);
  - one fern underline flashes at 0.3 opacity;
  - an `aria-live="polite"` sentence states the new value.

  Piece A builds it and applies it to: Member Today/After figures, Home's open gain, the Simulate verdict and room left, Import's "Moves use N%", Placement figures, and the Plan's done figure and meter on a tick. It also answers "the plan lost moves" (a price move, a fund reclassified): the figure changes with the cue and its sentence, never silently. Pieces B and C reuse it.
- **Home card → Member page expansion** (founder, 1 Dec): a shared `layoutId` from the Home person card to the Member page header, on the `soft` spring. The page's sections fade in after it, staggered 40 ms, at most 6.
  - Known conflict: `App.tsx` (around line 76) calls `window.scrollTo({ top: 0 })` on every `hashchange`, so the card moves before the animation measures it. The builder snapshots the card before the scroll, or scrolls after the expansion.
  - **Prove this in the spike before building the rest of piece A**, under `popLayout`. If it can't be made to work, raise it on #106 before building around it.
- **Family list `layout` re-sorts** (founder, 1 Dec): adding or removing a member re-sorts on the `snappy` spring. If more than 12 rows move at once, cross-fade instead.
- **Room meters stay in CSS.** They already fill on the house curve over 450 ms and respect reduced motion. Moving them to Motion adds script and changes nothing visible.

#### Onboarding: "Start with you, then add your family"
This replaces the empty Home state ("Set up your family") and the first step of `Setup` for a new family. Later edits stay in `Setup` and `Family`.
- **When it shows:** a real family with no member other than "You" and no files imported. That includes a family made by `startOwnFamily`, which holds only the default "You" member. It ends on Continue or "Just me for now".
- **`FirstRunNotice`** moves to the top of onboarding (today it renders only once members exist, `Home.tsx` around lines 30–41) and must be acknowledged before the chips work. Its wording is unchanged.
- **The "You" card** comes first, already in the list (relation `self`). It asks your name, date of birth and "Lives in India", because `setupGaps` needs a DOB for every adult, including you. It asks no consent (you are the manager).
- **Chips** add members: Spouse, Mom, Dad, Sibling, Family HUF. Children are not offered (minors are deferred). Mom and Dad both set relation `parent`; no chip fills in a name. A chip opens its card in the list (a `layout` entry, not a flying chip); × removes the member.
- **Each member card renders `PersonFields`** (`screens/memberFields.tsx`), or a compact variant behind a prop that hides relation, type, PAN and links. It is never a second form. It asks **name, date of birth, "Lives in India" (ticked by default) and the consent tick**, with the same non-resident warning and `consentLabel` text as today. Residency is on the card because `canGift` only blocks a gift when `resident === false`, and nothing asks it later.
- **The Family HUF card** also asks **who its members are** (coparceners), through `PersonFields`' existing HUF members field, because clubbing depends on it.
- **Asked later:** income, PAN, regime and carried-forward losses, through the existing "Finish family setup" banner (`setupGaps`). A member can't be saved without the fields on its card. The engine's current defaults apply to everything else until then.
- **The room card** shows "Up to ₹X of tax-free room for the family": members × the yearly exemption from `rules`, never typed in. A small line under it: "before any gains already booked this year". It is a starting figure, not a promise: booked gains lower it, and unused basic exemption can raise it for some members (bonus room), which Home shows once income is in.
  - Its bar is the existing `.stackbar` (DESIGN §3), one fern segment per member, no marigold.
  - The figure uses the figure-changed cue, not a spring.
- **Continue** appears once at least one other member is added, and goes to Import. Before that, a hint says: "Add at least one person to see how much more the family can make tax-free together." A quiet "Just me for now" link continues without adding anyone. "Show the sample family" stays as a secondary button.

### B. Import clarity

The logic exists today: `importGuide.ts` works out each account's steps, and `successDiff` says what a file changed. This piece changes how it is shown.

- **Member pills first.** Import stays routed per member (`import-<id>`). A row of member pills at the top switches between them.
- **"Where's the file?" before the drop zone.** A broker switcher (Zerodha, Angel One, mutual funds via CAS, other) with a sliding pill shows the numbered steps to fetch the file, revealed one by one.
  - **One source for the steps:** lift the `where` text now inline in `importGuide.ts` (`zerodhaSteps`, `angelSteps`, `otherSteps`, `fundSteps`) into one `BROKER_WHERE` map in that file. Some are templates (for example the fund tradebook path takes the year), so the map holds functions. The guide's step builders and the switcher both read it. No second table.
  - Before a member has an account, the switcher shows the broker's steps from `BROKER_WHERE`. Once an account exists, it shows that account's real guide steps.
  - The privacy line stays: files are read on this device and never uploaded. The toast never covers it.
- **One card per file, with a clear finish:**
  - the card arrives (rising 12 px, scale 0.98, 220 ms, no rotation);
  - while reading, it shows the existing `.fill-bar` (`Import.tsx`, around line 318), with real progress or an indeterminate state. Never a fixed-duration fake;
  - when read, the icon becomes a drawn fern tick (scale 0.6 → 1.1 → 1 over 280 ms on the house curve; the path draws in 250 ms), with one `buzz()`;
  - the line under it is the existing `readLine` text (for example "Tradebook · 42 trades, <date> to <date>"), and the **member tag** it was filed under.
  - Errors and password prompts keep their current wording, and the card or field gets a short shake instead of a tick.
- **"Nothing to import for <name>"** (founder, 1 Dec). Each member with no account gets this answer on their Import page. It counts as done for the toast below, and is undone by tapping it again or by importing a file for them.
  - Guide state today is worked out from `AppState` with no store of answers, so this answer is saved as one optional field on the member (for example `noFiles?: true`). Old families load unchanged, and `normalizeState` gets a migration test (GUARDRAILS §3).
  - Backups and cloud copies are untrusted input (§5): `normalizeState` keeps it only as `noFiles: m.noFiles === true || undefined`.
  - Once the member has any account, the guide ignores `noFiles` (worked out on every compute; nothing rewrites the store). Tapping the answer again clears it.
  - `planGaps` stops saying "nothing imported yet" for a member who answered it.
  - It changes nothing the engine computes.
- **"That's everything we need."** When every member is done (`familyGuide(...).members.every((g) => g.done)`, with "Nothing to import" counting as done), a toast says "All N files read. That's everything we need." A **button on the page**, "See the plan", goes to Plan. ("Gains made tax-free", never "savings".)
  - `done` already treats `next`, `later`, old data and undated funds as blocking. Only `suggestion` steps don't block. A holdings step that reopens because it went stale removes the button until it is done again.
- **Reduced motion:** the card, tick and toast appear at once, with the same text.

### C. The savings moment and living plan

#### The figure (founder, 30 Nov): gains made tax-free
The Plan headline is what `planView` already returns: `gainTotal` is gains that can be made tax-free, and `gainDone` the part already done. It is **not** tax. Harvest savings (`laterSaving`) are worth "up to" an amount only in a later high-gain year, and `nowTotal` (cut from this year's tax) is often ₹0.

- **The headline sentence** (written, not a tile): kicker "This plan can make", the figure `gainTotal` at 44 px, then "of gains tax-free this season, estimated." Tapping the figure opens "How it adds up" (below).
- **Under it:** the `laterSaving` card ("Worth up to ₹X in tax later, in a year your gains pass ₹1,25,000.", with the exemption from `rules`), and `nowTotal` as its own line when above zero ("₹X cut from this year's tax, estimated").
- **Use "about"** in the headline and share line whenever any approximate-cost (`approx`) move counts toward the figure.
- **"How it adds up" sheet:** one row per countable move with a tax-free gain (avatar, label, and its `taxFreeGainOf`), summing to `gainTotal`. `wait` and loss moves have none, so they are not rows. Flagged moves are listed struck through with "Not counted", and the reason. This is DESIGN §3's Explain sheet, built for this one figure.

#### The basket
- **The basket is a bowl that fills** (founder's decision, 3 Dec 2026: the mockup boards win over the earlier "no new illustration" line). It is the bowl drawn on the Done, PlanAfter and Home boards, with a pale fern "possible" layer and a fern "done" layer. Its fill is `gainDone / gainTotal`. Plan shows it above the headline figure; Home shows a small, still copy beside its headline whenever `gainTotal > 0`. A thin progress bar under the sentence repeats the level for anyone who reads bars faster than bowls.
- It fills from empty on the house curve over 450 ms on the first view of Plan in each app load (rule 4; nothing is stored, so "first view" is per load). After that it follows `gainDone / gainTotal` on the spring whenever either changes: grains only for a tick here or a detected done.
- **New gains lower it.** When `gainTotal` rises (a new import), the ratio falls. That is expected and needs no flourish. A done arriving by sync raises it with no grains.
- **What never fills it:** a loss harvest (`taxFreeGainOf` is 0), a flagged move (open or done), `noRoom`, a `wait` move, and placement.
- **Zero state:** when `gainTotal == 0` (only losses, only placement, no room, or every move flagged), there is no basket, no big figure and no share line. The `nowTotal` and `laterSaving` lines carry the screen. When flagged moves are the reason, one line says so ("N moves are left out until their data is fresh: see each move").

#### When the reveal plays (founder, 1 Dec: the new-moves rule)
Nothing is stored, and there is no threshold.

1. **Reveal.** `App.tsx` (around lines 104–111) already appends a `'shown'` record the first time a move id appears, for real families, once prices have settled (`marketSettled`). A move id is tax year | kind | members | ISIN | account, so a price change never gives an existing move a new id.
   - But that effect runs on every change to `fam.moves`, and a new move can appear without an import: a gain crossing the minimum size after a price move, a lot turning long-term, a FundsToCheck answer, a planned sale deleted, income entered. So the reveal is **tied to an import**:
     - a successful import (`importAndDetect`) sets an in-memory "import pending" marker;
     - the next run of the `'shown'` effect consumes the marker. If it appends records for **countable** moves, it sets an in-memory "pending reveal" with those moves' tax-free gain. If it appends none, nothing plays;
     - moves first shown at any other time never reveal.
   - Plan plays the reveal once, from `gainTotal` minus that gain up to `gainTotal`, then clears it.
   - The sample family sets the pending reveal once per load.
2. **Detected-done grains.** `importFlow.ts` (`importAndDetect`) is the only place `detected_done` records are appended. The move ids it appends this session go into the same in-memory pending state, and Plan plays grains for them once.
3. **Nothing else plays it.** A price move, a lot turning long-term, saving or deleting a planned sale in Simulate, an answer in FundsToCheck, income entered, a revisit, or a done arriving by cloud sync changes the figure with the figure-changed cue only.

**Accepted gaps** (each fails safe: the figure still shows at rest):
- a reload between the import and opening Plan loses the pending reveal;
- if prices or other inputs also changed in the same compute as the import, a move they created reveals with the import's moves;
- a move first shown while flagged doesn't reveal when it later turns countable;
- families saved before release already have `'shown'` records for today's moves, so their first visit after release plays no reveal.

**Tests** (unit, on the rule, not the motion): a price-only change sets nothing, even when it creates a new move; saving then deleting a planned sale doesn't replay; a revisit doesn't replay; a newly imported countable move does play; a newly imported flagged move doesn't; a synced done plays no grains.

#### The reveal sequence
About 2.5 s at most, and never blocking: the moves list below works at once.

1. **"Adding up the family's lots…"** with one row per person ticking in, 150 ms each, capped at 1.2 s. Tap to skip. Only with a reveal.
2. **Count-up** over 1.1 s, ease-out-expo, landing exactly on `gainTotal`. The animated digits are `aria-hidden`; the final value is in the DOM and a polite live region from the start.
3. **One glow** at 0.3 opacity for 600 ms. No scale pulse.
4. **One `buzz()`.**

#### Ticking a move done
- **The tick stays the main control**, exactly as today (`Plan.tsx`, around line 98): it writes `state.done` and a `statusRecord`. The tick works for every move it works for today, including `wait` moves that can't be swiped.
- **Undo.** A ticked move leaves the open list for "Done this season", so there is no tick left to tap. Undo is:
  - the toast's **Undo** action (piece A), for 5 s after a tick or a swipe. It writes exactly what "Not done" writes: `done: false` and an `'undone'` record;
  - after that, the existing "Not done" button under "Done this season", as today.
- **Toasts:** "Marked done." with Undo. For a flagged move: "Marked done. Not counted:" followed by the move's existing reason (its `oldData` or `roomMayBeSmaller` note). Never a promise that it will count later: a move done while flagged stays uncounted until it is marked "Not done" and done again on fresh data (`markedWhenDone`, `ui/plan.ts`).
- **Grains:** on a tick of a countable gain move on this device, or a detected done this session: 7 fern grains, at most an 80° turn, under 700 ms in all, falling into the meter, which rises to its new level. No coins (coins say cash; this is gains made tax-free). Un-ticking lowers the meter on the spring, with no grains and no buzz.

#### Swipe to mark done (founder, 1 Dec)
A shortcut for the tick, writing exactly what the tick writes. Values from the mockups:
- **Dead zones:** nothing moves for the first 24 px. A drag that starts within 24 px of the screen's left edge is ignored (iOS swipe-back).
- **Direction lock** (`dragDirectionLock`): after the dead zone the drag locks to the larger axis. A vertical lock lets the page scroll. Right only.
- **Threshold:** max(120 px, 40% of the card width), or a release velocity of 800 px/s. Crossing it gives one `buzz()`, and the label changes to "Let go to mark done".
- **Past the threshold:** the card exits to the right over 200 ms, then is marked done, with the toast above.
- **Before it:** the card snaps back on the `snappy` spring. (The mockups' `cubic-bezier(.34,1.3,.64,1)` is replaced.)
- **Behind the card:** a fern track with a tick and "Done".
- **Not swipeable:** `wait` moves, `switch_direct` moves not yet due, `noRoom`, detected-done moves, placement, and everything in viewing mode.
- **Undo** is the toast's Undo, as above. A false swipe writes an append-only record, so it must be one tap to fix.
- **Test on a real iOS Safari and Android Chrome phone** before merge.

#### Living plan
- Move cards enter staggered, at most 8.
- They re-sort with `layout` on the `snappy` spring when the family or the moves change, for example when a day is chosen for a dated move (founder, 1 Dec). Over 12 rows moving: cross-fade instead.
- **Harvest done** means every move that can be done now is done, and there was at least one: Plan's `doneCount == liveCount && liveCount > 0`, but with `switch_direct` moves not yet due left out of both counts, so no one has to tick a switch they can't make yet. It needs a small helper in `ui/plan.ts` with a test. It is not "basket full": loss harvests and flagged moves never fill the basket. Then:
  - kicker "Harvest done · all moves ticked";
  - the toast: "₹X of gains made tax-free this season, estimated. See you next March.", X being `gainDone` ("about" instead of "estimated" when an approximate-cost move counts);
  - when a flagged move is among them, a line under the figure names it and gives its existing reason. It never says it will count later.

#### Share
"Copy this to share" copies one plain line, quietly placed under the figure. Nothing else leaves the device.
- Once `gainDone` is above zero: "₹X of family gains made tax-free this year (estimated, via Harvesting)", X being `gainDone`.
- Before anything is done: "₹Y of family gains can be made tax-free this year (estimated, via Harvesting)", Y being `gainTotal`.
- "about" replaces "estimated" when an approximate-cost move counts.
- If the clipboard fails, show the line selected, with "Copy it from here".
- Hidden for the sample family, in viewing mode and in the zero state.

## Engine features that behave differently

The figure, basket and reveal read only what `planView(fam, records)` returns. Every move kind not listed here counts toward `gainTotal`, can be swiped once it is actionable, and fills the basket by `taxFreeGainOf`.

| Engine feature | Counts in `gainTotal` | Swipe | Fills the basket |
|---|---|---|---|
| `harvest_loss` | No (toward `nowTotal`) | Yes | No. A tick gives the tick and buzz, no grains. |
| `switch_direct` | Yes, its `taxFreeGain` | Only when due now | Yes, by `taxFreeGain`, when due now. `feeSavedPerYear` is never added. Not yet due: 0, tick only. |
| `wait` | No (toward `nowTotal`; `taxFreeGainOf` is 0) | No | No (tick only) |
| `noRoom` | No | No | No |
| Flagged (`oldData`, `roomMayBeSmaller`) | No, open or done | Yes | No. Once done it reads "Done, not counted" with its reason. |
| `detected_done` | Yes, in `gainDone`, unless the move was flagged when done ("Seen in your statement, not counted") | No ("Done, seen in your statement") | Yes when counted; grains once, this session only |
| Placement (`place_sip`, `place_holding`) | No | No | No. Own section below the moves. |

## How it fits every screen

"Shared" means the screen transition, tap scale, focus rule and toast from piece A.

| Screen | Motion | Notes |
|---|---|---|
| **Home** (`#home`) | Shared. Person cards enter staggered (at most 8) and open the Member page by the `layoutId` expansion. Its gain figure uses the figure-changed cue. | Empty state replaced by onboarding (A). Home's sentence ("Your family can make ₹X of gains tax-free before 31 March", mockup) uses `planView`'s `gainTotal`, the same figure as Plan, in place of today's `openGain`, so the two screens never disagree. `SinceClose` fades in, with no count-up: those figures are past. |
| **Onboarding** (Home empty + `#setup` step 1, new family) | Piece A. | Setup steps 2–3 keep today's layout, with the shared transition and a slim step bar. |
| **Setup** (`#setup`, existing family) | Shared. | Editing a member never plays a reveal by itself. |
| **Family** (`#family`) | `layout` re-sorts; the room card from A. | Removing a member asks first, as today; the card collapses after the answer. |
| **Member** (`#member-<id>`) | Expands from its Home card; sections fade in. Today/After use the figure-changed cue. Meters in CSS, first view only. | FundsToCheck and UnknownTerms answers save with the tick and buzz. FundsToCheck keeps its `SEEN_KEY` behaviour. |
| **Import** (`#import`, `#import-<id>`) | Piece B. | Wrong password shakes the field; read errors keep their wording and shake the card. |
| **Plan** (`#plan`) | Piece C. | `Disclaimer` stays, once, at the foot. Placement section is outside the basket. |
| **Simulate** (`#simulate`) | Planned-sale rows enter and leave with `AnimatePresence`; the verdict and room left use the figure-changed cue. | A what-if: never a reveal or grains. |
| **About, Admin, InviteOnly** | Shared only (InviteOnly: fade only). | Admin viewing a family puts the app in viewing mode. |
| **Account** (`#account`) | Shared; sign-in and 2FA fields shake on error. | No haptics or celebration on security screens. |
| **Stale deploy reload** | None. | Nothing is stored, so a reload can't replay the reveal. |
| **SampleBanner** | Fade. | See "Sample family". |

## App states

- **Sample family (`isSample`).** Everything animates, because demos are the point. The reveal plays once per load. Share is hidden (its numbers are no one's). `startOwnFamily` leads into onboarding.
- **Viewing mode** (admin views a family, `viewedContext`). Read-only: no swipe, no reveal, no grains, no haptics, no share. Ticks stay tappable and `update` shows the "Read-only" toast, as today. Figure and basket show at rest.
- **Cloud sync and other devices.** A done that arrives by sync moves the basket to its new level on the spring, with no grains. The celebration belongs to the device where it was done.
- **Offline.** The reveal waits for `marketSettled`, like the `'shown'` records, so offline behaves the same.
- **Reduced motion.** Every change is instant with the same text: the count-up shows the final value, grains are hidden, the "adding up" step is skipped, swipe snaps, haptics are off.
- **130% font scale.** The figure wraps under the kicker rather than shrinking below 40 px; toasts grow in height, never truncate.
- **Large families (6+ members, 30+ moves).** Stagger capped at 8; re-sorts cross-fade over 12 rows; room bar segments shrink but each member keeps one.

## Risks

- **Flaky tests.** Animations can make smoke and e2e tests flaky (GUARDRAILS §8). Force reduced motion in tests.
- **React version.** The pinned `motion` version must support React 18.3 (`package.json`).
- **Gestures.** Swipe competes with iOS swipe-back, Android edge gestures and vertical scroll. A false swipe writes an append-only record. Covered by the dead zones, the direction lock, the threshold and tick-undo; test on real phones.
- **Performance.** 30+ moves or members re-sorting on a low-end Android phone. Check Plan and Family there; the cross-fade over 12 rows is the fallback.
- **The Home → Member expansion** may jump because of the scroll on `hashchange`. The spike proof comes first.
- **Haptics.** `navigator.vibrate` does nothing on iOS Safari; nothing depends on it.
- **Bundle.** Motion's features could pass the budget; each PR measures and reports.

## Verification

- **Unit tests:** the reveal rule (its tests above), basket level, the room total, swipe and tick writing the same `done`, "Nothing to import" counting as done, the `noFiles` migration.
- **Manual run** on each PR, at phone width: reduced motion on, 130% text, viewing mode, sample family, iOS Safari and Android Chrome on real phones, and a 30-move family on a low-end Android.
- **Epic done:** re-run the original testers on their three complaints (what to upload, whether the file went in, whether it feels like a reward).

## Calls made

Claude's calls. The founder can overrule any of them.

**After the builder check (30 Nov)**
- Continue on onboarding goes to Import; income and carried-forward losses wait for the "Finish family setup" banner.
- Import picks the member first (member pills).

**After guardrail review round 1 (30 Nov)**
- "Lives in India" on the member card, ticked by default (§1).
- Share wording follows the figure: "made" only for `gainDone` (§6). Share hidden in viewing mode (§4).
- "Just me for now" lets a solo user through onboarding.
- The room card says "Up to" and notes that gains already booked use some of the room.

**Replaced by the founder's 1 Dec decisions** (kept as history): the stored `lastRevealed` / `lastSeenDone`, the encrypted side store and the 10%-or-₹25,000 threshold. The new-moves rule replaces all three.

**After the two design reviews and the mockups (2 Dec, H1)**
- **Undo is a toast action**, of the two options the founder left open. Tapping the tick again doesn't work: a ticked move leaves the open list, so the tick is gone (guardrail review of this revision). The toast gets one optional action and lasts 5 s with it, 3.5 s without.
- **The reveal is tied to an import**, within the new-moves rule: only moves first shown in the compute right after an import reveal, so a price move that creates a new move doesn't play it (guardrail review of this revision).
- **Flagged-move copy never promises a later count.** A move done while flagged stays uncounted by design (`markedWhenDone`), so the mockups' "counts once her tax P&L is in" is replaced by the move's existing reason.
- **Harvest done leaves out switches not yet due**, so the end state never asks for a false tick.
- **Home's sentence uses `gainTotal`**, so Home and Plan show the same figure.
- **"See the plan" is a page button**, not inside the toast, and avoids "saves".
- **"Nothing to import" is saved as an optional member field**, because guide state has no store of answers. Needs a migration test and a guardrail check (§3).
- **`domMax` loads through an async `LazyMotion` features import**, because Family, Member and Plan are not separate chunks. Budget: first-load script +8 KB gzip at most, features chunk 30 KB gzip at most.
- **Chips open their card with a `layout` entry**, not a flying chip, and Mom and Dad fill in no name.
- **The "You" card asks no consent** (you are the manager).
- **The mockups' figures are illustrative.** Their tax-later figure (₹31,023) is 13% of gross gains; the build shows `laterSaving`, which is net of costs.
- **The count-up stays** (round 2 asked whether a stated total would land harder): the mockups settle it at 1.1 s with an exact landing and the final value in the DOM from the start.
- **The reveal stays on Plan**, not Home: E1 cuts the text above the first move, so the figure and the first move should fit on one phone screen. Check it in the build; if they don't fit, raise it on #108.
- **Room meters stay in CSS** (A-5).
- **Values within the bounds above are the builder's to tune**: exact spring numbers, grain artwork, stagger timing and haptic length. The bounds and the rules list are binding.

## Left to the builder

- Spring stiffness and damping, inside the bounds given (`snappy` about 250 ms, `soft` 300–350 ms).
- Grain artwork, within 7 fern grains, at most 80°, under 700 ms.
- Which long-list rows stagger and which enter at once (cap 8).
- ~~Whether Home also shows a small basket after the first reveal.~~ Answered 3 Dec 2026: yes, a small still bowl (see The basket).
- Test approach for motion itself: logic gets unit tests; motion is checked in the running app.
