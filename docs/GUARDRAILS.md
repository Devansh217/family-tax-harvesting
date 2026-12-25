# Guardrails

The rules every change must keep. The `guardrail-reviewer` agent (`.claude/agents/guardrail-reviewer.md`) checks each PR against every rule here; a broken rule blocks the merge. When a change makes a rule wrong, change the rule in the same PR and say why.

Paths are under `prototype/src/` unless they say otherwise.

## 1. Tax safety: a move never creates tax

The plan is the product. A family that follows a move must never pay more tax than the move says.

- **Room is the ceiling.** A harvest, gift or in-room switch books gain only inside the member's free room after booked sales, planned sales and the moves sized before it (`engine/family.ts`). Lots from a holdings file count their gain `1 + APPROX_MARGIN` times against the room (`engine/openingLots.ts`); the cushion is never spent by a later move.
- **Room needs a known income.** A member whose income isn't entered, or is the open top slab answer, gets no room: near the ₹12 L or ₹50 L line a harvest costs tax, and that income can't say how near it is (`incomeTooVagueForRoom`, #193). Gifts to members with room still go ahead. The same members get no placement (#194) and no switch that books a gain (#199), even one priced at ₹0 inside the exemption: their tax can't be sized either, so the plan asks for income as amounts.
- **Known lots only.** Moves use long-term lots with a known date and cost: never an `estimated` lot, never a short-term lot for a harvest, never an ELSS lot still locked, never a pre-Feb-2018 share missing its 31 Jan 2018 value. `approx` lots are allowed only with the cushion. One exception rests on the family's word (#180, founder decision 5 Dec 2026): shares a holdings file shows from before the tradebook, still held, count as long-term when the family answers "bought all of these before <today less 12 months>" (a `TermAnswer` with `held`, `openingLots.ts`). They become `approx` lots marked `answered`: the cushion applies, the move says it rests on the answer, they feed only gain harvests and gifts, and the file's own long-term count wins over an answer it contradicts (`heldAnswerFits`). Why: the tradebook rarely reaches back to every purchase, and a date is something people remember better than a tax term. Never a "long-term or short-term?" question, and never for funds (a SIP mixes terms; funds get the detailed CAS instead). A regular-plan fund with only guessed dates gets a switch card instead (`undatedSwitches`, #82): the fee saving and the tax both ways (guessed lots each way, dated lots on their own term, through the one tax function, after the room left), never a move, never in the season's figures, never using room.
- **Gifts follow clubbing.** A gift move goes only where `canGift` (`engine/relations.ts`) allows: a relative, not clubbed back (spouse, minor child, son's wife, HUF), resident.
- **A gift already made keeps the giver's cost and dates, on the family's word** (#31, founder decision 24 Dec 2026). When units leave one member and appear with a relative (`engine/gifts.ts`), the app asks "Did A gift these to B?" and never assumes. A yes hands B the giver's lots only when the files prove which they were (`provenGifts`): the giver's trades explain all their units, first in, first out agrees with the lots their Tax P&L lists, the gift is all B has beyond their own trades in every account, no units left B, and the history still explains everything once the gift is in it and holds the units both sides' files list (`giftsUndone`), and B's sales of the share add up to the total B's broker booked, which can't be told when the broker's cost of the gift is unknown (`computeFamily`). With no known day, no other trade on either side may have come before the last day it can be. If more units left A and no one can say where, A's own units of that share, in any account, get no move (`giverUnsure`). Any other yes is `unproven`: it changes no figure and only stops moves on B's units of that share, and gifts of it to B (long-term placement of that share stops for the whole family), so a yes is never worse than no answer. Keep it that way: don't estimate a gift's day, order or cost. Units clubbed back carry `clubbedTo`: they get no move, and a gain on them is booked, planned and simulated as the giver's (`taxedRows`), by the receiver's age on the sale date. Where the app can't tell whether a sale is clubbed, the gain counts for both. A clubbed loss counts for no one while the giver's Tax P&L still books the gift. A move on gifted units says so. A yes the files no longer support is ignored, and a no changes no figure. The giver's booked figures still count the gift as the broker does, a sale at a gain or a loss, as before the answer; taking it out is the second half of #31.
- **One tax function.** Tax comes from `taxForYear` / `summariseYear` (`engine/tax.ts`), with the set-off order, rebate, the ₹12 L line and the surcharge in one place. Rates and limits live in `engine/rules.ts` per tax year, never as literals elsewhere.
- **Broker totals win.** Where the history is incomplete, booked gains use the broker's Tax P&L (`brokerAdjustments`); a change keeps room and tax matching the broker.
- **Old data is marked.** A move on an account whose newest data is 30 or more days old, or that uses room of a member with such an account, is shown marked (`oldData`, `roomMayBeSmaller`) and left out of the Plan and Home headlines. A holdings file dates the units, not the gains booked since, so on an account with a trade history, fund statement or Tax P&L it never clears `roomMayBeSmaller`; only newer such evidence does. An account with only a holdings file is dated by that file, so an old one still raises the mark. This is the accepted exception where a move may rest on out-of-date room.
- **Worked numbers.** Every change to a tax rule or move sizing carries a test with hand-checked rupee figures.

## 2. Money and units

- Money is integer paise (`Paise`), quantities integer units × `QTY_SCALE`. Round once, explicitly, at the point of division (`prorate`, `Math.round`).
- Display goes through `ui/format.ts` (`inr`, `inrShort`, `units`).

## 3. Saved families keep working

Families live in browsers and in accounts; a deploy reaches them all at once.

- A family saved before the change loads and computes the same or better. Shape changes go through `normalizeState` (`store.ts`) with a migration test.
- Prefer repairs worked out on every compute (like `effectiveTxns`) over rewriting stored data. When a fix needs the user to re-import, the Plan says so (`planGaps`).
- Import order and re-importing the same file give the same result.
- Move ids stay stable, and `recommendations` is append-only: records are never edited or removed.
- The lazy screens survive a deploy (`ui/staleDeploy.ts`).

## 4. Privacy

- Statement files and their passwords are read in the browser only: never sent over the network, never logged, never stored. Passwords live only in component state.
- Personal data stays out of the repo and out of everything public: no names, PANs, folio or account numbers, emails or real amounts in code, test fixtures, commits, PR text, logs or `console` output. Real statements stay in the git-ignored `data/private/`; scripts over them print counts and match/no-match only (`scripts/check-private.ts`).
- No Aadhaar and no broker passwords, ever.
- Privacy copy states what the code does (who can read the account copy: see security review H3).

## 5. Security

- **CSP holds** (`csp.ts`, `csp.test.ts`): no new external origin, inline script or `eval`. pdf.js keeps `isEvalSupported: false`.
- **Untrusted input is validated:** statements, backups (`parseBackup`), CSV export (formula guard), file size.
- **Supabase:** row-level security on every table, no service key in the client, every function checks the caller. Migrations are new files under `prototype/supabase/migrations/`, never edits of applied ones.
- Open findings in `docs/security/2026-11-21-security-review.md` are not made worse.

## 6. Wording and compliance

- Moves are tax arithmetic on holdings the family already owns: sell and buy back the same security, gift, book a loss, wait, switch to the direct plan of the same fund. The app never names a new security to buy.
- Copy reads as estimates, not advice: no "you should buy", "recommended", "best fund". Every screen with a move keeps the disclaimer (`Disclaimer`).
- Plain English, short sentences, rupees in Indian grouping.

## 7. Architecture and cost

- Module boundaries hold (`boundaries.test.ts`): the engine imports only the engine; parsers and prices only the engine and packages.
- Free tier only: no paid service, API key or dependency that bills.
- Dependencies are pinned and few; a new one earns its place in the PR text.

## 8. Proof

- Behaviour changes ship with tests that failed first.
- `npm run typecheck`, `npx vitest run` and the smoke suite (`npm run test:smoke`) pass.
- A change the browser shows is checked in a browser, and the PR says how.
