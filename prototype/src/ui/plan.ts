import { fundsToCheck } from './fundsToCheck';
import { computeFamily, countingSummaries, giverOf, isLaterBenefit, isMarked, isPlacement, pnlGroups, taxFreeGainOf, type FamilyState, type FamilyView, type Move, type UndatedSwitch } from '../engine/family';
import { doneThisSeason, type RecommendationRecord } from '../engine/records';
import { APPROX_MARGIN, heldAnswerFits, normAccount, isHoldingsFileRow, type UndatedShare } from '../engine/openingLots';
import { addDays, addMonths } from '../engine/dates';
import { QTY_SCALE, type ISODate, type Paise } from '../engine/types';
import { dateLabel, inr, possessive, twinName, units, unitWord } from './format';
import { currentPnls, hasYearPnl, preBuybackPnls, type ImportLike } from './warnings';

/** Days a move can be put on: from today to the last safe day, or to the end of the tax year when that is not known. */
export const datePickerBounds = (today: ISODate, yearEnd: ISODate, lastSafe: ISODate | null) => ({ min: today, max: lastSafe ?? yearEnd });

export const dateVerb = (kind: Move['kind']) => (kind === 'gift' ? 'Gift and sell on' : kind === 'switch_direct' ? 'Switch on' : 'Sell on');

/** Tax cut this year by a move (losses and waits); harvests, gifts and switches pay off later or in fees. */
const nowSavingOf = (m: Move) => (m.kind === 'harvest_loss' || m.kind === 'wait' ? m.saving : 0);

/** A placement gift worth more than this asks the family to sleep on it before marking it done (spec 2026-11-24 §5.4). */
export const SLEEP_ON_IT_ABOVE: Paise = 5_00_000_00;
export const sleepOnIt = (m: Move) => isPlacement(m) && m.value > SLEEP_ON_IT_ABOVE;

/** "Hari", "Hari and Kabir", "Hari, Kabir and Meera". */
export const nameList = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/**
 * Done moves that were marked (old data, or room that may be smaller) in any done record since the family last said
 * "Not done", with that marked snapshot. Sticky on purpose: a later import can write a `detected_done` holding a fresh,
 * unmarked snapshot, and it would win in `doneStatus`. Letting that count would make the headline depend on which
 * file was imported first (GUARDRAILS §3), so a move once done while marked stays uncounted.
 */
function markedWhenDone(records: RecommendationRecord[]): Map<string, Move> {
  const out = new Map<string, Move>();
  const detected = new Set<string>();
  for (const r of records) {
    if (r.event === 'undone' && !detected.has(r.moveId)) out.delete(r.moveId);
    if (r.event !== 'done' && r.event !== 'detected_done') continue;
    if (r.event === 'detected_done') detected.add(r.moveId);
    if (isMarked(r.move) && !out.has(r.moveId)) out.set(r.moveId, r.move);
  }
  return out;
}

/** Why a move on old data, or with room that may be smaller, is not counted ("it was based on data from …"). */
export const flaggedReason = (m: Move) =>
  m.oldData ? `it was based on data from ${dateLabel(m.oldData)}`
    : m.roomMayBeSmaller ? `gains booked since ${dateLabel(m.roomMayBeSmaller)} may not have been counted, so the tax-free room may have been smaller`
      : undefined;

/** Why a done move on old data, or with room that may be smaller, is left out of the totals. */
const notCountedNote = (m: Move) => { const why = flaggedReason(m); return why ? `Left out of the totals: ${why}.` : undefined; };

/**
 * The Plan screen's lists and headline. Done moves (marked, or seen in a statement) leave the open lists for "Done this
 * season", built from their records, so they stay counted after the next import sells the units and the move is gone.
 * A marked move (old data, or room that may be smaller) is left out of the headline and counts whether open or done.
 */
export function planView(fam: Pick<FamilyView, 'moves' | 'rules'>, records: RecommendationRecord[]) {
  // Placement moves have their own section ("Gifts to family who pay less tax"), so they stay out of these lists and counts.
  const marked = markedWhenDone(records);
  const done = doneThisSeason(records, fam.rules).filter((d) => !isPlacement(d.move)).map((d) => {
    const was = d.move.noRoom ? undefined : marked.get(d.move.id);
    return {
      ...d,
      counted: !d.move.noRoom && !was,
      label: was ? (d.detected ? 'Seen in your statement, not counted' : 'Done, not counted') : d.detected ? 'Done, seen in your statement' : 'Marked done',
      note: was ? notCountedNote(was) : undefined,
      reason: was ? flaggedReason(was) : undefined,
    };
  });
  const doneIds = new Set(done.map((d) => d.move.id));
  const open = fam.moves.filter((m) => !doneIds.has(m.id));
  const sum = (ms: Move[], f: (m: Move) => number) => ms.reduce((a, m) => a + f(m), 0);
  // A move on old data, or one whose room may be smaller, is shown but left out of the headline until it is fresh.
  const counted = open.filter((m) => !isMarked(m));
  const laterOf = (m: Move) => (isLaterBenefit(m) ? m.saving : m.kind === 'switch_direct' ? m.taxAvoided : 0);
  const doneMoves = done.filter((d) => d.counted).map((d) => d.move);
  const gainDone = sum(doneMoves, taxFreeGainOf);
  const nowDone = sum(doneMoves, nowSavingOf);
  return {
    open, done, gainDone, gainTotal: gainDone + sum(counted, taxFreeGainOf), nowDone, nowTotal: nowDone + sum(counted, nowSavingOf),
    laterSaving: sum(counted, laterOf),
    doneCount: doneMoves.length, liveCount: doneMoves.length + open.filter((m) => !m.noRoom).length,
  };
}

