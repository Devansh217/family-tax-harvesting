# Questions for a CA and a lawyer

Drafted 15 Nov 2026 from the open questions in the research notes (`docs/research/`); questions 21 to 39 and Sheet C added 28 and 29 Nov 2026. Three sheets, ready to send: one for a chartered accountant (tax), one for a lawyer (SEBI, IRDAI, data protection, consumer law), and two support tickets for the brokers. Within each sheet, the first sections are ranked by what they block; later additions follow, and Sheet A opens with the one to ask first. Each says what the app does today, so a "yes, that's right" is a useful answer.

All tax questions are for **FY 2026-27 under the Income-tax Act 2025, as amended by the Finance Act 2026**.

---

## Sheet A: for a chartered accountant

**Ask first:** questions 1 to 3. Question 39 (marginal relief above ₹12 L) was answered from Taxmann on 5 Dec 2026 and fixed in #49; ask the CA for a one-line confirmation only (see "Answered or narrowed" below).

### Blocks the beta (the engine's tax maths depends on it)

1. **₹12 L rebate test and special-rate gains.** Do short-term equity gains (s.196, 20%) and long-term equity gains (s.198, 12.5%) count as "income" for the ₹12 L limit in s.156? *App today:* yes, they count (the common reading), so ₹1 L more gain on ₹11 L of interest can cost about ₹61,750; it shows "check with a CA" when a member is within ₹2 L of the line. *Why it matters:* it decides how much each member can harvest or hold.
2. **Rebate and other long-term gains.** Does the s.156 rebate cover the 12.5% tax on long-term gains from gold ETFs, international funds and in-between hybrid funds (old s.112, no ₹1.25 L exemption)? *App today:* no, it does not. *Affects:* which member should hold gold.
3. **Order of setting off a short-term loss.** May the taxpayer apply a short-term capital loss to slab-taxed or 20% gains first, rather than to long-term equity gains that the ₹1.25 L exemption would have covered anyway? Same question for a house property loss against special-rate gains vs slab income (s.109). *App today:* picks the order that gives the lowest tax and shows it.
4. **Debt-fund units bought before 1 April 2023.** Confirm from the text of s.76 (old s.50AA) that these lots are outside the "specified mutual fund" rule and get long-term treatment after 24 months. *App today:* decides tax type per lot on that basis.
5. **Holding periods.** Gold and silver ETFs and international fund-of-funds in FY 2026-27: 12 months (listed) or 24 months?
6. **Sovereign Gold Bonds.** After Budget 2026, is the redemption exemption only for original subscribers who hold to maturity?

### Blocks gift suggestions (beta: "where to put new money" across members)

7. **Cost and holding period of a gifted asset.** Which section of the new Act keeps the giver's cost and purchase date for the receiver (old s.49(1) and s.2(42A))? Gift-in-kind suggestions depend on it. The same for gifted mutual fund **units** (A1 placement relies on it).
8. **Gifting mutual fund units.** Can units held in an account statement (not demat) be gifted between family members today, and which registrars allow it? Demat units can be moved off-market.
9. **Income on clubbed income.** Under the new Act, is income earned on income that was already clubbed (e.g. interest on interest from money gifted to a spouse) taxed in the spouse's own hands? Long-run plans for a homemaker spouse rely on it.
10. **Grandparent paying a grandchild's school fees directly.** Confirm this is not a gift to a minor, not clubbed, and creates no deemed income.
11. **Real gift vs sham.** For a genuine bank-to-bank gift to a parent or adult child, invested in their own folio under their own KYC, is there any benami or "colourable device" risk the app should warn about beyond keeping the gift letter and transfer record?
12. **Loans to a spouse.** Does an interest-free loan, or a loan at a market rate, avoid clubbing under s.99? *App today:* suggests no spouse loans until this is answered.

### Needed for the full planner

13. **NPS at retirement.** Which section exempts the 60% lump sum under the new Act, and how are systematic withdrawals of any taxable part taxed?
14. **EPF interest after retirement** (or after leaving a job): taxable or not, and from when?
15. **Annuity income:** taxed as salary/pension (with the ₹75,000 standard deduction) or as other income?
16. **TCS on education remittances abroad** (2% above ₹10 L, nil if loan-funded): the new-Act section and current rates.
17. **Presumptive income (old s.44AD) under the new Act:** turnover limits, 6% / 8% rates and the digital-receipt condition.
18. **Joint home loan split** between co-owners: any new-Act guidance.
19. **Section numbers to confirm:** TDS thresholds on interest (₹50,000 / ₹1 L seniors) in s.393; 80D, 80DD, 80DDB, 80U, 80G equivalents; bonus and dividend stripping (old s.94(7), (8)); FIFO for demat (old s.45(2A)); the cash-payment bar for health premiums.
20. **Same-scheme rebuy.** Does selling a mutual fund and buying the same scheme the next day (to reset cost) draw different scrutiny from doing it with shares?

