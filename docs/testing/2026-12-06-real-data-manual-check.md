# Manual check on the real family files, 6 Dec 2026

An independent hand calculation of the Plan for all 4 members in `data/private`, compared with what the app suggests.
The founder chose a blind check: the calculator ran on the real files, and only match / no match reached this
session. (An early diagnostic printed ratios to a fixed figure, which let rupee amounts be worked back; the guardrail
review on PR #191 caught it, and output is now match / no match, gap direction and counts only.) The full side-by-side report with rupee figures and fund names is in `data/private/manual-check-high.md`
and `data/private/manual-check-none.md` (git-ignored, founder only).

## How it was checked

`prototype/scripts/manual-check.ts` reads the files with the app's own readers and holdings-first replay (the input).
It then redoes all the tax math with its own code: FIFO lots per demat account or folio, the intraday split,
grandfathering (31 Jan 2018), long-term dates, the broker Tax P&L correction, loss set-off, the ₹1.25 L exemption,
basic-exemption room, slab tax, the rebate and marginal relief. It recomputes every suggested move's units, gain,
costs and saving from its own lots, and compares the results with `computeFamily`.

It is also a test suite, run on the founder's machine only (the statements never leave it):

```bash
npm run test:realdata
```

`scripts/realdata.test.ts` turns every check, for both profiles, into a test (164 today). It is skipped in `npm test`
and CI. A mismatch that is an open issue (#188, #189) is skipped with its number, so the suite stays green until that
issue is fixed, then turns back into a normal test. Every run writes the full report into the private folder. The
same checks print as a script: `npx vite-node scripts/manual-check.ts` (add `PROFILE=none` for the second profile).

Planted bugs, to show what it catches: a wrong exemption (₹1.30 L) failed 17 tests, and harvest costs without STT
failed 11. A long-term date one day early passed, because no real lot sits on that day; the unit tests catch it
(11 failures). The two suites cover each other: real data for the whole pipeline on what the family holds, unit
tests for edge cases.

- Prices: the live site's files (dated 4 Dec 2026 for this report), with its nightly `shares.json`, fetched and
  cached for a day under `node_modules/.cache`; `PRICES=<folder>` overrides. The repo copy (13 Nov) has no
  `shares.json`, so it leaves symbols unresolved and gives wrong results.
- Profiles: no saved family (backup) is in `data/private`, so the members' real age, regime and income are unknown.
  The check ran twice: every member on ₹20 L other income ("high"), and every member with no other income ("none",
  which brings the ₹4 L basic-exemption room into play). Both are new regime, resident, under 60.

## Result

| Profile | Checks | Match | Mismatch |
|---|---|---|---|
| ₹20 L other income | 86 | 85 | 1 (app under-claims a loss saving: the safe side, #189) |
| No other income | 78 | 78 | 0 |

Each of these matched the hand calculation to the rupee, for all 4 members:

- gains booked this year, by shares/funds and short/long term;
- units held per security and account;
- the broker Tax P&L corrections;
- tax on gains booked so far, and net gains in each tax bucket after set-off;
- intraday profit;
- tax-free room left (exemption plus basic room);
- every suggested harvest, gift and switch: units, gain, lots used (all long-term with a known date and cost),
  trading costs and "tax avoided" (gain × 13%);
- every loss-harvest move's units and loss;
- the whole family: the moves add no tax for anyone.

The tax rates and limits the app uses (20% short-term, 12.5% long-term above ₹1.25 L, 4% cess, new-regime slabs,
₹12 L rebate on slab tax only) agree with the research docs and with Budget 2026 summaries (no change to these rates).

## Issues, most serious first

### 1. Data gaps: fix before showing a CA (founder action)

- **Member 2 has no Tax P&L for FY 2026-27.** Their only P&L covers an older year. This year, 10 sales show more
  units sold than the history shows bought, and nothing corrects them, so member 2's booked gains, room and tax this
  year rest on incomplete history. Import member 2's FY 2026-27 Tax P&L (and older tradebooks).
- **One file in member 1's folder is password-locked (a PDF)** and was skipped. Run with its password, or import it
  in the app.
- **Lots with a guessed date or cost** (holdings with no trade history) are never used for moves: member 1 has 5,
  member 2 has 7, member 3 has 9, member 4 has 1. Their gains are left out of the Plan. Older tradebooks or a CAS
  would bring them in.
- **Unpriced holdings get no moves:** member 1 has 1 share or ETF with an ISIN but no price, holding 2 long-term
  lots. Member 3 has 2 holdings known only by symbol, holding 3 long-term lots.
- **No member profiles in the test.** The app's real figures depend on each member's age, regime and income. Fill
  them in before a demo. The check covered both a high-income and a no-income profile.

### 2. No surcharge in the engine (app logic, matters for CA clients)

`engine/tax.ts` has no surcharge. Above ₹50 L total income, surcharge is 10%, 15% above ₹1 Cr and 25% above
₹2 Cr, capped at 15% on capital gains. The research spec's tax function lists it (tax-aware selling §3, step 5).
For a client over ₹50 L, the "tax so far" and every move's tax figure come out too low. The UI does not say that
surcharge is left out. Room is not affected, and "tax avoided" is understated, which is the safe side. A CA's
high-income clients are exactly where this shows.

### 3. A harvest can quietly use up a long-term loss carried forward (app logic, latent)

This came up on an early run that had unresolved symbols, not on the final data, but the logic gap is real. When a
member's long-term losses this year exceed their long-term gains, the loss must first be set off against any new
long-term gain booked this year, before the ₹1.25 L exemption (s.70/s.74; the ITR does the same). The app sizes the
harvest against `1.25 L − exemption used` and says it "uses ₹X of the ₹1.25 L room", with "tax avoided" = X × 13%.
In fact part of X is absorbed by the loss, which then no longer carries forward. In that run, 69% of the harvested
gain went to the loss. Two effects:

- the "tax avoided" on the card is overstated by the carried loss's value, and the loss carried forward the CA files
  is smaller than the app implies;
- the room is understated: the gain that can be booked tax-free this year is the exemption *plus* that loss.

The Plan should say "uses ₹Y of the long-term loss you would carry forward", or leave the loss alone.

### 4. Loss-harvest saving under-claimed when there are slab-taxed gains (member 3, minor)

The loss card counts a short-term loss only against equity short-term gains (20.8%) and long-term gains (13%).
Member 3 also has short-term gains taxed at slab rate (gold or international-type funds sold within 24 months). The
tax engine itself sets the loss against those first, at about 26% on the high profile, so the real saving is about
25% higher than the card says. This is the safe side, but a CA's own figure will differ from the card.

### 5. Broker corrections to mutual-fund gains are always treated as equity (latent)

When a Tax P&L corrects booked gains, `family.ts` books every correction as `taxType: 'equity'`, including the
"Mutual funds" lines. On this data it is right: every fund sold this year in those accounts is an equity fund. But
those accounts also hold debt and gold funds. If the missing sale was one of those, its gain would wrongly use the
₹1.25 L exemption, and tax would be understated. A safer rule: equity only when every fund sold in that account this
year is equity; otherwise treat it as slab, or ask.

### 6. Small items

- The mutual-fund round-trip cost leaves out the 0.001% STT on equity fund redemption (research doc I3). About ₹10
  per ₹10 L.
- `freeEquityLtRoom` searches on tax rounded to the rupee, so it can overstate bonus room by up to ₹3. The law rounds
  tax to ₹10 anyway.
- `scripts/check-private.ts` also lacks `shares.json` and uses the repo's 13 Nov prices, so its member 2 and member 3
  lines are worse than what the live app shows.

## Not checked

- Member profiles, carried-in losses from earlier years, old regime, seniors, HUFs and non-residents. The
  replay has none of these.
- Gift eligibility (`canGift`) between the real members: the replay has no relations, so no gift moves came up.
- Placement moves (SIP and holding placement).
- The screens themselves. This checked the engine's numbers, not what the Plan page renders.
- Whether the readers parsed every row right, beyond the broker totals and holdings units, which match.
