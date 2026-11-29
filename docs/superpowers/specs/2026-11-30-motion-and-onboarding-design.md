# Motion, onboarding and the savings moment

30 Nov 2026 · Design, approved in conversation with the founder; awaiting sign-off on this write-up.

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
- Bundle: PR #6 cut the bundle by 26%. Motion is loaded with `LazyMotion` + `domAnimation` and the `m` component, so the first page adds roughly 5 KB and features load after. `domMax` (drag and layout) loads only on screens that use it. Report the before/after bundle size in the PR.
- CSP (`csp.ts`) allows `style-src 'unsafe-inline'`; Motion writes styles through the CSSOM. No CSP change is expected, but `csp.test.ts` must still pass.
- Accessibility: `MotionConfig reducedMotion="user"`; every gesture has a tap or button alternative; focus is kept across screen transitions; text works at 130% font scale (DESIGN.md §2).
- `docs/DESIGN.md` "Space, shape, motion" is rewritten to describe the new motion system (springs, durations, when celebrations play).

## Voice

Warm, plain and short, the way a sharp friend who knows tax would talk. Headings speak to the family ("Add your family's files"). Member names appear as tags on files and moves, never as the subject of the flow. Examples that worked in the demo:

- "Start with you, then add your family"
- "Each person, and a family HUF, can take up to ₹1.25 lakh of long-term gains tax-free every year. Everyone you add brings their own room."
- "All 3 files read. That's everything we need."
- "Estimated tax the family won't pay" / "That money stays with the family this year."
- "Harvest done. Nicely handled. See you next March."

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| 1 | Plain CSS animations and the View Transitions API, no library | Lightest. Hard to animate things leaving the screen, lists that re-sort, shared elements and drag gestures. |
| **2** | **Motion library (picked)** | About 35 KB in full, cut to about 5 KB up front with `LazyMotion`. Handles exits, layout re-sorts, shared elements, gestures and springs, with all of the tuning in one place. |
| 3 | Lottie illustrated animations | Richest single scene, but needs art made or licensed, heavy files, and a canned feel on repeat. |

The founder picked option 2 for its room to grow: plan moves re-sort when the family changes, members expand into their pages, moves get swipe-to-done, and one place controls "bounciness" for the whole app. A throwaway demo of all three pieces was built and approved: https://claude.ai/artifact/VFgV2J239yFk3AXvcZRzHp. Its source is kept for reference in `docs/superpowers/specs/2026-11-30-motion-spike/` (throwaway code: copy ideas, not files).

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
- A green "Tax-free room for the family" card shows members × ₹1.25 lakh (from `rules`, not hard-coded). It springs to the new figure on each change, with one marigold bar segment per member.
- The Continue button appears once at least one other member is added. Before that, a hint says: "Add at least one person to see what the family saves together."
- Each card needs the details the engine requires for that member (see Open questions on which ones are asked here and which later).

### B. Import clarity

The logic exists today (`importGuide.ts` works out each account's steps, `successDiff` says what a file changed). This piece changes how it is shown.
- **"Where's the file?" before the drop zone.** A broker switcher (Zerodha / Angel One / mutual funds via CAS / other), with a sliding pill, shows the numbered steps to fetch the file. The steps come from the existing guide's `where` text, revealed one by one. The privacy line stays: files are read on this device and never uploaded.
- **One card per file, with a clear finish.** The card drops in → shows a reading bar → the icon turns into a drawn green tick with a pop → a line "Read ✓ 42 trades · 11 holdings" (from the existing `Success`) and the **member tag** it was filed under. A short haptic buzz plays on the tick. Errors and password prompts keep their current wording and get a shake instead of a tick.
- **All done.** Once every open guide step for the family is ticked, a dark toast says "That's everything we need" with the call to action "See what the family saves" → Plan.

### C. The savings moment and living plan

**The payoff moment** plays at the top of Plan:
- **When it plays:** only when the family's estimated saving has gone *up* since the last time it was celebrated (store the last celebrated figure with the family). Otherwise the number shows at rest. It never plays on every visit.
- **Sequence (about 2.5 s, never blocking: the moves list is usable at once):** a short "Adding up the family's lots…" line with each member ticking in → grains and coins fall into a wheat basket, which squishes as each lands and fills with marigold → the rupee figure climbs fast, slows, overshoots slightly with a spring and settles → glow → a stronger haptic buzz.
- **Figure:** the engine's current-year estimated saving, the same number the Plan headline uses today. It is labelled "Estimated tax the family won't pay". Later-benefit and fee savings keep their own labels and are not added in.
- **Share:** "Copy this to share" copies a plain line such as "₹18,400 of tax the family won't pay this year (estimated, via Harvesting)". Nothing else leaves the device.
- Reduced motion: the figure, label and share button appear at once; no grains, glow or count.

**Living plan**
- Move cards enter staggered, and re-sort with `layout` when the family or moves change.
- **Swipe right to mark a move done**, which writes the same `state.done` the current tick writes. The card tints green, shows "✓ Done" and slides out, and a progress bar fills. The existing tick or button stays as the accessible alternative. Undo is offered in the toast.
- When every move is done: "Harvest done. Nicely handled. See you next March."
- Room meters keep their current fill behaviour, moved onto the shared springs.

## Calls made after the builder check

Marked as Claude's calls; the founder can overrule any of them.

- **Continue on onboarding goes to Import.** Setup steps 2–3 (income, carried-forward losses) stay where they are, reached through the existing "Finish family setup" banner (`needsSetup`). The Home empty state keeps "Show the sample family" as a secondary button.
- **Import picks the member first.** Import stays routed per member (`import-<id>`). A row of member pills at the top switches between them. Before a member has any account, the "Where's the file?" switcher shows fixed per-broker steps (a small static table added beside `importGuide.ts`). Once an account exists, it shows that account's real guide steps.
- **The "That's everything we need" toast counts only `open` steps.** `later` and `suggestion` steps don't block it. A holdings step that reopens because it went stale removes the toast until it is ticked again.

## Left to the builder

- Exact grain count, basket artwork and timings, within "about 2.5 s, never blocking".
- Which Plan moves get stagger vs instant entry on long lists (cap the stagger at about 8 items).
- Haptic lengths.
- Whether Home also shows a small version of the savings figure after the first celebration.
- Test approach. Logic (when to celebrate, the room total, swipe writing `done`) gets unit tests. Motion itself is checked by running the app.