### Fund tax types (D1 #40; detail in `2026-11-28-fund-tax-types.md` §7.2)

Question 5 above is partly answered there from the Act's text: unlisted non-equity units need 24 months (s.2(101)); listed units look like 12. Question 21 asks a CA to confirm the listed half.

21. **Listed ETFs.** Is a listed gold, silver or overseas ETF unit a "security listed in a recognised stock exchange" under s.2(101)(b)(i), so long-term after 12 months?
22. **FoF of several ETFs.** Does a fund of funds that splits 90% or more across two or more Indian equity ETFs meet s.198(8)(i), given the words "another fund"?
23. **Arbitrage positions.** For the 65% test in s.198(8), do shares held against short futures count in full?
24. **SID says equity, average says not.** If a balanced advantage or multi asset fund's SID says "equity oriented" but its annual average falls under 65%, which treatment applies to the investor, and who bears the error?
25. **Gold FoF bought in 2024.** A gold FoF unit bought in June 2024 and sold in December 2026: deemed short-term under s.76, or long-term after 24 months under s.2(101)? In other words, is specified-fund status tested at transfer under the 2025 wording?
26. **Conservative hybrid with gold.** SEBI's circular of 26 Feb 2026 requires 75-90% debt in a conservative hybrid, and lets the rest include gold and silver ETFs. Is such a fund always a specified mutual fund under s.76(5)(b), even with 10% gold, and what if it drifts below 65% debt for part of the year? *App today:* conservative hybrids are slab-taxed (specified MF).
27. **STT on an equity FoF.** Is STT charged when an equity FoF unit is redeemed, as s.198 needs for the 12.5% rate?

### Lot dates, transfers and corporate actions (from `2026-11-22-lot-dating-transfers.md` §5)

28. **Gift shown as a sale in the broker report.** Zerodha shows a Console gift as an exit at the transfer-day closing price in the giver's Tax P&L. When filing, should the giver leave that line out? Is there any risk if the AIS shows the transfer? *App plan:* flag it and leave it out of booked gains once the user confirms it was a gift.
29. **Sales with no purchase date.** For a sale whose purchase date can't be found, is there an accepted way to classify it for filing? *App today:* for planning, it counts a guessed-date equity gain as long-term and a guessed-date equity loss as short-term (ELSS is always long-term; other funds keep the term of their guessed date). Is that the safe reading?
30. **Moving shares between one's own demat accounts.** Does the receiving account's FIFO queue place the shares at the credit date, while they keep the original purchase date and cost (as CBDT Circular 768 does for depository transfers)? Which section of the 2025 Act or which circular says so?
31. **Choosing lots through a second demat.** Is keeping lots in two demat accounts on purpose, to choose which lots a sale uses, acceptable planning, or a sham risk?
32. **Splits and consolidations.** Under the 2025 Act, does the holding period of the new shares run from the original shares' purchase date? s.90(9)(d) covers cost; we found no text on the period.
33. **Buybacks from 1 Apr 2026.** Confirm the Finance Act 2026 section, that a non-promoter's gain is the payout less cost at 12.5% or 20%, and the holding period used. How is a buyback accepted in March 2026 and paid in April 2026 treated? *App today:* buyback exits from 1 Apr 2026 are capital gains; from 1 Oct 2024 to 31 Mar 2026 they were dividend.
34. **IPO shares.** For the 12-month test, does the holding start on the allotment date or the demat credit date?
35. **Section text check.** Confirm against the official 2025 Act the clause letters taken from reproductions: s.70(1)(b) gift, the demerger clause of s.70(1), s.2(101)(c) previous owner and free allotment, s.90(6)(d) bonus at nil cost, s.90(7) grandfathering, s.73(1) Table Sl. 1, 14 and 15.
36. **Bonus and dividend stripping** (also in question 19): the new-Act section for old s.94(7) and (8), now needed for bonus lots.

### Family placement (A1: "where to put new money" across members)

37. **A yearly cash gift that a parent invests.** A child gifts a parent cash by bank transfer every year, and the parent runs a SIP in their own folio. Is a repeated, planned gift of this kind open to a "substance" or sham challenge that a one-off gift (question 11) is not?
38. **HUF money.** Can money held by an HUF be placed with individual members (as a gift, a partition or otherwise) without the income coming back to the HUF? *App today:* the "where to put new money" planner never moves HUF money to a member, but the season's gift-of-shares moves can suggest an HUF gifting listed shares to its own adult member (bug #86 stops that until this is answered).

### The ₹12 L line (C1d #49)

