import { isElssFund } from './categories';
import { isLongTerm } from './dates';
import { FY_2026_27, type TaxRules } from './rules';
import { longTermMonthsFor, lotTaxType } from './tax';
import { QTY_SCALE, type IntradayTrade, type Ledger, type ISODate, type Lot, type Paise, type Qty, type Realised, type Security, type TermAnswer, type Txn } from './types';

export const lotKey = (memberId: string, isin: string, account = '') => `${memberId}|${isin}|${account}`;

/** Share of `total` for `part` of `whole`, rounded to the paisa. */
export const prorate = (total: Paise, part: Qty, whole: Qty): Paise => (whole === 0 ? 0 : Math.round((total * part) / whole));

/**
 * Cost to use for a lot portion. Grandfathering (old s.112A / s.55(2)(ac)): for listed equity bought on or before
 * 31 Jan 2018, cost is the higher of actual cost and the lower of (FMV on 31 Jan 2018, sale value).
 */
export function effectiveCost(
  lot: Pick<Lot, 'date'>,
  actualCost: Paise,
  qty: Qty,
  saleValue: Paise,
  security: Security | undefined,
  rules: TaxRules,
): Paise {
  if (!security?.fmv2018 || security.taxType !== 'equity' || lot.date > rules.grandfatherDate) return actualCost;
  const fmv = Math.round((security.fmv2018 * qty) / QTY_SCALE);
  return Math.max(actualCost, Math.min(fmv, saleValue));
}

/**
 * Tax type and term of a sold lot. The type is per lot (debt units bought before April 2023 are other long-term);
 * unknown securities are treated as listed shares, as before.
 */
export function lotTerms(sec: Security | undefined, buyDate: ISODate, sellDate: ISODate, rules: TaxRules): Pick<Realised, 'taxType' | 'term'> {
  const taxType = sec ? lotTaxType(sec, buyDate, rules) : 'equity';
  const months = longTermMonthsFor(taxType, sec?.listed ?? true, rules);
  return { taxType, term: months != null && isLongTerm(buyDate, sellDate, months) ? 'lt' : 'st' };
}

/**
 * Tax type and term of a sale from a guessed lot (`estimated`): the buy date is unknown, so the term is set the safe
 * way for room. ELSS is always long-term (its units sell only after the lock-in); non-equity keeps its own type and the
 * term from the guessed date; anything else counts a gain long-term (it uses room) and a loss short-term (it is set
 * off against short-term gains first). The family's answer for the sale, a term or a buy date, overrides the guess.
 */
function unknownTerms(
  sec: Security | undefined, lotDate: ISODate, sellDate: ISODate, gain: Paise, rules: TaxRules, answer: TermAnswer | undefined,
): Pick<Realised, 'taxType' | 'term' | 'termUnknown'> & Partial<Pick<Realised, 'buyDate'>> {
  if (answer?.buyDate) return { ...lotTerms(sec, answer.buyDate, sellDate, rules), buyDate: answer.buyDate };
  const own = lotTerms(sec, lotDate, sellDate, rules);
  if (answer?.term) return { taxType: own.taxType, term: answer.term };
  if (sec && isElssFund(sec)) return { taxType: own.taxType, term: 'lt', termUnknown: true };
  if (own.taxType !== 'equity') return { ...own, termUnknown: true };
  return { taxType: own.taxType, term: gain >= 0 ? 'lt' : 'st', termUnknown: true };
}

/**
 * Tax type and term of a sale from `lot`: from its buy date, or by `unknownTerms` when the lot is guessed. Booked,
 * planned and simulated sales all go through here.
 */
export function saleTerms(
  sec: Security | undefined, lot: Pick<Lot, 'date' | 'estimated' | 'answered'>, sellDate: ISODate, gain: Paise, rules: TaxRules, answer?: TermAnswer,
): Pick<Realised, 'taxType' | 'term' | 'termUnknown'> & Partial<Pick<Realised, 'buyDate'>> {
  // An answered lot (#180) is long-term only for moves: a sale from it keeps the unknown-term rules and its own answer.
  return lot.estimated || lot.answered ? unknownTerms(sec, lot.date, sellDate, gain, rules, answer) : lotTerms(sec, lot.date, sellDate, rules);
}

/**
 * A sale under the member taxed on it: a clubbed gift's gain is the giver's (s.99, #31), or counts for both where it is
 * clubbed only for a son's wife and the app can't tell, or the sale may have taken the holder's own units (`unsureCost`). A clubbed loss counts for no one: the giver's Tax P&L still
 * books the gift itself, so the same fall in value would count twice.
 */
export function taxedRows(r: Realised): Realised[] {
  const g = r.gift, to = g?.clubbedTo ?? (g?.clubbedBefore && r.sellDate < g.clubbedBefore.until ? g.clubbedBefore.to : undefined);
  if (!to) return [r];
  if (r.gain <= 0) return [];
  return [...(g!.clubbedMaybe || g!.unsureCost != null ? [r] : []), { ...r, memberId: to }];
}

