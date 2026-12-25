# B5 #31: Gifts within the family

**Status:** design, 5 Dec 2026; rechecked against `main` e2dc9b6 and approved by the founder on 24 Dec 2026, to be built as two PRs · **Issue:** #31 · **Branch:** `b5-family-gifts`

## Why

When one member gifts listed shares or fund units to another, the law treats the gift as no sale for the giver, and the receiver takes the giver's cost and dates:

- **Giver:** a gift by an individual or HUF is "not a transfer" (new Act s.70(1)(b), old s.47(iii); research G2).
- **Receiver:** cost is the previous owner's (s.73(1) Table Sl. 1; G3), and the holding period includes the previous owner's (s.2(101)(c); G4).

Brokers get both sides wrong:

- Zerodha books a Console gift as an exit at that day's close in the giver's Tax P&L, and as an entry at the same price for the receiver (research B4).
- So the giver shows a gain that isn't taxed. That gain uses up their tax-free room and can show tax they don't owe.
- The receiver's units look new and short-term at the wrong cost, so the plan suggests nothing on them, though they are often old, cheap and long-term.

The plan's own "gift, then sell" moves land in the same trap once the family carries them out.

Research: `docs/research/2026-11-22-lot-dating-transfers.md` §2.2 and §4 item 2. Fresh-run finding 7 (`docs/fresh-run-notes.md`).

## What the 24 Dec recheck changed

The goals, approach 1 and "both sides" stand. A made-up Console gift (100 units bought for ₹10,000, booked by the broker as an exit at ₹25,000) was run through today's engine, and the code merged since 5 Dec was read. All changes below are **my calls** for the founder to check.