39. **Marginal relief and special-rate gains.** Under the new regime, marginal relief limits tax to the income above ₹12 L. Does that relief reduce tax on s.196 short-term and s.198 long-term equity gains (and other 12.5% long-term gains), given the Finance Act 2025 bars the s.156 rebate against that tax? *App today:* the relief caps **all** tax, including on gains. So a member with ₹2 L of other income and about ₹10 L of long-term gains pays about ₹10,000 at ₹12.1 L total, but about ₹86,000 at ₹11.9 L (12.5% plus cess on the gains above the ₹1.25 L exemption and the unused ₹2 L of basic exemption). If the answer is no, the app's tax for that band is too low.

---

## Sheet B: for a lawyer (SEBI, IRDAI, DPDP, consumer law)

Context to give them: a free, invite-only app for family and friends this year, recommending which family member should hold which investment, by after-tax result. The founder will register as a SEBI investment adviser before a public launch.

### Blocks the beta

1. **Unregistered advice in a free private beta.** Is a free, invite-only beta that recommends specific moves (with a "not a registered adviser" disclaimer) acceptable before RIA registration, or should the beta's suggestions be framed only as calculations until then?
2. **CCPA dark-pattern guidelines (2023).** Do they apply to a free, invite-only app with no transaction?
3. **DPDP Act and a manager entering family members' data.** One manager signs in and records that each adult agreed. Is that enough consent for adults? What is needed for children's data (parental consent)?

### Needed for the public launch

4. **SEBI's ban on "assumptions or projections."** Does it cover only advertisements, or also in-app messages to clients, such as "in about 8 of 10 market paths you reach this goal" or a push notification? This decides how goal chances and after-tax projections may be shown.
5. **Common Advertisement Code:** the circular's text and start date, and whether it covers push notifications and in-app messages.
6. **Risk-profile consent.** SEBI's Master Circular asks for consent by registered email or a physical document. Is tapping "I agree" in the app enough, or must the app email the profile and record a reply?
7. **Messages the app writes for users to send** (e.g. "send her the steps" on WhatsApp): are these communications that must carry the adviser disclaimer?
8. **Who is a separate client.** Is an earning spouse, an earning adult child or a parent with their own pension part of the client's "family" for fees and risk profiling, or a separate client?
9. **Insurance.** Were IRDAI's 2017 Web Aggregator Regulations replaced in 2024? May a non-intermediary app show a user's own policies and a rupee gap in cover (no products, no ranking, no links)?
10. **Loans.** Do RBI's digital lending rules affect an app that only compares prepaying a loan with investing, and never routes users to a lender?
11. **AI disclosure (IA Reg 18(9)):** what must be disclosed when suggestions are computed by software and some explanations use an AI model?
12. **Plan buddy (later):** is showing one member's plan to another family member a third-party data share under DPDP and IA confidentiality, even with that member's consent?

---

## Sheet C: support tickets for the brokers

Not for a CA. Ready to send from the founder's own account; no client data needs to go in them.

**Zerodha (Console support).**
> In Console's Tax P&L and holdings, a lot whose buy price was never updated shows "N/A" as the buy average. How does such a lot count in "Quantity Long Term"? Is it treated as long-term, short-term, or left out until the purchase details are updated?

**Angel One (support).**
> In the holdings report, how are "LTCG Quantity" and "STCG Quantity" worked out? For shares transferred in from another demat, are they dated on the credit date or the original purchase date? Can a customer update the purchase date and price for transferred-in shares, and where?

---

## Answered or narrowed from public sources (re-check of 5 Dec 2026)

Still worth a one-line "yes" from the CA or lawyer, but these no longer need a full answer. Questions not listed found nothing useful online.

**Answered (a textbook, the regulator or broad agreement among practitioners):**