/**
 * The direct plan to buy on a switch (#76): the twin's ISIN, with its AMFI name when that differs from the held fund's
 * (a current funds file gives both plans the same scheme name). Null without a twin: the card then says to find it at
 * the fund house.
 */
export const directPlanLine = (m: Move | Pick<UndatedSwitch, 'name' | 'toIsin' | 'toName'>): string | null => {
  if (!('toIsin' in m) || !m.toIsin) return null;
  const name = twinName(m.name, m.toName);
  return `Direct plan to buy: ${name ? `${name} · ` : ''}ISIN ${m.toIsin}`;
};

/** A loss sale on an unlisted fund may pay an exit load the app can't work out (#115). Listed shares never do. */
export const exitLoadLine = (m: Move): string | null =>
  m.kind === 'harvest_loss' && m.exitLoadCheck ? 'Check the exit load in your fund statement before selling. Any exit load is not in the figures here.' : null;

/**
 * Moves still to do: not ticked done, and not seen as done in a statement (a `detected_done` record, which never sets the
 * tick). The same rule the move card and the Plan screen use, so Home and the member pages agree with them (#154).
 */
export function movesNotDone(moves: Move[], done: Record<string, boolean>, records: RecommendationRecord[]): Move[] {
  const seen = new Set(records.filter((r) => r.event === 'detected_done').map((r) => r.moveId));
  return moves.filter((m) => !done[m.id] && !seen.has(m.id));
}

/**
 * Home's "Act before it lapses" moves (#148): the biggest move of each kind first (a tax-free move: harvest, gift or
 * switch; a loss; a wait), so no kind is hidden behind "All N moves", then free slots by size. Shown in the plan's order.
 * A move with nothing left to do only fills a slot.
 */
export function homeMoves(moves: Move[], n = 3): Move[] {
  const kindOf = (m: Move) => (m.kind === 'harvest_loss' ? 'loss' : m.kind === 'wait' ? 'wait' : 'taxfree');
  const bySize = [...moves].sort((a, b) => Number(!!a.noRoom) - Number(!!b.noRoom) || b.saving - a.saving);
  const picked = new Set<Move>();
  for (const kind of ['taxfree', 'loss', 'wait']) {
    const best = bySize.find((m) => !m.noRoom && kindOf(m) === kind);
    if (best && picked.size < n) picked.add(best);
  }
  for (const m of bySize) if (picked.size < n) picked.add(m);
  return moves.filter((m) => picked.has(m));
}

/**
 * A wait card's next step (#149): once the lot turns long-term, the gain (or the part the room left holds) can be sold and
 * bought back inside the member's room before the year ends. The figure is the engine's `harvestRoom`.
 */
export const waitRoomLine = (m: Move, nameOf: (id: string) => string): string | null => {
  if (m.kind !== 'wait' || !m.harvestRoom || !m.harvestQty) return null;
  const whose = possessive(nameOf(m.memberId));
  const room = `can be made tax-free inside ${whose === 'Your' ? 'your' : whose} room: sell and buy back before 31 Mar. Check the figures again on the day.`;
  return m.harvestQty >= m.qty
    ? `After ${dateLabel(m.until, false)} this gain (${inr(m.harvestRoom)} at today's price) ${room}`
    : `After ${dateLabel(m.until, false)}, ${units(m.harvestQty)} ${unitWord(m.isin, m.harvestQty)} (${inr(m.harvestRoom)} of gain at today's price) ${room}`;
};

/** Import with one member already picked: `#import-<memberId>`. */
export const importHref = (memberId: string) => `#import-${memberId}`;
export const importMemberOf = (route: string) => (route.startsWith('import-') ? route.slice(7) || undefined : undefined);