/**
 * A sale as the holder's broker books it: units a relative gave count from the day and cost they arrived at (#31). With
 * no known cost the broker's gain is taken as nil, so a correction never takes the true gain away.
 */
export function asBrokerSees(r: Realised, sec: Security | undefined, rules: TaxRules): Realised {
  if (!r.gift) return r;
  const cost = r.gift.broker ? prorate(r.gift.broker.cost, r.qty, r.gift.broker.qty) : r.proceeds;
  return { ...r, cost, gain: r.proceeds - cost, buyDate: r.gift.on, ...lotTerms(sec, r.gift.on, r.sellDate, rules) };
}

/** Account labels are free text: one account matches whatever the spaces and case. */
export const normAccount = (a?: string): string => (a ?? '').trim().toLowerCase();

/**
 * Replays every transaction in date order and matches sells to buys first-in-first-out, per member, security and
 * account (demat or folio), as the depositories do. Sales from guessed lots get their term from `unknownTerms`.
 * Sells on a date are applied before buys on that date, so a same-day buyback is never consumed by its own sale.
 */
export function buildLedger(txns: Txn[], securities: Security[], rules: TaxRules = FY_2026_27, answers: TermAnswer[] = []): Ledger {
  const bySec = new Map(securities.map((s) => [s.isin, s]));
  const answerFor = (t: Txn, account: string) =>
    answers.find((a) => !a.held && a.memberId === t.memberId && a.isin === t.isin && a.sellDate === t.date && normAccount(a.account) === normAccount(account) && (a.term || a.buyDate));
  const { delivery, intraday } = splitIntraday(txns);
  // Units that left the account go last on their date: the holdings file shows the end of that day. A gift leaves the
  // giver first and reaches the receiver after that day's sales, so the giver's lots are ready to hand over.
  const rank = (t: Txn) => (t.giftIn ? 2 : t.giftOut && t.left ? 0 : t.left ? 4 : t.side === 'sell' ? 1 : 3);
  const ordered = [...delivery].sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b));
  const lots = new Map<string, Lot[]>();
  const realised: Realised[] = [];
  const warnings: Ledger['warnings'] = [];
  // Lots each gift took from the giver, waiting for the receiver.
  const handed = new Map<string, Array<Pick<Lot, 'date' | 'qty' | 'cost' | 'estimated' | 'approx' | 'answered'>>>();
  const handOver = (id: string | undefined, lot: Lot, qty: Qty, cost: Paise) => {
    if (id) handed.set(id, [...(handed.get(id) ?? []), { date: lot.date, qty, cost, estimated: lot.estimated, ...(lot.approx ? { approx: true } : {}), ...(lot.answered ? { answered: true as const } : {}) }]);
  };

  // One queue per real account: labels typed differently ("Angel One", "angel one") share one label, so a guessed lot
  // ahead in one blocks the units behind it in the other (#84). The label is the first in import order, not by date:
  // older trades imported later under another spelling don't rename the queue, so move ids and picked days stay.
  // One spelling keeps its label as it was.
  // Units that left or came as a gift are worked out, not imported, so they never choose the label. Trades squared off
  // as intraday never reach the queue, so they choose it only for an account with no other trade (#233).
  const queued = new Set(delivery.map((x) => x.id));
  const labels = new Map<string, string>();
  const made = (x: Txn) => !!(x.left || x.giftIn);
  for (const t of [...txns.filter((x) => !made(x) && queued.has(x.id)), ...txns.filter((x) => !made(x) && !queued.has(x.id)), ...txns.filter(made)]) {
    const k = `${t.memberId}|${normAccount(t.account)}`;
    if (!labels.has(k)) labels.set(k, t.account ?? '');
  }
  const labelOf = (t: Txn) => labels.get(`${t.memberId}|${normAccount(t.account)}`)!;

  for (const t of ordered) {
    const account = labelOf(t);
    const key = lotKey(t.memberId, t.isin, account);
    const queue = lots.get(key) ?? [];
    lots.set(key, queue);

    if (t.giftIn) {
      if (t.giftIn.unsureCost != null) {
        queue.unshift({ memberId: t.memberId, isin: t.isin, account, date: t.date, qty: t.qty, cost: t.giftIn.unsureCost, source: t.source, estimated: true, gift: t.giftIn });
        continue;
      }
      // The giver's lots, with their dates and cost. Units the giver's history doesn't hold come in guessed.
      const slices = handed.get(t.giftIn.id) ?? [];
      const missing = t.qty - slices.reduce((a, l) => a + l.qty, 0);
      const base = { memberId: t.memberId, isin: t.isin, account, source: t.source, gift: t.giftIn };
      queue.push(...slices.map((l) => ({ ...base, ...l })));
      if (missing > 0) queue.push({ ...base, date: t.date, qty: missing, cost: prorate(t.amount, missing, t.qty), estimated: true });
      continue;
    }

    if (t.side === 'buy') {
      queue.push({ memberId: t.memberId, isin: t.isin, account, date: t.date, qty: t.qty, cost: t.amount, source: t.source, estimated: t.estimated, ...(t.approx ? { approx: true } : {}), ...(t.answered ? { answered: true as const } : {}) });
      continue;
    }

    if (t.left) {
      // Not a sale: the oldest units stop being held, and nothing is booked.
      let remaining = t.qty;
      while (remaining > 0 && queue.length > 0) {
        const lot = queue[0]!;
        const take = Math.min(lot.qty, remaining);
        const cost = take === lot.qty ? lot.cost : prorate(lot.cost, take, lot.qty);
        handOver(t.giftOut, lot, take, cost);
        lot.cost -= cost;
        lot.qty -= take;
        remaining -= take;
        if (lot.qty === 0) queue.shift();
      }
      continue;
    }

    let remaining = t.qty;
    let proceedsLeft = t.amount;
    while (remaining > 0 && queue.length > 0) {
      const lot = queue[0]!;
      const take = Math.min(lot.qty, remaining);
      const actualCost = take === lot.qty ? lot.cost : prorate(lot.cost, take, lot.qty);
      const proceeds = take === remaining ? proceedsLeft : prorate(t.amount, take, t.qty);
      const sec = bySec.get(t.isin);
      const cost = effectiveCost(lot, actualCost, take, proceeds, sec, rules);
      realised.push({
        memberId: t.memberId,
        isin: t.isin,
        account,
        buyDate: lot.date,
        sellDate: t.date,
        qty: take,
        proceeds,
        cost,
        gain: proceeds - cost,
        ...saleTerms(sec, lot, t.date, proceeds - cost, rules, lot.estimated || lot.answered ? answerFor(t, account) : undefined),
        ...(lot.gift ? { gift: lot.gift } : {}),
      });
      handOver(t.giftOut, lot, take, actualCost);
      lot.qty -= take;
      lot.cost -= actualCost;
      remaining -= take;
      proceedsLeft -= proceeds;
      if (lot.qty === 0) queue.shift();
    }
    if (remaining > 0) {
      warnings.push({
        memberId: t.memberId,
        isin: t.isin,
        date: t.date,
        account,
        qty: remaining,
        message: `Sold ${(remaining / QTY_SCALE).toLocaleString('en-IN')} more units than the history shows were bought${account ? ` in ${account}` : ''}. Import older statements for exact gains.`,
      });
    }
  }
  // Once a sale has taken units of a gift with no sure place in the queue, which units are left can't be told either: those
  // held by the last day it can have been made are guessed.
  for (const r of realised) {
    if (r.gift?.unsureCost == null) continue;
    for (const l of lots.get(lotKey(r.memberId, r.isin, r.account)) ?? []) if (l.date <= r.gift.on) l.estimated = true;
  }
  // An intraday row carries its account's queue label, like the lots and sales (#224).
  return { lots, realised, intraday: intraday.map((x) => ({ ...x, account: labels.get(`${x.memberId}|${normAccount(x.account)}`) ?? x.account })), warnings };
}