| Q | Answer | Source |
|---|---|---|
| A39 | **No.** s.156(3) caps any rebate under s.156(2), marginal relief included, at the tax on normal-rate income under s.202(1). Marginal relief never reduces tax on s.196, s.197 or s.198 gains. **The app's tax for this band is too low; #49 is unblocked.** Worked example: salary ₹6.4 L + s.196 gain ₹6.5 L + lottery ₹20k, net income ₹13.1 L; s.156(2)(b) gives ₹38,000 but s.156(3) cuts it to ₹12,000. | Taxmann, "Rebate under Section 156", updated 4 Dec 2026, citing Singhania *Students' Guide* 75th ed. para 228, problems 228-P1 to P3 |
| A1 | **Yes, as the app does.** Special-rate gains count toward the ₹12 L net income test. The rebate only absorbs tax on slab-rate income. | Same, problem 228-P1 (net income ₹12 L includes ₹6.9 L of gains, rebate only ₹5,500) |
| A2 | **No, as the app does.** Under the new regime no rebate is allowed against any special-rate tax, s.197 long-term gains included. Old regime: the rebate covers s.196 tax but not s.198 tax. | Same, para 228.3 |
| A6 | **Yes.** Budget 2026 amended s.70: from 1 Apr 2026 the exemption on redemption is only for original subscribers who hold to maturity. Secondary-market buyers pay 12.5% LTCG. | NISM; Kotak Neo; GoldenPi (Feb to Aug 2026) |
| A8 | **Yes.** SoA (non-demat) units can be gifted or transferred to anyone through the CAMS, KFintech or MF Central portals, after SEBI's 2025 change (AMFI phase I from 14 Aug 2024). | CAMS "Transfer of units" page; KFintech FAQ; Mint, 17 Jun 2025 |
| A16 | **s.394.** Self-funded education: nil up to ₹10 L a year, 2% above it. Loan-funded: nil. From 1 Apr 2026 (Finance Act 2026 cut it from 5%). | TDSMAN; Tax Garden; Bajaj Finserv |
| A17 | **s.58** (old 44AD and 44ADA merged). 8% of turnover, 6% of digital receipts; ₹2 Cr limit, ₹3 Cr if cash receipts are 5% or less. | Income Tax Dept FAQ on presumptive taxation; Taxmann |
| A4 | **Yes.** Units bought before 1 Apr 2023 are outside the specified-fund rule: long-term after 24 months at 12.5%. (Section text not re-read here.) | AMFI tax page; Mint, Jun 2026; Value Research |
| B5 | **Notified 8 Oct 2026** (Intermediaries Second Amendment Regulations, Chapter IIID, regs 16G to 16Q; Gazette 9 Oct). In force 180 days after publication, about 6 to 7 Apr 2027. It covers investment advisers, websites, social media and podcasts. Push notifications, SMS and pop-ups may link to the registration details instead of showing them (16I). Dark patterns (16M), testimonials and indicative returns (16O) are banned. | taxguru (practitioner) citing SEBI/LAD-NRO/GN/2026/323 |

**Narrowed (part answered; the rest still goes to the professional):**

- **A5 / A21:** a listed gold or silver ETF is long-term after 12 months; a gold FoF after 24. This is the AMC reading (HDFC AMC leaflet, Aug 2024). A21 still needs a CA to confirm it against s.2(101).
- **A7:** a gift is not a transfer under s.70. The receiver keeps the giver's cost and adds their holding period (practitioner sites). Still to confirm: the exact clause for cost and for holding period.
- **A9:** income on clubbed income (the accretion) is taxed in the spouse's own hands (Tax Garden, Apr 2026; long-standing case law). A one-line confirmation under s.99 is enough.
- **A12:** a loan is not a "transfer", so a genuine loan to a spouse is not clubbed (practitioner view). Still to ask: does an interest-free loan get challenged as a disguised gift?
- **A13:** 60% of the NPS corpus is exempt. The extra 20% allowed by PFRDA's 80% lump-sum option is taxed at slab rates. Still to ask: the section or Schedule number under the new Act.
- **A14:** interest credited after employment ends is taxable, even after 5 years of service (KPMG flash, Nov 2017, on an ITAT ruling). Still to ask: how the new Act treats it.
- **A33:** from 1 Apr 2026 a buyback is a capital gain under **s.69** of the 2025 Act, on payout less cost. Promoters pay extra tax to reach 30% (22% for a promoter company). Still open: a buyback accepted in March and paid in April.
- **A34:** sites say the holding period runs from the allotment date (practitioners only; CBDT Circular 704 covers broker-note dates for market purchases, not IPOs).
- **B2:** the CCPA guidelines apply to "any person, including any platform", with no transaction test. The Common Advertisement Code (16M) bans dark patterns for advisers anyway.
- **B3:** the DPDP Rules were notified 14 Nov 2025. Rule 10 (verifiable parental consent) starts **13 May 2027**. Still open: whether one manager's record of each adult's consent is enough.
- **B4:** the Common Advertisement Code bans indicative returns in **advertisements** (16O). Still open: in-app messages to existing clients.
- **B9:** IRDAI's 2024 regulations set up Bima Sugam and did **not** repeal the 2017 Web Aggregator Regulations (practitioner, Dec 2026; IRDAI amended the intermediary rules in Sep 2026). Still open: whether showing a cover gap needs a licence.

Also noticed: practitioners now cite a **SEBI Master Circular for Investment Advisers dated 6 Feb 2026** (para 10 covers advertising). It may replace the 27 Jun 2025 one named below.

## Already settled without a professional

These were open in the notes but are now decided or answered: SEBI fee cap (₹1.51 L per family a year or 2.5% of assets advised); free-trial bar (IA Regulations and Master Circular of 27 Jun 2025); GAAR threshold ₹3 Cr (not a practical risk for family placement).
