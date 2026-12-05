# Plan gaps as answerable cards (#180)

Short design. The founder decided the substance on 5 Dec 2026 (issue #180). This doc records the layout, copy and engine calls made while he was offline (delegated decisions); each is marked **call**.

## Intent

The Plan's "Make this plan complete" box is a list of sentences with links. Turn each gap into a card the family can act on in place. For shares bought in the year before a tradebook starts, a date question can bring them into the plan.

## Not doing

- Asking "long-term or short-term?" for anything.
- A term question for mutual funds (SIPs mix terms). Funds get a guided CAS import only.
- Loss moves on answered lots (**call**: answered lots feed only gain harvests and gifts, the moves that size with the cushion, not loss or switch moves).

## Engine

- **Reuse `termAnswers`.** A held-units answer is a `TermAnswer` with `held: true`, keyed by member, account and ISIN. `buyDate` is the asked date ("bought before this day") and `sellDate` is the day the answer was given (the field must hold a date to pass `normalizeState`). Sale matching in `buildLedger` skips held answers. Saved families have none, so they compute exactly as before.
- **Which lots.** Only lots `fillIn` (`engine/openingLots.ts`) guesses for units a holdings file shows that are still held: `opening-st` (the file's short-term rest) and `opening-est` (a file with no long-term count). Shares only (`isShareIsin`). Units sold before the file and bonus/demerger credits stay guessed.
- **The answered lot.** Dated the day before the asked date (or the day before the history, if earlier), not `estimated`, `approx: true` (so moves size with `APPROX_MARGIN`) and `answered: true`. Moves on it carry `answered` and a reason line that says they rest on the family's answer.
- **The file wins.** A file with a long-term count says the `opening-st` units were short-term on its date. An answer that would make them long-term on that date contradicts the broker, so it is ignored (`heldAnswerFits`). The card offers "Yes" only where the answer can count.
- **The question.** The asked date is today less 12 months: a lot dated the day before is long-term today (`isLongTerm`).

## Cards (**call** for layout and copy)

One card per gap, in a list inside the existing box. Each card: an `h3` title, one or two plain sentences, a row of buttons. Every card has **Skip for now**, which folds it into a "Skipped for now" line with a **Show** button (kept for this visit only, in component state; a reload shows the cards again).

1. **Shares bought before the tradebook** (`shares_no_dates`, when "Yes" can count)
   - Title: "When did {name} buy these shares?"
   - Body: "{₹ value} in {share names} was bought before {name}'s tradebook starts, so the app can't tell if it is long-term yet."
   - Question: "Did {name} buy all of these before {date}?"
   - Buttons: **Yes, all before {date}** · **Import last year's tradebook** · **Skip for now**
   - Note: "A yes counts them as long-term. Moves on them keep 10% of the room spare and say they rest on your answer. Not sure? Skip, and they stay out of the plan."
   - After Yes: a status line (`role="status"`) says what changed; the answers show as "You said {name} bought {n} shares before {date}." with **Change answer**, which removes them.
2. **Fund buy dates** (`funds_no_dates`)
   - Title: "Buy dates for {name}'s funds"
   - Body: "{₹ value} in mutual funds has no buy dates, so it gets no moves. One free statement fixes it:"
   - Steps: on MF Central, CAMS or KFintech, ask for the **detailed** CAS (not the summary) with {name}'s PAN and the email on their funds; it arrives by email as a PDF with a password; import it here.
   - Buttons: **Import the CAS** · **Skip for now**
3. **Fund needs a tax type** (`funds_to_check`): the existing text, **Pick tax types** (member page).
4. **Nothing imported** (`no_holdings`): title "Nothing imported for {name} yet", the existing line, **Import {name}'s files**.
5. **Every other gap** (old data, P&L again, buybacks): the existing sentence and its Import button, as a card.

Keyboard and screen reader: buttons and links are native; each card is an `article` labelled by its title; the question labels the button group; focus moves to the box heading when a card goes away.

## Approaches considered

- **Per-ISIN answers** (chosen): one `TermAnswer` per share and account the card lists. A share that joins the gap later is not covered by an old Yes.
- **One answer per member**: fewer records, but a Yes would quietly cover shares imported after it.
- **A new answers list**: ruled out by the founder (reuse `termAnswers`).

## Founder changes (6 Dec 2026)

- **A deck, not a list.** The box is headed "{n} things to clear up". One card shows at a time, with the next ones peeking behind; Skip brings the next up. **Show all** lays them out as a list (and shows skipped ones).
- **Money on each card, biggest first.** The share card says what a yes adds: the plan worked out with and without the answer (`answerGain`), net of any move it squeezes out of the shared room; zero says so ("A yes adds no new move this year"). Funds with no dates give "up to" their unsold equity-fund gain within the room left; a member with nothing imported, "up to" their room (`gapBenefit`). Other cards change how sure the plan is, not how much, so they carry no figure.
- **The card checks it worked** (`checkGaps`, kept for the visit until a reload, and reset when the family changes: sign-out, the sample, a restore). A gap that goes away shows "Cleared: …" with the tax-free gain the plan gained; gaps cleared together share one line, so the gain is counted once. A gap an import fixes, still there after a file of the kind that could fix it was imported for its member (a CAS for fund dates, a broker file for shares), says "Still missing after your import" and why.