export interface PlanGap {
  memberId: string;
  key: 'no_holdings' | 'shares_no_dates' | 'funds_no_dates' | 'funds_to_check' | 'holdings_no_date' | 'buyback_pnl' | 'pnl_again' | 'pnl_overlap' | 'old_data' | 'old_room' | 'income_needed' | 'sale_type_unknown' | 'tradebook_again' | 'gift_question';
  text: string;
  /** Where to fix it. */
  href: string;
  action: string;
  /** The value left out, where the card shows it (funds with no buy dates). */
  value?: Paise;
}

type HeldPositionLike = { memberId: string; isin?: string; qty?: number; source?: string; ltQty?: number; cost?: number; account?: string; asOf?: ISODate };
type SummaryLike = { importId?: string; memberId: string; account: string; summary: { from: ISODate | null; to: ISODate | null } };
const rupees = (p: number) => `₹${Math.round(p / 100).toLocaleString('en-IN')}`;

/**
 * The value of units a holdings row shows that the member's lots do not explain: the row's units less the units held
 * in that security, at its latest price. Zero when the lots cover the row.
 */
export function unexplainedValue(
  fam: Pick<FamilyView, 'members'> & Partial<Pick<FamilyView, 'securities'>>, memberId: string, isin: string, positionQty: number,
): Paise {
  const held = fam.members.find((m) => m.member.id === memberId)?.holdings.find((h) => h.isin === isin);
  const short = positionQty - (held?.qty ?? 0);
  const price = fam.securities?.get(isin)?.price ?? held?.price ?? 0;
  return short > 0 ? Math.round((short * price) / QTY_SCALE) : 0;
}

/** The gap for mutual funds with no buy dates, worth `funds`: the detailed CAS has every purchase. */
export const fundsNoDatesGap = (memberId: string, name: string, funds: Paise): PlanGap => ({
  memberId, key: 'funds_no_dates', href: importHref(memberId), action: 'Import', value: funds,
  text: `${name}: ${rupees(funds)} in mutual funds has no buy dates, so it gets no moves. Import their detailed CAS (free from MF Central, CAMS or KFintech): it has every purchase.`,
});

/** The gap for shares with no buy dates, worth `shares`, when no holdings file gives a long-term count. */
export const sharesNoDatesGap = (memberId: string, name: string, shares: Paise): PlanGap => ({
  memberId, key: 'shares_no_dates', href: importHref(memberId), action: 'Import',
  text: `${name}: ${rupees(shares)} in shares has no buy dates, so it gets no moves. Import the broker's holdings file, or tradebooks going back to the first purchase.`,
});

/**
 * What keeps the plan from being complete, per member, each with the file or step that fixes it. Holdings without
 * buy dates get no moves; funds with an unknown tax type get none either.
 */
