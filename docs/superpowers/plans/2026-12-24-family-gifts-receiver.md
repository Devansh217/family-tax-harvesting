# Family Gifts, PR 1 (receiver's side) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ask "Did A gift these to B?" and, on yes, give B's units A's cost and buy dates.

**Architecture:** `effectiveTxnsWithNotes` runs once as today; `engine/gifts.ts` matches units that left one member with units another member can't explain. Each yes in use adds a gift-out and a gift-in row and the pipeline runs again; the ledger hands the lots over. Nothing is written into saved trades.

**Tech Stack:** TypeScript, React, Vitest, Playwright. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-05-b5-family-gifts-design.md`

## Global Constraints

- The giver's booked gain, loss and broker total stay as today. That is PR 2.
- A family with no yes in use computes to the paisa as before.
- No move on a guessed lot, or on a lot whose income is clubbed back to someone else.
- Money in integer paise, units × `QTY_SCALE`, rounded once with `prorate`.
- Engine files import only engine files. Wording follows GUARDRAILS §6. Test data is made up.

## Review Focus

- B sold the gifted units, some or all: the yes still holds, B's gain uses A's cost, and B's broker total doesn't cancel it (Tasks 3, 4).
- A newer holdings file is imported after the yes, or the tax P&L arrives later: the same answer still matches (Task 2).
- An ordinary sale by A of a share B also holds: not asked about unless the units are equal (Task 2).
- A name, relation or member changed or removed after the answer: ignored, never a crash (Tasks 1, 2).
- B trades the same share on the gift's day: no intraday from the gift (Task 3).

---

### Task 1: Saved answers and kept exits

**Files:** Modify `src/engine/types.ts`, `src/store.ts`, `src/sample.ts`. Test `src/store.test.ts`.

**Interfaces, produces:**
- `GiftAnswer { fromId; fromAccount; toId; isin; qty; date; gift: boolean }`
- `PnlExit { id; memberId; account; isin; buyDate; date; qty; cost; amount }` (one sold lot of a Tax P&L)
- `AppState.giftAnswers: GiftAnswer[]`, `AppState.pnlExits: (PnlExit & { importId })[]`
- `setGiftAnswer(state, answer)`, `clearGiftAnswer(state, answer)`

- [ ] Failing tests: a check-only Tax P&L keeps an exit with no tradebook sale of that ISIN that day and drops one with it; `txns` is unchanged either way; importing it twice keeps one; `removeImport` and `removeMember` drop them (and the member's gift answers); a family saved without the fields loads with `[]`; malformed rows are dropped; `setGiftAnswer` replaces on the same giver, account, receiver, ISIN, units and date.
- [ ] Implement. A P&L reader pushes each sold lot as a buy then a sell, so pair neighbours. `importAddedNothing` compares `pnlExits` too.
- [ ] `npx vitest run src/store.test.ts` passes. Commit.

### Task 2: Matching (`engine/gifts.ts`)

**Interfaces, produces:**
- `GiftInput { members; answers; exits }`
- `GiftQuestion { fromId; fromAccount; toId; toAccount; isin; qty; date; booked }`
- `GiftInUse { answer; toAccount; date; booked; clubbedTo?; brokerCost? }`
- `matchGifts(raw: Txn[], replayed: Txn[], positions, asOf, input): { open; used; rows: Txn[]; tagged: Map<string, string> }`

- [ ] Failing tests in `src/engine/gifts.test.ts`: question from a kept exit; from units that left; none within one member, for a non-relative, an HUF giver or a non-resident; none when B's trades explain the units; an ordinary sale asks only on equal units; undated gifts are dated no later than either file; a no isn't asked again but further units are; a yes survives a newer file and a later P&L; a second receiver isn't asked once the units are used; units B already sold count.
- [ ] Implement. Commit.

### Task 3: Ledger hand-over

**Files:** Modify `src/engine/types.ts` (`Txn.giftOut?`, `Txn.giftIn?`, `Lot.gift?`, `Realised.gift?`), `ledger.ts`, `openingLots.ts`.

- [ ] Failing tests: B's lots take A's dates and cost, oldest first; guessed lots stay guessed; a shortfall is guessed; same-day trades by B are not intraday; no yes gives identical output.
- [ ] Implement: `effectiveTxnsWithNotes(…, gifts?: GiftInput)` runs `replay` once, and again when a yes is in use. Gift rows never name a queue, never square off, never count as the last trade.
- [ ] Commit.

### Task 4: Family view

**Files:** Modify `family.ts`, `reconcile.ts`, `Member.tsx` (its own `effectiveTxns` call), both scripts. Test `src/engine/familyGifts.test.ts`.

- [ ] Failing tests with hand-checked rupees: 100 units bought at ₹100 in 2022, gifted, priced ₹260: B's harvest gain is ₹16,000; A's top-up stays ₹15,000; B's later sale at ₹260 books ₹16,000 long-term although B's broker shows ₹1,000 short-term, with no top-up; a spouse's gifted lots get no move; the trade-history prompt stays quiet while a gift explains the exit; "no" equals no answer.
- [ ] Implement: `FamilyView.gifts`; `isCertain` false on a clubbed lot; `asBrokerSees` gives the broker's own cost and date for gifted sales wherever a broker total is compared.
- [ ] Commit.

### Task 5: The question

**Files:** Create `src/ui/screens/Gifts.tsx`. Modify `Member.tsx`, `plan.ts`, `Plan.tsx`, `importGuide.ts`. Test `src/ui/plan.test.ts`, `e2e/smoke.spec.ts`.

- [ ] Failing tests: a gap card names the possible gift and links to the receiver; clubbed lots aren't counted as undated; smoke: the question shows, a yes changes the holding, Change brings the question back.
- [ ] Implement. Update GUARDRAILS §1 (a gifted lot rests on the family's word). Commit.

### Task 6: Proof and PR

- [ ] Typecheck, all unit tests, full smoke on both browsers, a look in the browser at desktop and phone size, `guardrail-reviewer`, PR.
