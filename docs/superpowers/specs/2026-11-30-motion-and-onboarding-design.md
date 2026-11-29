# Motion, onboarding and the savings moment

30 Nov 2026 · Design agreed with the founder in conversation, including the two decisions after the builder check. Extended to cover every screen, engine feature and app state. Awaiting the founder's independent review; the implementation plan follows sign-off.

## Why

The engine is steady enough for a friends-and-family beta and demos. Testers said the app is not intuitive:

- They did not know **what to upload**.
- After uploading, they could not tell clearly **whether the file went in**. The progress bar helped, but not enough.
- It looks **boring and like every other finance app**.

The founder wants saving tax to feel **exciting**: smooth transitions, a real "money kept" payoff, and short guiding lines that make the next step obvious. Beta users are mostly **25–40 year olds managing their family's money**. Parents may also open the app.

## Goals

1. A new user knows what to do at every step, from opening the app to seeing the plan, without help.
2. Every file added gives an unmistakable "got it, here's what we found, and whose it is".
3. Seeing the family's savings feels like a reward: a moment people want to screenshot and share.
4. The app moves smoothly between screens and responds to taps with a sense of touch.
5. The product's framing is clear from the first screen: **one family account; everyone you add brings their own tax-free room.**

## Non-goals

- No change to the tax engine, readers or what a move is.
- No dark theme, no new colours or fonts (Botanical stays).
- No native app work. The motion settings should carry to Expo later, but nothing is built for it now.
- No sound.

## Anti-goals (a failure even if it works)

- **Copy that sounds like slang or a lifestyle ad.** The founder rejected Gen Z slang ("no cap", "lowkey") and comparisons like "a weekend in Goa". Voice is warm and plain with a light touch.
- **Framing around one member** ("grab Mom's tradebook"). The flow starts from *you* and builds the family around you.
- **A celebration that shows a number the engine did not produce**, or reads as a promise. Every rupee shown is the engine's estimate, and says so.
- **Motion that slows people down**: waiting on animations to act, or a celebration replaying on every visit.
- **Motion for people who asked for none.** Reduced-motion users get instant state changes with the same information.

## Constraints

- `docs/GUARDRAILS.md` §6: estimates, not advice; plain English; rupees in Indian grouping; every screen with a move keeps `Disclaimer`. Shareable text includes "estimated".
- §7: one new dependency, `motion` (the Motion library, formerly Framer Motion), pinned to an exact version. The PR states why (see Approaches).
- Bundle: PR #6 cut the bundle by 26%. Motion is loaded with `LazyMotion` + `domAnimation` and the `m` component, so the first page adds roughly 5 KB and features load after. `domMax` (drag and layout) is needed by onboarding, Family, Import and Plan, so in practice it loads on most visits; the "about 5 KB" figure is a hope, not a fact. Measure the before/after bundle size and report it in the PR. If it is over budget, drop `layout` re-sorts first and keep the reveal and swipe.
- CSP (`csp.ts`) allows `style-src 'unsafe-inline'`; Motion writes styles through the CSSOM. No CSP change is expected, but `csp.test.ts` must still pass.
- Accessibility: `MotionConfig reducedMotion="user"`; every gesture has a tap or button alternative; focus is kept across screen transitions; text works at 130% font scale (DESIGN.md §2).
- `docs/DESIGN.md` "Space, shape, motion" is rewritten to describe the new motion system (springs, durations, when celebrations play).

## Voice

Warm, plain and short, the way a sharp friend who knows tax would talk. Headings speak to the family ("Add your family's files"). Member names appear as tags on files and moves, never as the subject of the flow. Examples that worked in the demo:

- "Start with you, then add your family"
- "Each person, and a family HUF, can take up to ₹1.25 lakh of long-term gains tax-free every year. Everyone you add brings their own room." (The ₹1.25 lakh is read from `rules`, never typed into the copy.)
- "All 3 files read. That's everything we need."
- "₹3,75,000 of the family's gains can be made tax-free this year (estimated)" (the demo said "tax the family won't pay", which the engine can't back; see piece C)
- "Harvest done. Nicely handled. See you next March."

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| 1 | Plain CSS animations and the View Transitions API, no library | Lightest. Hard to animate things leaving the screen, lists that re-sort, shared elements and drag gestures. |
| **2** | **Motion library (picked)** | About 35 KB in full, cut to about 5 KB up front with `LazyMotion`. Handles exits, layout re-sorts, shared elements, gestures and springs, with all of the tuning in one place. |
| 3 | Lottie illustrated animations | Richest single scene, but needs art made or licensed, heavy files, and a canned feel on repeat. |

The founder picked option 2 for its room to grow: plan moves re-sort when the family changes, members expand into their pages, moves get swipe-to-done, and one place controls "bounciness" for the whole app. A throwaway demo of all three pieces was built and approved: https://claude.ai/artifact/VFgV2J239yFk3AXvcZRzHp. Its source is kept for reference in `docs/superpowers/specs/2026-11-30-motion-spike/` (throwaway code: copy ideas, not files). It still holds rejected copy ("Estimated tax the family won't pay", "stays in the family this year"): none of its text ships.

## The design

Three pieces, each one GitHub issue and one PR, built in this order. Piece A lays the motion foundation the others use.

### A. Motion foundation + "start with you" onboarding

**Motion foundation**
- `prototype/src/ui/motion.ts` holds the shared springs (`snappy`: stiffness 420, damping 30; `soft`: stiffness 220, damping 26), the standard durations and a `buzz(ms)` haptic helper (`navigator.vibrate`, a no-op where unsupported). No screen defines its own springs.
- App root: `LazyMotion` + `MotionConfig reducedMotion="user"`.
- Screen transitions: the routed screen in `App.tsx` is wrapped in `AnimatePresence mode="wait"`. It slides and fades about 40 px with a slight blur, using the `soft` spring. Focus moves to the new screen's `h1`.
- Buttons: primary buttons press down slightly (`whileTap` scale 0.96). The arrow on the main call to action nudges gently.

**Onboarding: "Start with you, then add your family"**
This replaces the empty Home state ("Set up your family") and the first step of `Setup` for a new family. Later edits stay in `Setup`/`Family`.
- "You" is already in the list (relation `self`).
- Chips add members: Spouse, Mom, Dad, Sibling, Family HUF. Children are not offered (minors are deferred). Tapping a chip flies it into the list as a card (shared `layoutId`). × removes the member.
- A green "Up to … of tax-free room for the family" card shows members × the yearly exemption (from `rules`, not hard-coded), with a small line "before any gains already booked this year". It is a ceiling, not a promise. It springs to the new figure on each change, with one marigold bar segment per member.
- The Continue button appears once at least one other member is added. Before that, a hint says: "Add at least one person to see what the family saves together." A quiet "Just me for now" link continues without adding anyone, so a solo user is never pushed into adding a placeholder member who would then get room and gift moves (Claude's call, after guardrail review).
- **What a card asks (founder's decision):** tapping a chip opens a short card with **name, date of birth, "Lives in India" (ticked by default) and the consent tick** (the same residency box and DPDP consent `PersonFields` asks today). Residency is on the card because `canGift` only blocks a gift when `resident === false` and `needsSetup` never asks about it later: without it, a gift to a member living abroad could be suggested. The **Family HUF** card also asks **who its members are** (coparceners), because clubbing (s.64 / s.99(3) handling in the engine) depends on it. Relation comes from the chip. Income, PAN, regime and carried-forward losses are asked later, through the existing "Finish family setup" banner (`needsSetup`). A member can't be saved without the fields on its card, and the engine's current defaults apply to everything else until then.

### B. Import clarity

The logic exists today (`importGuide.ts` works out each account's steps, `successDiff` says what a file changed). This piece changes how it is shown.
- **"Where's the file?" before the drop zone.** A broker switcher (Zerodha / Angel One / mutual funds via CAS / other), with a sliding pill, shows the numbered steps to fetch the file. The steps come from the existing guide's `where` text, revealed one by one. The privacy line stays: files are read on this device and never uploaded.
- **One card per file, with a clear finish.** The card drops in → shows a reading bar → the icon turns into a drawn green tick with a pop → a line "Read ✓ 42 trades · 11 holdings" (from the existing `Success`) and the **member tag** it was filed under. A short haptic buzz plays on the tick. Errors and password prompts keep their current wording and get a shake instead of a tick.
- **All done.** Once every member's guide reports `done` (`MemberGuide.done` in `importGuide.ts`, which already treats `next`, `later`, old data and undated funds as blocking, and is false for a member with no account yet), a dark toast says "That's everything we need" with the call to action "See what the family saves" → Plan.

### C. The savings moment and living plan

**The figure (founder's decision): gains made tax-free.** The demo's "₹18,400 of tax the family won't pay this year" is *not* what the engine produces, and must not ship. The Plan headline today is `gainDone` of `gainTotal` from `planView`: an amount of **gain** made tax-free, not tax. Harvest savings (`laterSaving`) are worth "up to" an amount only in a later high-gain year, and `nowTotal` (cut from this year's tax) is often ₹0. So:
- The big number is **`gainTotal`**, labelled "of the family's gains can be made tax-free this year (estimated)".
- The **basket's fill level is `gainDone / gainTotal`**. It fills as moves are marked done, and a full basket means "Harvest done".
- `nowTotal`, when above zero, shows underneath as its own line ("₹X cut from this year's tax, estimated"). The existing `laterSaving` sentence stays below, with its "up to … only in a year" wording.

**The payoff moment** plays at the top of Plan, with two triggers:
- **The reveal:** when `gainTotal` has gone *up* enough since the last reveal (exact rule in "When the reveal plays") (the last revealed figure is kept on the device; see "When the reveal plays"). This usually happens right after an import. Sequence, about 2.5 s and never blocking (the moves list is usable at once): a short "Adding up the family's lots…" line with each member ticking in → the figure climbs fast, slows, overshoots slightly with a spring and settles → glow → a stronger haptic buzz. Otherwise the figure shows at rest. It never replays on every visit.
- **The fill:** each time a move is marked done, grains and coins fall into the wheat basket, which squishes as they land and rises to the new `gainDone / gainTotal` level, with a small buzz. Un-marking a move lowers it again, without a celebration.
- **Share:** "Copy this to share" copies one plain line, and the wording follows the figure so it never claims more than is done:
  - once `gainDone` is above zero: "₹X of family gains made tax-free this year (estimated, via Harvesting)", where X is `gainDone`;
  - before anything is done: "₹Y of family gains can be made tax-free this year (estimated, via Harvesting)", where Y is `gainTotal`.
  Nothing else leaves the device. Hidden for the sample family and in viewing mode.
- Reduced motion: the figure, basket level, label and share button appear at once; no grains, glow or count.

**Living plan**
- Move cards enter staggered, and re-sort with `layout` when the family or moves change.
- **Swipe right to mark a move done**, which writes the same `state.done` the current tick writes. The card tints green, shows "✓ Done" and slides out, and a progress bar fills. The existing tick or button stays as the accessible alternative. Undo is offered in the toast.
- When every move is done: "Harvest done. Nicely handled. See you next March."
- Room meters keep their current fill behaviour, moved onto the shared springs.

## How it fits every screen

Each routed screen in `App.tsx`, and the sections shown inside them. "Shared" means the screen transition, button press and focus rule from piece A, and nothing more.

| Screen / section | Motion | Copy and guidance | Notes |
|---|---|---|---|
| **Home** (`#home`) | Shared. Member cards enter staggered (cap 8). After the first reveal on Plan, the builder may add a small basket at its current level (see Left to the builder). | Empty state is replaced by onboarding (piece A). With a family: one line naming the next step ("Add your family's files" until any import, then "See what the family saves"). | `FirstRunNotice` keeps its place and wording and must be acknowledged before onboarding chips are usable; it gets the shared fade only. `SinceClose` (history since last visit) fades in; no count-up, because those figures are past, not new savings. |
| **Onboarding** (Home empty + `#setup` step 1 for a new family) | Piece A. | Piece A. | Setup steps 2–3 keep today's layout with the shared transition between steps and a slim step bar. |
| **Setup** (`#setup`, existing family) | Shared; step-to-step slide. | Unchanged. | Editing a member here never triggers a reveal by itself; a reveal happens only when Plan's `gainTotal` rises (see the matrix). |
| **Family** (`#family`) | Member list re-sorts with `layout`; adding or removing a member animates the list and the room card from piece A (reused). | Room card line as in piece A. | `consentLabel` text stays as is. Removing a member asks for confirmation as today; the card collapses after the answer, never before. |
| **Member** (`#member-<id>`) | Opens from its Home card with a shared `layoutId` (card expands into the page). Sections fade in. Room meters fill on the shared spring, first view only. | Section headings unchanged. | **FundsToCheck** and **UnknownTerms** live here. Answering one may unlock or change moves; the answer saves with a small tick and buzz. Any figure change shows on Plan through the reveal rule, not here. FundsToCheck keeps its `SEEN_KEY` behaviour. |
| **Import** (`#import`, `#import-<id>`) | Piece B. Member pills slide (shared pill from the broker switcher). | Piece B. | Password-locked files (Angel One holdings) prompt as today; a wrong password shakes the field. Read errors keep their wording and shake the file card. The toast never covers the privacy line. |
| **Plan** (`#plan`) | Piece C. | Piece C. `Disclaimer` stays at the foot, unchanged. | **Placement** section (place_sip / place_holding) sits below the moves, enters with the list, and is outside the basket: no swipe-to-done, no grains. Its own controls keep today's behaviour. |
| **Simulate** (`#simulate`) | Planned-sale rows enter and leave with `AnimatePresence`; the room left after the sale springs to its new value (no celebration: it is a what-if). | Unchanged. | Saving planned sales changes `plannedSales`, which may lower `gainTotal`; that never animates the basket down with a flourish (see matrix). |
| **About** (`#about`) | Shared only. | Unchanged. | — |
| **Account** (`#account`) | Shared only. Sign-in and 2FA forms get the field shake on error. | Unchanged. | No celebration or haptics on security screens. |
| **Admin** (`#admin`) | Shared only. | Unchanged. | Viewing a family puts the app in viewing mode (see below). |
| **InviteOnly** (cloud `not_invited`) | Fade only. | Unchanged. | Shown in place of the app; nothing else animates. |
| **Stale deploy** (`staleDeploy` reload) | None. | Unchanged. | A reload must not replay the reveal: the last revealed figure is already stored. |
| **SampleBanner** (Home, Import, Family, Plan) | Fade. | Unchanged. | See "Sample family" below. |

## How it fits every engine feature

The basket and reveal read only what `planView(fam, records)` already returns. No engine change. This table is the contract the builder tests against.

| Engine feature | Counted in `gainTotal`? | Swipe to done? | Basket / reveal effect |
|---|---|---|---|
| `harvest_gain` (open) | Yes | Yes | Marking done fills the basket by its `taxFreeGainOf`. |
| `gift` (open) | Yes | Yes | As above. Clubbing notes on the card are unchanged. |
| `switch_direct` (when `now`) | Yes, its `taxFreeGain` | Yes | Fills by `taxFreeGain`. `feeSavedPerYear` stays a separate line on the card and is never added to the basket. |
| `switch_direct` (when `wait` / `next_year`) | As `planView` counts it today | No (not actionable yet) | Card shows its date; no fill. |
| `harvest_loss` | Toward `nowTotal`, as today | Yes | Never fills: `taxFreeGainOf` is always 0 for a loss harvest. Marking done gives a tick and buzz with no grains, and the `nowTotal` line updates on the spring. |
| `wait` | As today | No | Card is calm (no arrow nudge); shows its date. |
| Dated moves (`date`, `buyOn`, `datedMoves`, day picker, `LastSafeDay`, `CalendarButton`) | As today | Yes, once actionable | Choosing a day re-sorts the list with `layout`. Calendar button unchanged. |
| `noRoom` | No | No | Shown muted, as today. Never fills. |
| `isMarked` (`oldData` or `roomMayBeSmaller`) | No (left out of the headline), **open or done** | Yes, the user can still mark it done | Marking done writes `state.done` and a record as today, adds **no grains** and does not change the fill. This needs one UI change: `planView` (`ui/plan.ts`) today drops only `noRoom` from done moves, so a marked move marked done would enter both `gainDone` and `gainTotal` and replay the reveal. `doneMoves` must also drop `isMarked` moves, with a unit test. `ui/plan.ts` is UI, so the no-engine-change non-goal holds. The card says why, using its existing note. |
| `approx` | As today | Yes | Figure keeps its "about" wording in the card and in the share line if it dominates. |
| `detected_done` (seen in a statement) | Yes, in `gainDone` | No: card shows "Done, seen in your statement" and the swipe is disabled (as `seenDone` disables the tick today) | When an import detects done moves, `gainDone` rises. On the next Plan visit, if `gainDone > lastSeenDone` (see below) and the rise did not come from a swipe on this device, the basket fills to the new level with grains, once. |
| Marked done by hand → undone | — | Swipe back or tap the tick | Basket lowers on the spring; no grains, no buzz. A `statusRecord('undone')` is appended exactly as the tick does today. |
| Placement (`place_sip`, `place_holding`) | No (`isPlacement`) | No | No basket effect. |
| `needSoon`, `taxTypeOverrides`, `termAnswers`, `confirmedSips`, carried-forward losses, income | Through the engine as today | — | Any of these can change `gainTotal`. A rise triggers the reveal on the next Plan visit; a fall updates the figure at rest with no motion beyond the spring. |
| Season help (`alerts.seasonHelp`) | — | — | Unchanged wording; enters with the shared fade. |

**When the reveal plays (precise rule).** On Plan, once prices have settled (`marketSettled`) and `planView` has its result: if `gainTotal` is above `lastRevealed` by at least 10% or ₹25,000, whichever is smaller, play the reveal from `lastRevealed` to `gainTotal`, then store `gainTotal`. A smaller rise (such as a day's price move) updates the figure at rest and stores it. If `gainTotal` fell, store the new value silently. First ever visit: `lastRevealed` is 0, so the first import with any countable move plays it. The threshold is Claude's call, so nightly prices don't replay a 2.5 s moment on most up-days.

**Where `lastRevealed` and `lastSeenDone` live (Claude's call).** Two numbers, kept on this device only and outside `AppState`, so the saved-family shape and cloud sync stay untouched (GUARDRAILS saved-families rules). They are money facts about the family, so they are **not** kept in plain `localStorage`: they go in the device's encrypted store (`storage/device.ts`) as a device-only side value that is never synced. If that store can't hold a side value without changing the saved shape, the builder raises it before building. A device holds one own family today (there is no family id). Both values are cleared whenever the family on the device is replaced: "Start your own family", restoring a backup, picking the cloud copy in a conflict, and signing out. Viewing mode never reads or writes them. A second device plays the reveal once on its own; that is accepted.

## App states

- **Sample family (`isSample`).** Everything animates, including the reveal and the basket, because demos are the point. `lastRevealed` is not stored for the sample, so every demo plays the reveal. "Copy this to share" is hidden for the sample (its numbers aren't anyone's). `startOwnFamily` leads into onboarding.
- **Viewing mode (admin views a family, `viewedContext`).** Read-only: swipe-to-done is off, no reveal plays, nothing is stored, no haptics, and "Copy this to share" is hidden (another family's figure must not be copied out). Ticks behave as today: they stay tappable, and `update` shows the "Read-only" toast. The figure and basket show at rest.
- **Cloud sync and other devices.** A move marked done elsewhere arrives through sync; the basket rises to the new level on the spring with no grains (the celebration belongs to the device where it was done).
- **Offline / local only.** No difference; all motion is local.
- **Reduced motion (`MotionConfig reducedMotion="user"`).** Every state change is instant with the same text. Haptics also off. Swipe still works but snaps; the tick is always present.
- **130% font scale.** The big figure wraps below the basket rather than shrinking past 40 px; toasts grow in height, never truncate.
- **Long families (6+ members, 30+ moves).** Stagger capped at 8; onboarding room bar segments shrink but each member keeps one.

## Calls made after the builder check

Marked as Claude's calls; the founder can overrule any of them.

- **Continue on onboarding goes to Import.** Setup steps 2–3 (income, carried-forward losses) stay where they are, reached through the existing "Finish family setup" banner (`needsSetup`). The Home empty state keeps "Show the sample family" as a secondary button.
- **Import picks the member first.** Import stays routed per member (`import-<id>`). A row of member pills at the top switches between them. Before a member has any account, the "Where's the file?" switcher shows fixed per-broker steps (a small static table added beside `importGuide.ts`). Once an account exists, it shows that account's real guide steps.
- **The "That's everything we need" toast follows `MemberGuide.done` for every member** (changed after guardrail review: guide steps have no `open` status). A member with no account yet keeps it away, and so do `later` steps, old data and undated funds, exactly as `done` works today. Only `suggestion` steps don't block it. A holdings step that reopens because it went stale removes the toast until it is done again.

## Calls made after the guardrail review (PR #98)

Each fixes a guardrail finding; the founder can overrule any of them.

- **Residency on the member card**, ticked by default, so no gift goes to a member living abroad (§1).
- **Marked moves stay out of the basket even when done**: `planView` drops `isMarked` from done moves, with a test (§1, old data is marked).
- **Share wording follows the figure**: "made tax-free" only for `gainDone`; "can be made" for `gainTotal` (§6).
- **The toast reuses `MemberGuide.done`** for every member.
- **Share hidden in viewing mode** (§4).
- **The reveal's two numbers are kept in the encrypted device store**, never synced, and cleared whenever the family is replaced.
- **A reveal threshold** (10% or ₹25,000, whichever is smaller), so price moves don't replay it.
- **"Just me for now"** lets a solo user through onboarding.
- **The room card says "Up to"** and notes that gains already booked use some of the room.

## Left to the builder

- Exact grain count, basket artwork and timings, within "about 2.5 s, never blocking".
- Which Plan moves get stagger vs instant entry on long lists (cap the stagger at about 8 items).
- Haptic lengths.
- Whether Home also shows a small version of the basket after the first reveal.
- Test approach. Logic (when the reveal plays, basket level, the room total, swipe writing `done`) gets unit tests. Motion itself is checked by running the app.