export function planGaps(
  fam: Pick<FamilyView, 'members'> & Partial<Pick<FamilyView, 'securities' | 'holdingsNotes' | 'rules' | 'oldAccounts' | 'oldRoom' | 'brokerAdjustments' | 'tradebookAgain' | 'booked' | 'gifts'>>, positions: HeldPositionLike[], brokerSummaries: SummaryLike[] = [],
  imports: ImportLike[] = [],
): PlanGap[] {
  const out: PlanGap[] = [];
  // A Tax P&L read before buybacks counted can't close the buyback caveat; it asks to be imported again instead.
  const yearPnl = fam.rules ? hasYearPnl(currentPnls(brokerSummaries, imports), fam.rules) : () => true;
  const oldIds = preBuybackPnls(imports);
  // Only the totals that count: a P&L imported again replaces the old one, which then asks nothing.
  const counting = countingSummaries(brokerSummaries);
  const isOld = (b: SummaryLike) => !!b.importId && oldIds.has(b.importId);
  const inYear = (b: SummaryLike) => !!fam.rules && (b.summary.from ?? fam.rules.start) <= fam.rules.end && (b.summary.to ?? fam.rules.end) >= fam.rules.start;
  for (const v of fam.members) {
    const { id, name } = v.member;
    if (v.holdings.length === 0) {
      // "Nothing to import" answered, and still no file for them: nothing is missing.
      const anyFile = positions.some((p) => p.memberId === id) || imports.some((i) => i.memberId === id);
      if (v.member.noFiles && !anyFile) continue;
      out.push({ memberId: id, key: 'no_holdings', text: `${name}: nothing imported yet. Their holdings file is enough for a first plan.`, href: importHref(id), action: 'Import' });
      continue;
    }
    // Lots with guessed dates, plus units a holdings file shows that the history does not explain at all (bought
    // before the tradebook, in a security that also traded since).
    const missing = new Map<string, number>();
    for (const p of positions) {
      if (p.memberId !== id || !p.isin || p.qty == null) continue;
      missing.set(p.isin, Math.max(missing.get(p.isin) ?? 0, p.qty));
    }
    const unexplained = (isin: string) => unexplainedValue(fam, id, isin, missing.get(isin) ?? 0);
    // Units that may be a gift ask that first: a yes dates them, with no file to import (#31).
    const mayBeGift = (fam.gifts?.open ?? []).filter((g) => g.toId === id);
    const asked = new Set(mayBeGift.map((g) => g.isin));
    const undated = (fund: boolean) => v.holdings
      .filter((h) => !asked.has(h.isin) && h.isin.startsWith('INF') === fund && h.uncertainLots > 0)
      .reduce((a, h) => a + h.lots.filter((l) => !l.certain).reduce((b, l) => b + (l.value ?? 0), 0), 0)
      + [...missing.keys()].filter((isin) => !asked.has(isin) && isin.startsWith('INF') === fund).reduce((a, isin) => a + unexplained(isin), 0);
    if (mayBeGift.length) {
      const g = mayBeGift[0]!, from = fam.members.find((m) => m.member.id === g.fromId)?.member.name ?? 'a relative';
      out.push({
        memberId: id, key: 'gift_question', href: `#member-${id}`, action: 'Answer',
        text: mayBeGift.length === 1
          ? `${name}: some units of ${fam.securities?.get(g.isin)?.name ?? g.isin} may be a gift from ${from.trim().toLowerCase() === 'you' ? 'you' : from}. If they were, their cost and buy dates are already known here.`
          : `${name}: units of ${asked.size} ${asked.size === 1 ? 'holding' : 'holdings'} may be gifts from family. If they were, their cost and buy dates are already known here.`,
      });
    }
    const shares = undated(false);
    // Set when a gap already asks for the holdings file again, so the undated-file gap below doesn't repeat it.
    let askedAgain = false;
    if (shares > 0) {
      const mine = positions.filter((p) => p.memberId === id && p.ltQty != null);
      const stale = mine.some((p) => p.cost == null);
      const filled = mine.some((p) => p.cost != null);
      askedAgain = stale;
      out.push({
        memberId: id, key: 'shares_no_dates', href: importHref(id), action: 'Import',
        text: stale
          ? `${name}: ${rupees(shares)} in shares has no buy dates. Import their holdings file again: it now fills in shares bought before the tradebook.`
          : filled
            ? `${name}: ${rupees(shares)} in shares was bought in the year before the tradebook starts, so the app can't tell when it turns long-term. Import last year's tradebook.`
            : sharesNoDatesGap(id, name, shares).text,
      });
    }
    const funds = undated(true);
    if (funds > 0) {
      out.push(fundsNoDatesGap(id, name, funds));
    }
    // A holdings file saved before files were dated never trims: importing it again lets sold or moved shares drop out.
    // Not when a dated file for that account decides instead, or another gap already asks for the file again.
    const holdingsFile = positions.filter((p) => p.memberId === id && p.source != null && isHoldingsFileRow(p.source, p.isin ?? ''));
    const datedAccounts = new Set(holdingsFile.filter((p) => p.asOf).map((p) => normAccount(p.account)));
    if (!askedAgain && holdingsFile.some((p) => !p.asOf && !datedAccounts.has(normAccount(p.account)))) {
      const whose = possessive(name);
      out.push({
        memberId: id, key: 'holdings_no_date', href: importHref(id), action: 'Import',
        text: `Import ${whose === 'Your' ? 'your' : whose} holdings file again so sold or moved shares drop out.`,
      });
    }
    // A Tax P&L for this year read before buybacks from 1 Apr 2026 counted as capital gains may lack them.
    const again = new Set<string>();
    for (const b of counting) {
      if (b.memberId !== id || again.has(b.account) || !isOld(b) || !inYear(b)) continue;
      again.add(b.account);
      const broker = b.account.trim() || 'your broker';
      out.push({
        memberId: id, key: 'pnl_again', href: importHref(id), action: 'Import',
        text: `${name}: import ${broker}'s tax P&L for ${fam.rules!.label} again. It was read before buybacks from 1 Apr 2026 counted as capital gains.`,
      });
    }
    // A tax P&L sale that the stored trade history lacks, in a family saved before the two files' rows were told apart (#62).
    for (const a of (fam.tradebookAgain ?? []).filter((x) => x.memberId === id)) {
      const broker = a.account.trim() || 'your broker';
      out.push({
        memberId: id, key: 'tradebook_again', href: importHref(id), action: 'Import',
        text: `${name}: import ${broker}'s trade history again. A sale in its tax P&L isn't in the trade history saved here, so its gain may be missing from the figures.`,
      });
    }
    // P&Ls that partly overlap: the broker correction takes the safe side over them, one P&L for the year is exact.
    // Clears once one P&L covers the whole group (it then replaces them, `countingSummaries`).
    if (fam.rules && pnlGroups(brokerSummaries).some((g) => g.memberId === id && g.group.length > 1 && inYear(g))) {
      out.push({
        memberId: id, key: 'pnl_overlap', href: importHref(id), action: 'Import',
        text: `${possessive(name)} tax P&L files overlap. Import one tax P&L for ${fam.rules.label} from 1 Apr to today.`,
      });
    }
    // Trimmed units may include a buyback, a capital gain from 1 Apr 2026 that only the Tax P&L shows.
    for (const t of fam.holdingsNotes?.trimmed ?? []) {
      if (t.memberId !== id || yearPnl(id, t.account) || again.has(t.account)) continue;
      out.push({
        memberId: id, key: 'buyback_pnl', href: importHref(id), action: 'Import',
        text: `${name}: if any shares left ${t.account} in a buyback this year, that gain counts. Import ${t.account}'s tax P&L.`,
      });
    }
    // Held or sold this year and still unknown, or picked against a cited entry (#91).
    const check = fundsToCheck(fam, id).length;
    if (check > 0) {
      out.push({
        memberId: id, key: 'funds_to_check', href: `#member-${id}`, action: 'Pick',
        text: `${name}: ${check} ${check === 1 ? 'fund needs its' : 'funds need their'} tax type checked.`,
      });
    }
    // A broker sale the history doesn't show, of unknown kind (#190, #196): only sell-and-buy-back until it is known.
    // One card per account, naming the file that settles it.
    const unknown = (fam.brokerAdjustments ?? []).filter((a) => a.memberId === id && a.fundTypeUnknown);
    for (const account of [...new Set(unknown.map((a) => a.account))]) {
      const mine = unknown.filter((a) => a.account === account);
      const funds = mine.some((a) => /mutual fund/i.test(a.label));
      const file = funds ? `the fund tradebook for ${account} (or the detailed CAS) covering this year's sales` : `${account}'s tradebooks going back to when the sold units were bought`;
      out.push({
        memberId: id, key: 'sale_type_unknown', href: importHref(id), action: 'Import',
        text: `${name}: ${mine[0]!.broker}'s tax P&L has sales the trade history doesn't show, so we can't tell what kind of holding they were. Until then only sell-and-buy-back moves are suggested, sized as if those sales used the tax-free room. Import ${file}.${
          // A tender is in no tradebook; a tax P&L saved before #203 left it out beside one, so only a re-import reads it.
          funds ? '' : ` If shares left ${account} in a buyback this year, import ${mine[0]!.broker}'s tax P&L again too.`}`,
      });
    }
    // Income too vague to size room by: no harvest until it is added (#193).
    if (v.year.room.incomeNeeded) {
      const whose = possessive(name) === 'Your' ? 'your' : possessive(name), their = whose === 'your' ? 'your' : 'their';
      out.push({
        memberId: id, key: 'income_needed', href: '#family', action: 'Add income',
        text: v.member.income == null
          ? `Add ${whose} income to see ${their} harvest room. Until then no harvest or fund switch is suggested: near ₹12 L or ₹50 L of income, either can cost tax.`
          : `Add ${whose} income as amounts to see ${their} harvest room. The top tax slab doesn't say how near ₹50 L of income it is, where a harvest can cost tax.`,
      });
    }
    // Accounts whose newest data is old: their moves are marked and left out of the headline.
    for (const o of fam.oldAccounts ?? []) {
      if (o.memberId !== id) continue;
      out.push({
        memberId: id, key: 'old_data', href: importHref(id), action: 'Import',
        text: `${possessive(name)} ${o.account}: newest data from ${dateLabel(o.newest)}, so its moves may be out of date. Import today's holdings file.`,
      });
    }
    // A member whose room a move uses while that room rests on old data: gains booked since may be missing.
    for (const o of fam.oldRoom ?? []) {
      if (o.memberId !== id) continue;
      out.push({
        memberId: id, key: 'old_room', href: importHref(id), action: 'Import',
        text: `${possessive(name)} tax-free room: gains booked since ${dateLabel(o.since)} may not be counted. Import this year's tax P&L.`,
      });
    }
  }
  return out;
}

