# B4: direct vs regular plan from the ISIN (short design)

Issue: [#30](https://github.com/Devansh217/family-tax-harvesting/issues/30). Founder feedback point 2 (24 Nov 2026): funds held through Angel never got a switch-to-direct move.

## Where the plan is decided today

- `prototype/src/parsers/cas.ts` `schemeDetails()` reads "Direct" / "Regular" from a CAS scheme line. It is the only reader that sets a plan.
- `prototype/src/store.ts` `upsertSecurity()` copies that plan (and option, and distributor) onto the `Security`.
- `prototype/src/engine/family.ts` `isRegular()`: only `plan === 'regular'` (and not ELSS) can get a `switch_direct` move.
- `prototype/src/engine/directTwin.ts` finds the direct plan by turning "Regular" into "Direct" in the fund's name and looking for that name in `funds.json`.
- `prototype/src/prices/parse.ts` `parseAmfiFunds()` builds `funds.json` from AMFI's NAV file. It keeps only the Scheme Name column.

So a fund from a broker holdings file (Angel, Zerodha) or a tradebook has no plan, and never gets a switch move.

## What the ISIN and the name can and cannot tell

- **The ISIN itself says nothing about the plan.** An Indian ISIN is "IN", an issuer code, a security type, a serial and a check digit (NSDL's ISIN structure). A fund house gets one ISIN per plan and option, but nothing in the twelve characters marks direct or regular. The ISIN is only a key.
- **AMFI's NAV file gives the plan per ISIN.** `https://www.amfiindia.com/spages/NAVAll.txt` (read on 29 Nov 2026) now has the header `Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date`. The Plan column is "Direct Plan", "Regular Plan" or empty. The Scheme Name column no longer carries the plan. That is why the issue says the nightly file "strips" it: we keep the name column and drop the Plan column.
- **Counts from that file (public data, counts only):** 14,486 scheme rows. Plan: 4,393 Regular, 4,381 Direct, 5,712 empty. The empty ones are mostly closed or matured schemes (fixed maturity plans, old series) and the pre-2013 retail or institutional plans that still have a NAV. They are neither "Direct Plan" nor "Regular Plan".
- **SEBI made direct plans separate from 1 Jan 2013** (circular CIR/IMD/DF/21/2012, 13 Sep 2012): a separate plan with no distributor commission and so a lower expense ratio. So "Direct" means no commission, and "Regular" means commission is paid. An empty plan cannot be read either way.
- **Finding the twin.** Of 5,997 regular-plan ISINs with a 2026 NAV, matching on the same scheme name, Direct Plan, the same option and the same ISIN column (payout or growth vs reinvestment) finds exactly one direct ISIN for 5,387 (90%), none for 390, and several for 220. "Several" is a fund with two direct rows of the same name and option (for example two variants of one children's fund). The twin must stay unset then.

## The build

1. **`funds.json` keeps plan and option per ISIN.** `parseAmfiFunds()` finds the Plan and Option columns from the header, as `parseAmfiNav()` already does. Each fund gets `p: 'd' | 'r'` (left out when the Plan column is empty) and `o`, a normalised option key (lower case, "option" dropped, "income distribution cum capital withdrawal" written "idcw", " reinvest" added for the reinvestment ISIN column). Short keys keep the file small. An old-layout file with no Plan column gives no `p`, as today. Only an open-ended, non-ETF scheme gets `p`: AMFI marks some ETFs "Regular Plan" (209 regular ISINs on 29 Nov), but an ETF has no direct plan; and a close-ended or interval scheme's direct plan cannot be bought before it matures (119 regular ISINs). With those left out, 6,053 regular ISINs remain and 5,381 get one twin.
2. **`withFunds()` sets `Security.plan` for every reader** (`prototype/src/engine/market.ts`). Every import passes through it on each compute, in the browser and in the season-email function. When the fund's ISIN has `p`, that plan wins over what a reader said, since AMFI's row is for that exact ISIN. `option` is filled from `o` when the reader gave none. A direct plan drops `distributor`, as `upsertSecurity()` does. A fund AMFI classifies as listed never takes a plan from the file, and `isRegular()` in `family.ts` also skips any listed fund, so an ETF never gets a switch move. An ISIN with no `p` keeps the reader's plan (a CAS still works with an old `funds.json`).
3. **`directTwin()` matches on the kept plan.** When `funds[sec.isin]` has `p: 'r'`, the twin is the one other ISIN with the same name, `p: 'd'` and the same `o`. Several or none → undefined. When the held ISIN has no `p` in the file, the current name rule ("Regular" → "Direct") still runs, for an old `funds.json`.
4. **Types:** the funds entry becomes `{ n; c; p?; o? }` in `engine/directTwin.ts`, `engine/market.ts`, `prices/parse.ts` and `supabase/functions/_shared/alerts.ts`.

Done when (from the issue): a regular-plan ISIN from an Angel holdings file gets a `switch_direct` move with its direct twin. An end-to-end test reads an Angel-style holdings file, applies a funds file and checks the move.

## What changes for the user

- Funds held through a broker (Angel, Zerodha) or read from a tradebook now get the "Switch to direct" move when AMFI lists the ISIN as a regular plan, with the same tax and fee rules as CAS funds today (room first, break-even rule, ELSS left out).
- A CAS fund's move loses "find the direct plan at the fund house" more often, since the twin is now found for about nine in ten regular plans.
- A direct plan wrongly read as regular in a CAS is corrected by AMFI's row. A fund whose plan AMFI leaves empty gets no switch move, as today.
- No new screen or wording.

## Tax safety (GUARDRAILS §1)

A `switch_direct` move is a sale. The only new input is AMFI's Plan column for the exact ISIN held, so a move can appear only for a fund AMFI itself lists as "Regular Plan". An empty plan is never read as regular. The tax, room and break-even rules are unchanged.

## Calls made (founder said "go with your pick")

1. **Empty AMFI plan means unknown, not regular.** Legacy retail or institutional plans do pay commission, but they are not "Regular Plan" and many have no direct twin. Suggesting a sale on a guess is worse than missing a fee saving.
2. **AMFI's plan wins over a reader's plan** for the same ISIN. The ISIN is plan-specific and AMFI publishes it; a CAS line is parsed text.
3. **The twin must also match the ISIN column** (payout or growth vs reinvestment), otherwise a payout regular plan has two direct "twins".
4. **No staleness check on the twin.** `funds.json` has no NAV date per fund; a wound-up direct option with an old NAV may rarely be named. The move still says to check at the fund house before selling. Not worth a bigger file now.
5. **The Plan screen does not show the twin's ISIN.** It never has; that is a separate small item (a new issue), not this one.
6. **ETFs and closed or interval schemes never get a plan** (guardrail round 1, blocking and important). An ETF "switch" would sell for a fee saving that does not exist, and could cost tax. A closed scheme's direct plan cannot be bought. A listed ETF that AMFI marks "Regular Plan" now gets its normal harvest instead.
7. **Engine change, so the alerts function needs `npm run build:engine` and a redeploy** after merge (founder step, as for every engine change).