/**
 * Buys and sells of the same security on the same day in the same account square off: that matched quantity is
 * intraday (speculative business income at slab rates), not a capital gain. Only the unmatched rest goes to lots.
 * This also catches a same-day sell-and-buy-back, which is why harvest moves say to buy back the next trading day.
 * Units that left the account, or came as a gift, are not trades and go straight to delivery.
 */
export function splitIntraday(txns: Txn[]): { delivery: Txn[]; intraday: IntradayTrade[] } {
  const groups = new Map<string, Txn[]>();
  const delivery: Txn[] = [];
  const intraday: IntradayTrade[] = [];
  for (const t of txns) {
    if (t.left || t.giftIn) { delivery.push(t); continue; }
    // One real account whatever the label's case or spaces, as the ledger's queues (#224).
    const k = `${t.memberId}|${normAccount(t.account)}|${t.isin}|${t.date}`;
    const g = groups.get(k) ?? [];
    g.push(t);
    groups.set(k, g);
  }
  for (const g of groups.values()) {
    const buys = g.filter((t) => t.side === 'buy'), sells = g.filter((t) => t.side === 'sell');
    const bq = buys.reduce((a, t) => a + t.qty, 0), sq = sells.reduce((a, t) => a + t.qty, 0);
    const matched = Math.min(bq, sq);
    if (matched === 0 || buys.some((t) => t.estimated)) { delivery.push(...g); continue; }
    const ba = buys.reduce((a, t) => a + t.amount, 0), sa = sells.reduce((a, t) => a + t.amount, 0);
    const first = g[0]!;
    intraday.push({
      memberId: first.memberId, isin: first.isin, account: first.account ?? '', date: first.date, qty: matched,
      pnl: prorate(sa, matched, sq) - prorate(ba, matched, bq),
    });
    const shrink = (side: Txn[], total: Qty) => {
      const keep = total - matched;
      if (keep === 0) return;
      for (const t of side) {
        const q = Math.round((t.qty * keep) / total);
        if (q > 0) delivery.push({ ...t, qty: q, amount: prorate(t.amount, q, t.qty) });
      }
    };
    shrink(buys, bq);
    shrink(sells, sq);
  }
  return { delivery, intraday };
}