type ShareNotes = Pick<FamilyView, 'asOf' | 'holdingsNotes' | 'securities'>;
const withNames = (fam: ShareNotes, list: UndatedShare[]) => list.map((u) => {
  const sec = fam.securities.get(u.isin);
  return { ...u, name: sec?.name ?? u.isin, value: Math.round(((sec?.price ?? 0) * u.qty) / QTY_SCALE) };
});

/**
 * The date question for one member's shares bought before the tradebook (#180): "bought all of these before `asked`?",
 * today less 12 months. Only shares a yes can count (`heldAnswerFits`) and not yet answered. `from`–`to` is the year
 * before the first listed share's tradebook, the tradebook that would date them instead. Null when nothing to ask.
 */
export function shareQuestion(fam: ShareNotes, memberId: string) {
  const asked = addMonths(fam.asOf, -12);
  const shares = withNames(fam, fam.holdingsNotes.undatedShares.filter((u) => u.memberId === memberId && !u.answered && heldAnswerFits(u, asked)));
  if (shares.length === 0) return null;
  const { account, before } = shares[0]!;
  return { asked, shares, value: shares.reduce((a, x) => a + x.value, 0), account, from: addMonths(addDays(before, 1), -12), to: before };
}

/** Shares whose date answer is in use, for "You said … Change answer". */
export const heldAnswers = (fam: ShareNotes, memberId: string) =>
  withNames(fam, fam.holdingsNotes.undatedShares.filter((u) => u.memberId === memberId && u.answered));