| # | Found | Change |
|---|---|---|
| 1 | Beside a tradebook, a Tax P&L is imported check-only: its exits are not stored (0 stored in the run), yet the ₹15,000 gain is still booked by the broker top-up. The exact match could never see the exit. | Check-only imports also keep exits that no tradebook sale explains (§2a). |
| 2 | When the exit is stored, `tradebookSalesMissing` (#62) reads the gift as a lost sale and asks for the trade history again, which can't help. | The gift question replaces that prompt while it is open and after a yes (§4). |
| 3 | A gift booked below cost shows a loss that isn't real (−₹3,000 in the run). The 5 Dec design left it in on a fuzzy yes, which would make room that doesn't exist. | A loss comes out on every yes; a gain only on an exact yes (§3.1). |
| 4 | The receiver is now asked "bought all of these before …?" (#180) about gifted units. A yes there fixes the date but keeps the market-price cost, so the gain is understated. | The gift question comes first for those units, and a yes covers them (§4). |
| 5 | The two holdings files have different dates. Dated at the giver's file, a gift can fall after the receiver's file, which then never sees it. | The gift is dated no later than either file (§2). |
| 6 | A same-day trade by the receiver would square off with the gift as intraday. | Gift rows skip intraday, account labels, last-trade and data-age checks (§3.6). |
| 7 | The broker total is now grouped over overlapping P&Ls and read in several places. | It is corrected once, before any of them read it (§3.4). |

## Goals

1. Spot the pattern: units leave one member, and the same ISIN appears with another member, not explained by that member's trades.
2. Ask the family, "Did A gift these to B?" Never assume: it could be a sale and a purchase.
3. **Yes:** the receiver's units carry the giver's lots (cost and dates, oldest first). When the match is exact (below), the giver's booked gain on that exit also comes out, including from the broker total the app matches. A booked loss comes out on any yes.
4. **No:** nothing changes, and the question isn't asked again.
5. Tests cover both answers, the Zerodha Console exit-at-close case, and the hand-checked rupee figures (GUARDRAILS §1 "Worked numbers").

## Non-goals

- Gifts from or to someone outside the family.
- Wills and inheritance (same tax rule, but no way to spot them yet).
- Own-account transfers between one member's brokers (research G5/G6). These are a later issue if wanted; the same ledger hand-over would serve.
- Typing a cost or date by hand for a gift (approach 3, rejected).
- Changing the broker's files or telling the family how to edit their return. The app only shows the corrected figure next to the broker's.

## Anti-goals (a failure even if it works)

- **Room overstated on a wrong yes.** The giver's gain comes out only on an exact match; on a fuzzy match it stays (GUARDRAILS §1). A loss comes out on any yes, because keeping it would add room.
- **A move on guessed units.** If the giver's lots are `estimated`, the receiver's are too: no moves.
- **A gift answer that changes a saved family that never answered.** No answer means today's figures, to the paisa (§3).
- **The same gain counted twice,** or the broker top-up adding the removed gain back.

## Approaches considered

| # | Approach | Trade-off | Verdict |
|---|---|---|---|
| 1 | **Gift answers feed the ledger.** A yes turns the giver's matched sell into a "gave away" sell. The one-pass ledger hands the giver's oldest lots to the receiver's queue, and the receiver's guessed lots for those units drop out. | Touches `ledger.ts` and `openingLots.ts`, both central. One source of truth: room, tax, moves, Simulate and the broker check all follow. | **Picked by the founder, 5 Dec** |
| 2 | Patch figures after the ledger: drop the giver's realised gain and swap the receiver's lots. | Leaves the ledger alone, but two places describe the same units; Simulate and the broker check need the same patch and would drift. | Rejected |
| 3 | Ask the receiver to type cost and date, like the unknown-term screen. | Small, but ignores the giver's lots the app already holds, adds typing, and doesn't fix the giver. | Rejected |

## Decided

- **Both sides** (founder, 5 Dec): on yes, the giver's booked gain on the gift comes out, but only on an exact match. Otherwise receiver only. (A booked loss: see the 24 Dec recheck, 3.)
- **Approach 1** (founder, 5 Dec).
- **Which giver units go:** oldest first, the same first-in, first-out rule as every sale and every `left` sell today.
- **Where it's asked:** beside the unknown-term questions (`ui/screens/UnknownTerms.tsx`, shown on the member page and in the to-check list).

## Design

### 1. Saved answer

Add `giftAnswers: GiftAnswer[]` to `AppState` (`store.ts`), default `[]`, validated in `normalizeState` like `termAnswers` (`validAnswer`). A migration test loads a family saved without it (GUARDRAILS §3).

```ts
interface GiftAnswer {
  fromId: string; fromAccount: string;   // giver and the account the units left
  toId: string; toAccount: string;       // receiver and the account they arrived in
  isin: string;
  qty: Qty;                              // units in the candidate as asked
  date: ISODate;                         // the giver-side date of the candidate (see 2)
  gift: boolean;                         // true = yes, a gift; false = no, a sale and a purchase
}
```

- **Key:** the answer is matched to a candidate by `fromId, fromAccount, toId, isin, date`. Accounts compare through `normAccount`.
- A yes whose candidate no longer exists, say after a file was removed, is ignored but kept. A later identical candidate picks it up again.
- **Setter:** add `setGiftAnswer` in `store.ts`, replacing any answer with the same key. It mirrors `setTermAnswer`.

### 2a. Keeping the exit at import

`keyedTxns` (`store.ts`) keeps only buyback rows from a check-only Tax P&L. It will also keep both legs of an exit when the account's tradebook has no sale of that ISIN on that day. The engine already drops Tax P&L rows beside a tradebook, so stored figures don't move.

- An exit kept this way has no tradebook sale that day. That is part of the exact match, so an ordinary sale can't be taken out twice.
- Exits kept this way are never passed to `detectDone`: it would take a gift for the giver's own sell-and-buy-back being done, and those records can't be removed.
- A family that imported before this has no stored exit. The gift can still be found from the holdings file (ii), as a fuzzy match, and the card then asks for the giver's tax P&L again (GUARDRAILS §3).

### 2. Candidates (`engine/gifts.ts`, new, engine-only)

`giftCandidates(txns, positions, members)` runs inside the same pipeline as `effectiveTxnsWithNotes`, on the transactions after Tax P&L de-duplication and before the ledger. It returns one candidate per pair of a giver-out and a receiver-in.

**Giver-out (units that left member A, account a, on day d):**

- (i) A Tax P&L sell (not a buyback) in account a. In an account with tradebooks these exits are already dropped (`openingLots.ts` line ~176), so (i) only arises in accounts without tradebooks. The dropped exit can still be read to recognise a Console gift, once the import keeps it (2a); see the exact match below. A P&L's rows for one ISIN and exit date are one exit, however many lots it lists.
- (ii) A `left` sell from `unitsThatLeft`, dated at the holdings file's date. The real gift date is unknown, so d is the earlier of the giver's and the receiver's file dates.

**Receiver-in (units that appeared with member B ≠ A):** units of the same ISIN that B's trades don't explain. These are B's fill-in lots from a holdings file (`opening-*` ids) or a snapshot's guessed lot, dated after d minus a few days.

- **Units:** the receiver-in must hold at least the giver-out's units. When several givers could explain one receiver, each is a separate candidate and the family answers each.
- **Members:** the two must be different members, and only pairs a gift move could use are asked about: `isRelative(A, B)`, a resident receiver, and a giver that is not an HUF. These are the `canGift` checks without the clubbing check (clubbing: see 3.5). **My call, from the builder check:**
  - A non-relative's gift over ₹50,000 is the receiver's income, at market value, so carrying the giver's cost would be wrong (research G6).
  - An HUF giving is an open CA question (#86).
  - Other pairs get no question, which leaves today's figures.
- **The plan's own gift moves** produce the same pattern and are asked the same way. The card may add "The plan suggested this gift" when a gift move with this giver, receiver and ISIN was ticked done.

**Exact match** (the giver's gain may come out; founder, 5 Dec):

- the giver-out is a Tax P&L sale: (i), or the dropped exit behind a `left` sell (ii);
- the giver's tradebook, if any, has no sale of that ISIN that day;
- the receiver's unexplained units of that ISIN, in their deciding holdings file (or snapshot) dated on or after the sale, equal the exit's units. More units than the exit is a fuzzy match.

There is no price or arrival-date check: a holdings file has one average cost per stock and no arrival date, so such a check would almost never match. A wrong yes would need a real sale plus a purchase of exactly those units of that stock.

Anything else is a fuzzy match: on yes, only the receiver side changes.

### 3. Applying a yes (approach 1)

Applied on every compute, never written into stored transactions (GUARDRAILS §3, "repairs worked out on every compute").

1. **Giver:** the matched sell becomes `{ ...sell, left: true, giftTo: { memberId: B, account: b, id } }`. `left` already books no gain and takes the oldest lots (`ledger.ts` lines ~97–108). On an exact match the original exit's gain is no longer booked. On a fuzzy match from a Tax P&L sale, a gain stays as booked and only the receiver's lots change (step 3). A loss comes out on any yes.
2. **Receiver:** add a `giftIn` buy for B in account b on day d with the gift's units. Its amount is the broker's cost for those units: the exit's sell amount on an exact match, else the file's average cost × units. `fillIn` counts it as bought, so B's guessed opening lots shrink by those units, and its leftover cost (file cost minus the history's held cost) no longer carries the gifted units' cost onto B's other lots. That would understate their gain and overstate room. The ledger then replaces the giftIn's lot with the handed-over slices (step 3), so its amount is used only by `fillIn`. **My call.**
3. **Ledger:** the gift sell ranks before every other entry on its date. Today a `left` sell ranks last (`ledger.ts` `rank`), so the gift sell needs its own rank or the giftIn finds nothing to take. When the giver's gift sell takes lots, it copies each slice as taken (original date, prorated cost, `estimated`, `approx`, source "Gift from A") into a hand-over list keyed by the gift id. When the matching `giftIn` buy comes up (same day, ranked after the sell), the ledger pushes those slices into B's queue instead of the buy's own lot.
   - If A's queue held fewer units than the gift, the shortfall becomes an `estimated` lot at the giftIn's date, so no moves are made on it, and a ledger warning is raised.
   - **Fuzzy yes on a Tax P&L sale:** the giver's sale books as before, so the hand-over list holds copies of the slices the sale took. The ledger has to tell the two cases apart.
4. **Broker total:** when an exit's gain or loss comes out, subtract it from every counting P&L of that account whose period covers the exit, in its category and term. Do it once on `state.brokerSummaries`, before `pnlGroups`, `brokerTerms`, `reconcile` and the coverage checks read them. Otherwise the top-up adds the gain straight back, or the broker check shows a false mismatch.
   - The two legs of an exit aren't linked in the saved data. Get its gain by replaying that account's Tax P&L rows alone through `buildLedger`: they hold only sold lots, so first in, first out pairs them, and the 31 Jan 2018 value applies as usual.
   - The broker's stored total is not changed. The member page shows both figures.
5. **Clubbing:** if `canGift(A, B)` would be false because of clubbing (spouse, minor child, son's wife; `relations.ts`), B's later gain on those units is taxed as A's income. The gifted lots then carry `clubbedTo: A`, and no move is suggested on them. Their room maths belongs to A, which the plan doesn't model for held lots yet. **My call:** the safe default, because §1 says a move never creates tax.

6. **Gift rows aren't trades.** The `giftIn` row skips `splitIntraday` and `deliveryParts` square-off, never names an account's queue, and never counts as the account's last trade or as newer data. Gifted lots join the receiver's queue on the gift's date, behind units already there, though their own dates may be older: first in, first out goes by entry into the account.

### Wiring: two passes (my call)

The two sides depend on each other. Receiver candidates need `fillIn`'s results, `left` givers need `unitsThatLeft` (which runs after `fillIn`), and `fillIn` must see the giftIn. So `effectiveTxnsWithNotes` runs once without gifts to find candidates. When any yes answer matches a candidate, it runs again with the gift sells and giftIns added. Families with no yes answer run once, as today. `effectiveTxnsWithNotes` needs the members and gift answers; its other callers (`Member.tsx`, `scripts/manual-check.ts`, `scripts/check-private.ts`) pass them too, or the member page would show different units from the plan.

### 4. What the family sees

**Question card** (beside the unknown-term rows), warm and plain (copy voice):

> **Did Asha gift 50 units of X to Ravi?**
> 50 units left Asha's account around 12 Mar, and Ravi's account shows 50 new units of X.
> [Yes, a gift] [No, sold and bought]

- **On yes, the receiver's holding shows:** "Cost and dates from Asha's purchase (a gift). Your broker shows ₹Y."
- **On an exact yes, the giver's booked line shows:** "Your broker shows a ₹Y gain here; a gift isn't a sale for tax, so it's left out."
- **On a fuzzy yes:** "We changed Ravi's cost and dates. Asha's broker figure stays as is: check it with your CA."
- **On a loss taken out:** "Your broker shows a ₹Y loss here; a gift isn't a sale for tax, so it can't be set off."
- **On a yes with no stored exit:** "Import Asha's tax P&L again so we can take this gift out of her booked gains."
- **While a gift question is open** for an exit or for units, it replaces the "import your trade history again" prompt and the "bought all of these before …?" question for them. After a no, both come back.
- An answer can be changed from the same place, as term answers are today.

Wording follows GUARDRAILS §6 and the copy-voice note: no advice, Indian grouping, `inr`/`units` from `ui/format.ts`.

### 5. Outside the app's own screens

- **Alerts edge function:** it uses the built engine, and the new state field is additive, so families without answers compute the same. After merge: `npm run build:engine` and redeploy alerts (founder).
- **Cloud copy:** the encrypted family blob gains one array; no schema or migration change.

## Tests

- `engine/gifts.test.ts`:
  - candidate from a Tax P&L exit with a receiver fill-in;
  - candidate from a `left` sell;
  - no candidate within one member;
  - no candidate when the receiver's trades explain the units;
  - exact versus fuzzy match.
- `ledger.test.ts` / `family.test.ts`, with hand-checked rupee figures:
  - **Yes, exact (Console), account without tradebooks:** the giver's LT gain falls by the exit's gain, the broker top-up doesn't add it back, the receiver's lots take the giver's dates and cost, and a harvest move appears for the receiver inside their room.
  - **Yes, exact, account with tradebooks** (`left` giver side): the exit was already dropped, so the only giver change is the broker top-up no longer adding the gain back.
  - **Yes, fuzzy, booked gain:** the giver is unchanged; the receiver changes.
  - **Yes, fuzzy, booked loss:** the loss comes out of the giver's year and the room falls.
  - **Overlapping P&Ls** that both cover the exit: the gain comes out of each and the top-up is zero.
  - **Receiver trades the same share on the gift's day:** no intraday from the gift.
  - **Receiver's file older than the giver's:** the gift still lands before it.
  - **Broker check** (`reconcile`) matches after an exact yes.
  - **No:** figures equal to no answer, to the paisa.
  - **No answer:** every existing test unchanged.
  - **Estimated giver lots:** receiver lots are estimated, so no moves.
  - **Short giver queue:** a warning and an estimated remainder.
  - **Clubbed receiver:** lots marked, no moves.
- `detect.test.ts`: a kept exit marks no move done.
- `store.test.ts`: a check-only import keeps an exit with no tradebook sale and drops one with it; figures don't change until a yes; migration without `giftAnswers`; `setGiftAnswer` replaces on the same key.
- Smoke: a sample family with a Console gift shows the question, and a yes changes the receiver's holding line.

## Settled while planning (24 Dec)

These replace the matching lines above. They came from tracing every caller.

- **Kept exits have their own list** (`pnlExits`: one sold lot each, with its cost and buy date), not rows in `txns`. Nothing that reads trades can then mistake one for a trade: `detectDone`, the trade-history prompt, trade counts, the guessed-lot check at import. PR 2 gets each exit's gain without replaying anything.
- **The answer has no receiver account.** The account can change when a newer file arrives, so it is worked out each time. An answer for units with no known date matches on giver, account, receiver, ISIN and units, so a newer holdings file or a later tax P&L doesn't lose it.
- **Units the receiver has already sold count as units that appeared,** or a "gift, then sell" would lose its answer the day the receiver sells.
- **The receiver's own broker total** books those sales at the market-price cost. It is compared with the broker's own cost and date for the gifted units, or the top-up would cancel the true gain.
- **An ordinary-looking sale** (an account with no tradebook) is asked about only when the units are equal, so families holding the same share aren't asked about every sale.
- **Too few units in the giver's history** shows on the answered card, not as a ledger warning: those warnings say "sold more units than were bought", which isn't what happened.

Added after the guardrail review of PR 1 (24 Dec):

- **Clubbed units are taxed as the giver's income everywhere** (booked, planned, Simulate), by the receiver's age on the sale date. This replaces step 5's "the plan doesn't model it". Where the app can't tell whether a sale is clubbed, the gain counts for both. A clubbed loss counts for no one: the giver's Tax P&L still books the gift, so the same fall would count twice. PR 2 can give it to the giver once that booking comes out.
- **Only a proven yes changes figures** (after the third review; replaces "units the giver's history can't date stay guessed"). Three reviews each found new ways for a best guess about a gift's day, order or cost to make false room. So a yes hands over lots only when the files settle which they were (`provenGifts` lists the conditions). Any other yes is kept and shown, changes no figure, and stops moves on the receiver's units of that share. Importing the giver's full trade history and Tax P&L can prove it later.
- **Matching ignores "bought all of these before …?" answers,** which would claim the gifted units.

## Build order (my call)

Two PRs, so each engine change can be reviewed and checked alone:

1. **Receiver:** import keeps the exits, candidates, the question, saved answers, and the lot hand-over. The giver's figures stay as today.
2. **Giver:** the booked gain or loss comes out, with the broker total. Closes #31.

Between the two, a yes never lowers the giver's tax, and a false loss is no worse than today. The card says the giver's figure isn't corrected yet.

## Known limits

- Fund units gifted folio to folio are asked about only when the engine sees them as unexplained units in a holdings file. How a fund CAS prints a transfer hasn't been checked on a real statement.
- No real Console gift has been seen in a file yet: B4 rests on Zerodha's help page. CA question 28 (leaving the line out of the return) is still open.

## Left to the builder

- The exact wiring order inside `effectiveTxnsWithNotes`. It must run after Tax P&L de-duplication and `unitsThatLeft`, before `withSnapshots` sizes guessed lots, and fill-in must see `giftIn`.
- Whether the hand-over lives in `buildLedger` or a small helper it calls.
- Card placement inside `UnknownTerms` versus a sibling component.
