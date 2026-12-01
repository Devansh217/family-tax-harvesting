# Epic H mockups: what the screens should look like after the review

**For:** epic H (#110) and its pieces #104 (H1), #105 (H2), #106 (H3), #108 (H5), #34 (E1).
**From:** the round 2 design review, 1 Dec 2026. Updated 2 Dec 2026 for #105.
**Status:** reference mockups, not code. Where this file and the design doc (PR #98) disagree, the design doc as signed off in #104 wins. Raise the gap on #110.

The boards in `boards/` are the source for the mockups. They are design-canvas files (`.dc.html`) and **do not render if you open them alone**: they need the canvas page that loads them. Read this file for the design. Read the boards for exact markup, CSS and timing code.

All names and figures are a **sample family** (Arjun, Meera, Ravi). They are illustrative and do not come from the tax engine.

The figures follow the engine's rules, so a build from this spec should land on the same numbers:

- **Tax rate:** tax saved uses 12.5% plus 4% cess, which is 13% (`ltRate`).
- **Approximate cost:** a move on approximate cost leaves 10% of the room spare (`gain × 1.1 ≤ ₹1,25,000`). Arjun's move is ₹1,13,636, not ₹1,25,000.
- **Flagged moves:** Meera's ₹90,000 is left out (#105). The headline is ₹1,13,636 + ₹1,25,000 = ₹2,38,636.
- **Dates:** FY 2026–27, so March 2027. The last safe day to sell is Fri 26 Mar 2027, because 27 Mar is a Saturday.

## The look

The after boards use the visual language of the motion spike (the "Harvest Moment" demo), with the review's changes.

| Token | Value | Use |
|---|---|---|
| ground | `#F5F3ED` | page |
| surface | `#FFFFFF` | cards |
| sunk | `#EFECE3` | "Why?" bodies, empty basket |
| ink / ink-2 | `#1C2A20` / `#5B5A4F` | text / muted text |
| line / track | `#E7E3D8` / `#ECE9DF` | dividers / empty bars |
| room / room-ink / room-soft | `#4A7C59` / `#33603F` / `#E5EFE6` | fern: fills, figures, avatars |
| time / time-soft | `#A33E24` / `#FAE6DE` | deadlines, flags, warnings |
| plan | `#2E4C9E` | links, "Why?", focus ring |
| accent (marigold) | `#F9A620` | **bonus stripes only.** Never a fill, never the basket |

- **Type:** Fraunces (display: brand, h1, figures), Public Sans (body, 15px; secondary text 13–14px, never below 13).
- **Card shadow:** `0 1px 2px rgba(28,42,32,.05), 0 8px 24px -12px rgba(28,42,32,.18)`, radius 14.
- **House curve:** `cubic-bezier(.16,1,.3,1)`.
- **Header:** wheat mark in a 26px fern square, "Harvesting" in Fraunces 19px.
- **Kicker:** 12px, weight 700, letter-spacing .08em, uppercase, room-ink.
- **Figure:** Fraunces 44px (not the spike's 56px), always read as part of a sentence.
- **Toast:** ink background, white text, radius 14.
- **CTA:** full width, 54px tall, fern, radius 16.

## Boards

### 1. Plan today (`Main.dc.html`)

The current Plan screen, with its problems flagged. It shows about 140 words before the first move, the "not a recommendation" line three times, 13px body text and four different disclosure styles. This is the "before" for #34.

### 2. Plan after the review (`PlanAfter.dc.html`, interactive)

From top to bottom:

1. **Adding up** (first view only, skippable): sprout circle, "Adding up the family's lots…", one card per person ticking on every 150ms, Skip.
2. **Basket hero:** the plan's own meter.
   - A pale fern "possible" layer (`#CFE0D3`) and a fern "done" layer.
   - Each layer rises over 450ms on the house curve.
   - One glow at 0.3 opacity when the count-up lands. Nothing loops.
3. **Headline:**
   - Kicker "This plan can make".
   - The figure **₹2,38,636** as a button: it counts up over 1.1s ease-out-expo and lands exactly. The final value is in the DOM from the start.
   - Then "of gains tax-free this season, estimated." and "Tap the figure to see how it adds up."
4. **Tax-later card:** "Worth up to ₹31,023 in tax later, in a year your gains pass ₹1,25,000." with a "Why later, not now?" disclosure.
5. **Deadline chip:** "Last safe day to sell: Fri 26 Mar" (time colours).
6. **Your moves:**
   - "Tick, or swipe right", then a progress bar.
   - Then "₹X made tax-free · n of 2 counted moves", with the figure-changed cue (below).
7. **Move cards:**
   - Each card has a tick (44px target), the title, the person and broker, the sell and buy-back dates, a flag line if any, "Why?", and the amount with "tax-free" and an "about" pill when the cost is approximate.
   - Swiping right reveals a fern track with a tick and the word "Done".
8. "2 lots left out: purchase date unclear. Fix on Meera's page"
9. One disclaimer, centred, at the foot.
10. **"How it adds up" sheet** (opens from the figure):
    - One row per move, with avatar, label and amount.
    - The total is ₹2,38,636.
    - Below it, a line on why Meera's move is left out and why Arjun's figure is approximate.

**Flagged moves (#105):** Meera's move carries "Room may be smaller: gains booked since 1 Apr aren't counted. Import this year's tax P&L before acting."

- It is left out of the figure, the basket, the progress bar, the done figure and the move count, whether it is open or done.
- Its amount is muted and reads "not counted". Once ticked it reads "done, not counted".
- Once ticked, a line appears under the done figure: "Meera's move is done but not counted: her room may be smaller. Import this year's tax P&L to count it."
- Its toast reads "Marked done. Not counted until this year's tax P&L is in."
- In the sheet its amount is struck through with "Not counted: room may be smaller".

### 3. Home after the review (`Home.dc.html`, interactive)

- **Header:** a bell button reading "4 to look at".
- **Kicker:** "Sample family · FY 2026–27".
- **h1:** "Your family can make ₹2,38,636 of gains tax-free before 31 March." Under it: "Meera's ₹90,000 isn't counted until this year's tax P&L is in."
- **Fern room card:**
  - Label: "Tax-free room left this year".
  - The figure at 40px.
  - One white bar split by person (no marigold).
  - The line: "₹1,25,000 a person each year. Meera's may be smaller: her gains since 1 April aren't imported yet."
- **Person cards:** avatar on room-soft, name, a sub line, and the room left.
- **Non-resident warning:** stays inline on the page (time-soft background). It is a tax-safety note, so it is never only in the panel.
- **CTA:** "See the plan →". The arrow does not animate.
- **Panel:**
  - Opens from the bell and drops 8px over 220ms on the house curve.
  - Items run newest first. Each has a coloured dot, title, one line, "Why?" and a 44px dismiss.
  - The items:
    - Ravi's moves need a CA first;
    - 2 funds to check;
    - Meera: 2 lots left out;
    - Keep some cash aside.
  - When all are dismissed: "Nothing to look at. Tax-safety notes stay on their pages."

### 4. Harvest done (`Done.dc.html`)

- Full fern basket.
- Kicker "Harvest done · all moves ticked".
- The figure **₹2,38,636** with "of gains made tax-free this season, estimated."
- A full progress bar.
- Three ticked move cards. Meera's amount is struck through, with "not counted" under it.
- **"What's left" card:**
  - Import Meera's tax P&L.
  - Check each sale in the broker's tax P&L.
  - Import new statements.
  - The room resets on 1 April.
- **Toast:** wheat icon, then "₹2,38,636 of gains made tax-free this season. Meera's move counts once her tax P&L is in." It fades in and rises 8px over 200ms.
- **Not on this board:** trophy, emoji, confetti, marigold fill, "Nicely handled" or a share brag.

### 5. Motion values (`Motion.dc.html`, interactive)

Each spike motion is shown against its reviewed value, with a ×4 slow-motion toggle. The reviewed values:

| Motion | Spike (rejected) | Reviewed |
|---|---|---|
| Figure count-up | Spring, bounce 0.5; passes the true total and settles back | 1.1s ease-out-expo, lands exactly; final value in the DOM from the start |
| Screen change | mode "wait": x −40 with 4px blur out, then x 40 in; about 550ms before Plan is readable | popLayout: 120ms fade out while the next screen fades in over 160ms, y 8 → 0, no blur |
| Tick | scale [0, 1.3, 1] over 450ms | scale [0.6, 1.1, 1] over 280ms on the house curve; the tick path draws in 250ms |
| Figure changed | Member Today/After, Home open gain, Simulate verdict and the Plan meter change silently | One shared cue: 200ms digit cross-fade, one fern underline flash at 0.3, an aria-live sentence |
| Ending | Trophy emoji, marigold fill, spring pop | Calm ink toast stating the figure; fades and rises 8px over 200ms |
| Grains | 18 gold coins, 540° spin, 1.2s, marigold basket | 7 fern grains, at most 80° turn, done in under 700ms |

## Interaction values on the Plan board

- **Swipe to mark done:**
  - 24px dead zone, then the direction locks to the larger axis. A vertical lock lets the page scroll.
  - The threshold is max(120px, 40% of the card width). A 10ms vibration plays on crossing it, and the label changes to "Let go to mark done".
  - Released past the threshold, the card exits to the right over 200ms ease-in, then is marked done.
  - Released before it, the card snaps back over 250ms with `cubic-bezier(.34,1.3,.64,1)`.
  - The tick stays the main control; swipe is a shortcut.
- **Toasts:**
  - "Marked done. Tap the tick again to undo."
  - "Marked not done."
  - On the last move: the full-season line.
  - Each lasts 3.5s.
- **Reduced motion:** every animation and transition is off. The count-up shows the final value, the grains are hidden, and the "adding up" step is skipped.
- **Focus:** a 2px `plan` outline with a 2px offset on every control.

## Copy rules these boards follow

Warm and plain, with family-account framing. "Gains made tax-free", not "savings". Estimates are labelled "estimated" or "about". Each screen has one disclaimer, at the foot, and tax-safety warnings stay on the page.