/** Tax-free gain across every move, marked ones too: what a gap card can promise, or a cleared one report. */
export const taxFreeTotal = (moves: Move[]): Paise => moves.reduce((a, m) => a + taxFreeGainOf(m), 0);

/**
 * The money a gap card can name (#180), always a ceiling (`upTo`): funds with no dates, their unsold equity-fund gain
 * within the member's room left; a member with nothing imported, that room. Null for every other gap: they change how
 * sure the plan is, not how much it holds. The share question's exact figure is `answerGain`.
 */
export function gapBenefit(fam: Pick<FamilyView, 'members'>, gap: Pick<PlanGap, 'memberId' | 'key'>): { amount: Paise; upTo: true } | null {
  const v = fam.members.find((x) => x.member.id === gap.memberId);
  if (!v) return null;
  let amount = 0;
  if (gap.key === 'no_holdings') amount = v.roomAfterPlan;
  if (gap.key === 'funds_no_dates') {
    const gain = v.holdings.filter((h) => h.isin.startsWith('INF') && h.taxType === 'equity')
      .reduce((a, h) => a + h.lots.filter((l) => !l.certain).reduce((b, l) => b + Math.max(0, l.gain ?? 0), 0), 0);
    amount = Math.min(gain, v.roomAfterPlan);
  }
  return amount > 0 ? { amount, upTo: true } : null;
}

/** The held answers a yes to `q` saves (`TermAnswer.held`), dated the day it is given. */
export const yesAnswers = (memberId: string, q: NonNullable<ReturnType<typeof shareQuestion>>, today: ISODate) =>
  q.shares.map((u) => ({ memberId, account: u.account, isin: u.isin, sellDate: today, buyDate: q.asked, held: true as const }));

/**
 * The tax-free gain a yes to the share question would add to the plan, worked out both ways from the same input so
 * only the answer differs (room is shared, so a yes can also squeeze other moves; this is the net).
 */
export function answerGain(input: FamilyState, fam: Pick<FamilyView, 'asOf' | 'rules'>, memberId: string, q: NonNullable<ReturnType<typeof shareQuestion>>): Paise {
  const run = (extra: FamilyState['termAnswers']) => taxFreeTotal(computeFamily({ ...input, termAnswers: [...(input.termAnswers ?? []), ...(extra ?? [])] }, fam.asOf, fam.rules).moves);
  return Math.max(0, run(yesAnswers(memberId, q, fam.asOf)) - run([]));
}

/** What the Plan remembers about its gap cards for this visit and this family (`checkGaps`). */
export const gapMemory = () => ({
  family: '',
  seen: new Map<string, { label: string; total: Paise; imports: number }>(),
  /** Gaps cleared on the same render share one line, keyed by their keys joined with a space. */
  cleared: new Map<string, { keys: string[]; label: string; gained: Paise }>(),
});

/**
 * The check behind each card (#180). Gaps seen before and gone now are cleared, on one line, with the tax-free gain the
 * plan gained since they were last seen. A gap still there after a file that could fix it was imported (`imports`, counted
 * by the caller) is still missing. A gap that comes back (an answer taken back) takes its line off the cleared list.
 * Another family (`family`) starts afresh. Mutates `memory`.
 */
export function checkGaps(
  memory: ReturnType<typeof gapMemory>, family: string, gaps: Array<{ k: string; memberId: string; label: string; imports: number }>, total: Paise,
): { cleared: Array<{ k: string; label: string; gained: Paise }>; stillMissing: string[] } {
  if (memory.family !== family) { memory.family = family; memory.seen.clear(); memory.cleared.clear(); }
  const now = new Set(gaps.map((g) => g.k));
  const gone = [...memory.seen].filter(([k]) => !now.has(k));
  if (gone.length) {
    const keys = gone.map(([k]) => k);
    memory.cleared.set(keys.join(' '), { keys, label: nameList(gone.map(([, s]) => s.label)), gained: Math.max(0, total - gone[0]![1].total) });
    keys.forEach((k) => memory.seen.delete(k));
  }
  const stillMissing: string[] = [];
  for (const g of gaps) {
    for (const [ck, c] of memory.cleared) if (c.keys.includes(g.k)) memory.cleared.delete(ck);
    const s = memory.seen.get(g.k);
    if (!s) { memory.seen.set(g.k, { label: g.label, total, imports: g.imports }); continue; }
    s.total = total;
    if (g.imports > s.imports) stillMissing.push(g.k);
  }
  return { cleared: [...memory.cleared].map(([k, { label, gained }]) => ({ k, label, gained })), stillMissing };
}

