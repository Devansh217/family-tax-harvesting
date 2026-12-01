# Design system v1 — "Quiet ledger"

**Status:** Draft for review · **Date:** 14 Nov 2026 · **Screens:** [design canvas](https://claude.ai/artifact/7FhQUhEnD1UrW5sLcYsVQG)

## 1. Principles

1. **One number first.** Every screen leads with the single figure that matters there (family room left, saving on this move, tax on this sale), written as the start of a sentence, never as a label-over-number stat tile.
2. **Rupees, not percentages.** Savings and tax are always shown in ₹, in Indian grouping (₹1,25,000; ₹4.95 L above 1 lakh in summaries).
3. **Calm, then urgent.** The palette is quiet most of the year. Terracotta appears only for time pressure (days left, lots about to turn long-term).
4. **Show the arithmetic.** Any number can be tapped to see how it was computed. Trust comes from transparency, not branding.
5. **Never pretend to trade.** The app explains and checks; the broker app executes. No "Sell" buttons, only "Add to plan" and "Mark done".
6. **Fast is a feature.** No spinners on navigation. Skeletons only on first load; after that, cached data plus a quiet "Updated 2 min ago".

## 2. Tokens

### Colour (Botanical: cream, fern and marigold, light only)

Chosen 29 Nov 2026, replacing white and gold (14 Nov 2026), whose darker gold read olive-brown in meters. Based on theme-factory's Botanical Garden. There is no dark theme; the app stays light even when the device is in dark mode.

| Token | Value | Use |
|---|---|---|
| `ground` | `#F5F3ED` | App background, cream |
| `surface` | `#FFFFFF` | Cards, sheets |
| `sunk` | `#EFECE3` | Table headers, notes |
| `ink` | `#1C2A20` | Primary text, figures, primary buttons |
| `ink-2` | `#5B5A4F` | Secondary text (6.3:1 on cream) |
| `line` / `line-strong` | `#E7E3D8` / `#D6D1C3` | Dividers, field borders |
| `track` | `#ECE9DF` | Empty part of meters |
| `room` | `#4A7C59` | Free room fill, logo tile (fills only; text on it is white, 4.9:1) |
| `room-ink` | `#33603F` | Room and saving figures as text (7.3:1 on white) |
| `room-soft` | `#E5EFE6` | Saving chips, banners, verdicts |
| `plan` / `plan-soft` | `#2E4C9E` / `#E6ECF8` | Planned room, links |
| `used` | `#857F70` | Used room (fill only; 3.3:1 against `track`) |
| `accent` / `accent-soft` | `#F9A620` / `#FDEBC8` | Marigold: bonus-room stripes only (fill, never text) |
| `time` / `time-soft` | `#A33E24` / `#FAE6DE` | Days left, wait alerts (terracotta, kept apart from green and marigold) |
| `tax` / `tax-soft` | `#B3261E` / `#FBE6E3` | Tax due beyond room |
| `club` / `club-soft` | `#5C4A86` / `#EEEAF6` | Clubbing tags |

Meter segments differ in lightness as well as hue (used grey-beige, planned navy, free fern green, bonus marigold stripes). Used and free are close in lightness, so they rely on hue, the 2 px gap between segments and the amounts written beside every meter.

### Type

| Style | Font | Size / line | Use |
|---|---|---|---|
| Display | Fraunces 700 (optical size auto) | 44/50, tabular figures | The one number per screen, written as part of a sentence |
| Title | Fraunces 700 | 28/34 | Screen titles |
| Heading | Public Sans 600 | 16/22 | Card titles |
| Body | Public Sans 400 | 15/22 | Text |
| Figure | Public Sans 600, `tnum` | 15/22 | Amounts in lists, right-aligned |
| Label | Public Sans 600 | 12/16, +0.02em | Section labels, meter legends |

Chosen 29 Nov 2026 with the Botanical colours, replacing Bricolage Grotesque and Hanken Grotesk: Hanken has no ₹ glyph, so every ₹ in body text fell back to a system font. Fraunces and Public Sans both carry ₹ and tabular figures, and are bundled through `@fontsource` (the CSP allows only self-hosted fonts). Inter was rejected as too generic for a consumer brand. Minimum text 12 px; parents use the app too, so Dynamic Type / Android font scaling is supported up to 130% without truncating figures.

### Space, shape, motion
- 4 px base grid; screen gutter 20 px; card padding 16 px; gap between cards 12 px.
- Radius 16 px cards, 12 px inputs, 999 px chips and meters.
- Touch targets ≥ 44 px.
- Motion (`prototype/src/ui/motion.ts` holds every value used from script; `styles.css` holds the CSS-only ones: button press 100 ms, section stagger 160 ms with 40 ms steps, the figure underline fade 600 ms, meters 450 ms. No screen defines its own):
  - **House curve** `cubic-bezier(.16,1,.3,1)`. **Durations:** tap 100 ms, exit 120 ms, enter 160 ms, cue and toast 200 ms. **Springs:** `snappy` (420/30) for re-sorts, `soft` (220/26) for expansions.
  - **Screens** cross-fade: the old one fades out over 120 ms while the new one fades in over 160 ms, rising 8 px. No blur, no sideways slide, never a wait between them. Focus moves to the new screen's heading.
  - **Buttons** scale to 0.97 over 100 ms on press. No hover lift.
  - **Toast** fades in and rises 8 px over 200 ms. It can carry one action ("Undo"); with an action it lasts 5 s, without 3.5 s. A new toast replaces the text in place.
  - **Figure changed:** a money figure that changes on screen cross-fades its digits over 200 ms, flashes one fern underline at 0.3 opacity and is read out once (polite). No counting, no overshoot.
  - **Home card → Member page:** the avatar grows from the card into the page header (340 ms, house curve), then the sections rise in 40 ms apart.
  - **Lists** (Family rows, onboarding cards) slide on `snappy` when a row is added or removed; more than 12 rows moving cross-fade instead.
  - Meters fill in CSS on the house curve (450 ms) on first view only.
  - **Reduced motion:** every movement is off. Values show at once.

## 3. Signature components

| Component | Anatomy | Notes |
|---|---|---|
| **Room meter** | Pill track split into Used / Planned / Free, value right-aligned ("₹1,05,000 free") | The product's visual signature. Used in member rows (8 px), member header (14 px) |
| **Family stack** | One horizontal bar made of each member's free room, labelled with initials | Home hero: shows at a glance who holds the room |
| **Countdown chip** | Amber chip "137 days left · FY ends 31 Mar" | Turns solid amber under 30 days |
| **Move card** | Member avatar · what to do ("Sell and rebuy 210 units") · saving chip · state control | Kinds: Harvest gain, Harvest loss, Wait, Gift |
| **Saving chip** | Green soft chip "Saves ₹16,250" | Always the right-most element in a move |
| **Member avatar** | Initials on a tint unique per member, consistent across screens | Never photos (privacy, parents' accounts) |
| **Source row** | Logo-free text label of source, last sync, status dot | No broker logos (no endorsement implied) |
| **Explain sheet** | Bottom sheet showing the arithmetic for any figure | Opened by tapping a figure |

## 4. Screens in the canvas

1. **Connect** — onboarding, data sources, privacy promise.
2. **Home** — family room, days left, saving available, member rooms, top moves.
3. **Member** — one person's room meter, gains booked, lots turning long-term.
4. **Plan** — moves grouped by kind, checklist, saving achieved.
5. **Simulate** — sell amount → tax per member, best seller highlighted.
6. **Family** — members, consent, clubbing tags, invite.
7. **System** — tokens and components on one board.

All sample data is illustrative: a five-member family (Arjun the Owner, Meera his spouse, Ramesh and Sunita his parents, Kabir his 19-year-old son).

## 5. Copy rules

- Sentence case everywhere. Verbs on buttons ("Add to plan", "Mark done").
- Say what happens, not what it is called: "Sell and buy back the next day" beside the technical "harvest gain".
- Every move ends with the same footnote: "Planning estimate, not advice. Check large moves with a CA."
- Dates as "31 Mar", money as "₹1,25,000"; "₹4.95 L" only in summaries.
