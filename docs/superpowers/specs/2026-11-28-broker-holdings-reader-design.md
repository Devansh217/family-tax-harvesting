# B3: broker holdings reader (short design)

Issue #29. Fresh-run findings 14 and 17a.

## Why

Angel One's "Your Holding Details" workbook is read for its fund sheet only, so shares, gold bonds (SGBs) and bonds are dropped with no warning. Any broker's holdings export should give everything it lists, and its long-term units should date opening lots the way Zerodha's file does.

## Goals

- One generic holdings reader, built on B2's field dictionary (`parsers/table.ts`). It finds holdings tables by their header in any sheet, never by position (a copy saved from Numbers adds an "Export Summary" sheet first).
- Read every holdings block: shares, SGBs, bonds and funds. Nothing dropped silently: a data row that doesn't read is counted as skipped, and a file with skips doesn't read on its own.
- Long-term units ("LTCG Quantity" and similar) go to `ltQty`. The file joins the holdings files that decide what is held (`TRIMMING_HOLDINGS_SOURCES`).
- More units in the file than in the trade history raise the existing unit-mismatch warning (`ui/units.ts`). It already covers holdings-file rows once they are imported.

## Non-goals

- A dedicated Angel reader (the founder ruled it out on 25 Nov).
- The real tax treatment of SGBs and bonds (research, not done here).
- The Tax P&L's "Open Holdings" sections: they stay skipped by the sold-lots reader. A later issue can read them.

## Tax safety: only equity shares are shares

`classifyByIsin` treats every ISIN that isn't `INF…` as a listed share. SGBs (`IN00…`) and bonds (`INE…` with a debt security code) would get equity harvest and gift moves using room they don't have. That is already possible on `main` through Zerodha files and the demat CAS.

**Decided (founder, 28 Nov):** gold bonds and bonds are shown as held, with tax type `check` and no moves, like an unclassified fund.

- An Indian ISIN is an equity share only when it is `INE` + four issuer characters + security code `01` (`INE002A01018`). A symbol key (`SYM:…`, no ISIN) stays a share, as today.
- Any other Indian ISIN that isn't a fund (`IN0…` government and SGBs, `INE…` with a code other than `01`, `23` or `25`) gets `check`. Partly paid shares and DVRs (`IN9…`) stay shares: they are §112A equity, and calling them `check` would hide room their booked gains used (guardrail review, round 1). A name with no ISIN is a share unless it is a gold bond's (`SGBAUG28V`, "Sovereign Gold Bond …"), and rows with no ISIN or a fund ISIN never take a long-term count. REIT (`25`) and InvIT (`23`) units stay shares: §112A taxes listed business-trust units like shares, as main already did (a call made while building).
- Saved families: a security saved as a share (`taxTypeSource: 'share'`) whose ISIN isn't an equity share is repaired on every compute in `withFunds` (`engine/market.ts`), not rewritten in storage. The user's own tax-type pick still wins.

## Funds in a broker holdings file

A broker's fund holdings sit in fund folios that the fund CAS explains. So fund rows (`INF…`) of the generic reader keep today's Angel fund behaviour: they are a fund snapshot (`isFundSnapshot` in `engine/openingLots.ts`), never filled in or trimmed as the broker account's units. Only non-fund rows act as the deciding holdings file.

## The reader

- New `parsers/holdings.ts`: `readHoldings(sheets): { confidence: 'high', result } | { confidence: 'medium', preview } | { confidence: 'low' }`, like `readSoldLots`.
- A holdings table is a header row whose mapping `detectKind` calls `holdings` and has an ISIN or a name column. Rows below it until a blank-separated title, total row or another header. A row with no figure in it is a note, not a skipped row.
- New aliases: `Company Name`, `SGB Name`, `Bond Name` (name); `Total Quantity` (quantity); `Avg Trading Price`, `Average NAV` (average cost); `NAV as on <date>` (current price); and a new optional field `ltQty`: `LTCG Quantity`, `Long Term Quantity`, `Quantity Long Term`.
- The date: a "Date of Download" / "As on" label and value, a title "as on <date>", or the date in a "NAV as on <date>" header.
- **High** when at least one holdings table reads, no data row is skipped and the file has a date. **Medium** gives the biggest table to the column screen. **Low** when there is none.
- Format: `Broker holdings · <broker>` (broker from the file's text or its sheet layout, else "Broker"). Saved families will hold this string: it is fixed from now on (`HOLDINGS_FILE_PREFIX`).
- Order in `ui/readers.ts`: Zerodha's own readers, Angel trades, the sold-lots reader, then this one. The Angel fund-only path is removed. Saved positions from it ("Angel One fund holdings") keep working as fund snapshots.

## Import guide

The Angel holdings step reads like Zerodha's: done with the file's date and its counts of shares and funds. "Funds only" and "Shares and SGBs in this file aren't read yet" go.

## Approaches considered

1. **Generic reader on B2's field dictionary (chosen).** One reader for every broker, as the founder asked.
2. A dedicated Angel reader: faster to write, but the founder ruled it out.
3. Read SGBs with their real tax rules: needs research against the Act; held over.

## Left to the builder

Exact alias spellings, test fixtures (made-up rows in Angel's layout), and the wording of the import card's lines.