/** Shown only when the room left spare is at least this much. */
const NUDGE_MIN: Paise = 1_000_00;

/** The tax year before the one `date` falls in, e.g. "FY 2023-24" for 2 May 2024. */
function yearBefore(date: ISODate): string {
  const [y, m] = date.split('-').map(Number) as [number, number];
  const start = (m >= 4 ? y : y - 1) - 1;
  return `FY ${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/**
 * For a move sized from units bought before the trade history (`approx`): the room it left spare, and the tax year
 * whose tradebook would let it be used. `fy` is the year before the account's oldest tradebook, or null when there is
 * none. Null for an exact move or when the room is under ₹1,000 (rounded to ₹100).
 */
export function cushionNudge(move: Move, fam: Pick<FamilyView, 'tradebookFrom'>): { fy: string | null; rupees: Paise } | null {
  // A placement uses no room this season, so it leaves none spare.
  if (!move.approx || move.noRoom || isPlacement(move)) return null;
  const gain = move.kind === 'harvest_loss' ? move.loss : move.gain;
  const rupees = Math.round((Math.abs(gain) * APPROX_MARGIN) / 10_000) * 10_000;
  if (rupees < NUDGE_MIN) return null;
  const memberId = giverOf(move);
  const oldest = fam.tradebookFrom[`${memberId}|${normAccount(move.account)}`];
  return { fy: oldest ? yearBefore(oldest) : null, rupees };
}

// ---- The savings moment (#108): the Plan headline, basket, share line and Harvest done ----

export type PlanView = ReturnType<typeof planView>;

/**
 * Harvest done: every move that can be done now is done, and there was at least one. A `switch_direct` not yet due
 * is left out of both counts, so no one has to tick a switch they can't make yet. Not "basket full": loss and wait
 * moves never fill the basket but still have to be ticked, and a flagged open move keeps it open.
 */
export function harvestDone(v: Pick<PlanView, 'open' | 'doneCount' | 'liveCount'>): boolean {
  const notDue = v.open.filter((m) => m.kind === 'switch_direct' && m.when !== 'now' && !m.noRoom).length;
  const live = v.liveCount - notDue;
  return live > 0 && v.doneCount === live;
}

/** How full the Plan's basket is: gains made tax-free over gains that can be, 0 with nothing to fill. */
export const basketLevel = (v: Pick<PlanView, 'gainDone' | 'gainTotal'>): number => (v.gainTotal > 0 ? Math.min(1, v.gainDone / v.gainTotal) : 0);

/** One row of "How it adds up": a move with a tax-free gain, counted toward the headline or not (flagged). */
export interface AddsUpRow { move: Move; gain: Paise; done: boolean; counted: boolean; reason?: string }

/**
 * "How it adds up": the moves behind the headline. Counted rows (done first) sum to `gainTotal`; flagged moves with
 * a gain follow, not counted, with their reason. Wait and loss moves make no gain tax-free, so they are not rows.
 */
export function addsUp(v: Pick<PlanView, 'open' | 'done'>): AddsUpRow[] {
  const rows: AddsUpRow[] = [];
  const flagged: AddsUpRow[] = [];
  for (const d of v.done) {
    const gain = taxFreeGainOf(d.move);
    if (gain <= 0 || d.move.noRoom) continue;
    if (d.counted) rows.push({ move: d.move, gain, done: true, counted: true });
    else flagged.push({ move: d.move, gain, done: true, counted: false, reason: d.reason });
  }
  for (const m of v.open) {
    const gain = taxFreeGainOf(m);
    if (gain <= 0 || m.noRoom) continue;
    if (isMarked(m)) flagged.push({ move: m, gain, done: false, counted: false, reason: flaggedReason(m) });
    else rows.push({ move: m, gain, done: false, counted: true });
  }
  return [...rows, ...flagged];
}

/** True when a move sized from an average cost (`approx`) counts toward the figure, which then reads "about". */
export const approxIn = (rows: AddsUpRow[], doneOnly = false) => rows.some((r) => r.counted && (!doneOnly || r.done) && !!r.move.approx);

/**
 * The one line "Copy this to share" copies. "made" only for gains already made tax-free; before anything is done,
 * "can be made". Always "estimated"; "About" too when an approximate-cost move counts. Null in the zero state.
 */
export function shareLine(v: PlanView): string | null {
  const made = v.gainDone > 0;
  const figure = made ? v.gainDone : v.gainTotal;
  if (figure <= 0) return null;
  const about = approxIn(addsUp(v), made);
  return `${about ? 'About ' : ''}${inr(figure)} of family gains ${made ? 'made' : 'can be made'} tax-free this year (estimated, via Harvesting)`;
}

/** The toast after a tick. A flagged move gives its reason, and never promises it will count later (`markedWhenDone`). */
export const doneToast = (m: Move): string => {
  const why = isMarked(m) ? flaggedReason(m) : undefined;
  return why ? `Marked done. Not counted: ${why}.` : 'Marked done.';
};

/** The toast when the last move that can be done now is ticked. */
export const harvestDoneToast = (v: PlanView): string =>
  `${approxIn(addsUp(v), true) ? 'About ' : ''}${inr(v.gainDone)} of gains made tax-free this season, estimated. See you next March.`;

/** One line of the "What's left" card under Harvest done, with the link that fixes it when there is one. */
export interface LeftLine { text: string; href?: string; muted?: boolean }

/** The short import line for each gap the plan still has, keyed by the file that fixes it. */
const LEFT_BY_GAP: Partial<Record<PlanGap['key'], (whose: string) => string>> = {
  old_room: (w) => `Import ${w} tax P&L for this year.`,
  pnl_again: (w) => `Import ${w} tax P&L for this year.`,
  pnl_overlap: (w) => `Import ${w} tax P&L for this year.`,
  buyback_pnl: (w) => `Import ${w} tax P&L for this year.`,
  no_holdings: (w) => `Import ${w} holdings file.`,
  old_data: (w) => `Import ${w} holdings file.`,
  holdings_no_date: (w) => `Import ${w} holdings file.`,
  shares_no_dates: (w) => `Import ${w} holdings file or older tradebooks.`,
  funds_no_dates: (w) => `Import ${w} detailed CAS.`,
  funds_to_check: (w) => `Pick a tax type for ${w} funds to check.`,
  income_needed: (w) => `Add ${w} income on the Family page.`,
  sale_type_unknown: (w) => `Import ${w} full trade history.`,
  tradebook_again: (w) => `Import ${w} trade history again.`,
  gift_question: (w) => `Say if ${w} new units were a gift.`,
};

/**
 * "What's left" once the harvest is done (#141), from real state only: an import line for each gap the plan still has
 * (one per member and file), a settle check and a re-import when any move was marked done by hand (a detected done is
 * already in a statement), and the day the room resets. A flagged move gets its import line and never a promise that
 * it will count later (`markedWhenDone`).
 */
export function whatsLeft(
  v: Pick<PlanView, 'done'>, gaps: Array<Pick<PlanGap, 'memberId' | 'key' | 'href'>>, nameOf: (id: string) => string, rules: { end: ISODate },
): LeftLine[] {
  const out: LeftLine[] = [];
  const seen = new Set<string>();
  for (const g of gaps) {
    const line = LEFT_BY_GAP[g.key];
    if (!line) continue;
    const whose = possessive(nameOf(g.memberId));
    const text = line(whose === 'Your' ? 'your' : whose);
    if (seen.has(text)) continue;
    seen.add(text);
    out.push({ text, href: g.href });
  }
  const byHand = v.done.filter((d) => !d.detected);
  if (byHand.length > 0) out.push({ text: "Check each sale in your broker's tax P&L once it settles." });
  if (byHand.some((d) => d.move.kind !== 'wait')) out.push({ text: 'Import the new statements so next year starts from the new buy prices.' });
  const [y, m, d] = rules.end.split('-').map(Number) as [number, number, number];
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  out.push({ text: `The tax-free room resets on ${dateLabel(next)}.`, muted: true });
  return out;
}

/** Home's headline sentence (#141), around the figure. Always "estimated" (GUARDRAILS §6). Null: show the family name alone. */
export interface HomeHeadline { lead: string; about: boolean; figure: Paise; tail: string; say: string }

export function homeHeadline(v: PlanView, o: { family: string; isSample: boolean; rules: { label: string; end: ISODate }; ended: boolean }): HomeHeadline | null {
  if (v.gainTotal <= 0) return null;
  const finished = harvestDone(v);
  // After the year ends, open moves can't be made any more: only what was done stands.
  const made = finished || o.ended;
  const figure = made ? v.gainDone : v.gainTotal;
  if (figure <= 0) return null;
  const about = approxIn(addsUp(v), made);
  const yearEnd = new Date(`${o.rules.end}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const when = finished ? 'this season' : o.ended ? `in ${o.rules.label}` : `before ${yearEnd}`;
  const verb = made ? 'made' : 'can make';
  const tail = ` of gains tax‑free ${when}, estimated.`;
  return {
    lead: `${o.isSample ? `The ${o.family}` : o.family} ${verb} ${about ? 'about ' : ''}`,
    about,
    figure,
    tail,
    say: `${o.family} ${verb} ${about ? 'about ' : ''}${inr(figure)} of gains tax-free ${when}, estimated`,
  };
}
