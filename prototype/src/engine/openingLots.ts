import { addDays, addMonths, isLongTerm } from './dates';
import { giftsUndone, matchGifts, type GiftInput, type GiftInUse, type GiftQuestion } from './gifts';
import { isShareIsin } from './isin';
import { normAccount, prorate } from './ledger';
import { rulesFor } from './rules';
import { QTY_SCALE, type GiftAnswer, type ISODate, type Paise, type Qty, type TermAnswer, type Txn } from './types';

/**
 * Units a holdings file says a member holds in one account. `ltQty` is the long-term part and `cost` the total at the
 * broker's average price; both come from a Zerodha holdings export.
 */
export interface HeldPosition {
  memberId: string; isin: string; account?: string; qty: Qty; ltQty?: Qty; cost?: Paise; asOf?: ISODate; source: string;
  /** The import it came from: ties a statement to the guessed lots it saved. */
  importId?: string;
  /** True when the file may trim lots: it had a readable date and no row was skipped or left without an ISIN. */
  canTrim?: boolean;
}

/** Holdings files that list every unit held: the engine fills in every row on each compute and may trim lots to match. */
export const TRIMMING_HOLDINGS_SOURCES = ['Zerodha holdings'];
/**
 * How the generic holdings reader's format names start (`Broker holdings · <broker>`). Its non-fund rows decide what is
 * held like Zerodha's file; its fund rows are a fund snapshot (`isFundSnapshot`). Saved families hold it: don't change it.
 */
export const HOLDINGS_FILE_PREFIX = 'Broker holdings · ';
/** A row of a holdings file that decides what is held in its account (and may fill in or trim lots there). */
export const isHoldingsFileRow = (source: string, isin: string) =>
  TRIMMING_HOLDINGS_SOURCES.includes(source) || (source.startsWith(HOLDINGS_FILE_PREFIX) && !isin.startsWith('INF'));
/** A fund row of a broker holdings file: kept per import like its share rows, but a fund snapshot (`withSnapshots`). */
export const isHoldingsFileFund = (source: string, isin: string) => source.startsWith(HOLDINGS_FILE_PREFIX) && isin.startsWith('INF');
/** Angel One's own fund statement, read before B3: the Angel One workbook's fund rows replace it (`supersededBy`). */
const ANGEL_FUND_STATEMENT = 'Angel One fund holdings';

/**
 * A broker file's fund row that a file of the same broker and account dated after it no longer lists, while that file
 * lists other funds, may trim and has the same shape (shares and funds, or funds only): the fund was sold or moved. A share export that lists an ETF says nothing about funds, nor a fund export about ETFs,
 * and a newer file with no fund rows at all could be a shares-only export, so they drop nothing.
 */
export function fundRowGone(p: HeldPosition, positions: HeldPosition[], txns: Txn[] = []): boolean {
  if (!isHoldingsFileFund(p.source, p.isin)) return false;
  const ofImport = (x: HeldPosition) => positions.filter((y) => y.memberId === x.memberId && (y.importId ?? '') === (x.importId ?? '') && y.asOf === x.asOf);
  // Exchange-traded rows mark a share file: a share, or a fund the account's own trades hold (an ETF bought there).
  const traded = (y: HeldPosition) => txns.some((t) => !t.estimated && t.memberId === y.memberId && t.isin === y.isin && normAccount(t.account) === normAccount(y.account));
  const hasShares = (x: HeldPosition) => ofImport(x).some((y) => y.source.startsWith(HOLDINGS_FILE_PREFIX) && (!y.isin.startsWith('INF') || traded(y)));
  // Strictly newer: the same file downloaded again replaces only the rows it lists (store.ts), so a fund it no longer
  // lists stays, on its guessed date.
  const newer = (x: HeldPosition) => (x.asOf ?? '') > (p.asOf ?? '');
  return positions.some((x) => x.memberId === p.memberId && x.source === p.source && normAccount(x.account) === normAccount(p.account)
    && isHoldingsFileFund(x.source, x.isin) && x.isin !== p.isin && x.canTrim === true && newer(x) && hasShares(x) === hasShares(p)
    && !ofImport(x).some((y) => y.isin === p.isin));
}

/**
 * The fund snapshot row that stands in for `p` (itself unless another row replaces it), so a fund is never counted twice
 * from two files saying the same thing: of a broker's holdings files the newest per account (on a tie the last import)
 * decides its fund rows, and the Angel One workbook's fund rows replace Angel One's older fund statement.
 */
export function supersededBy<P extends HeldPosition>(p: P, positions: P[]): P {
  const brokerFunds = (match: (x: P) => boolean) => positions
    .filter((x) => x.memberId === p.memberId && x.isin === p.isin && x.qty > 0 && isHoldingsFileFund(x.source, x.isin) && match(x))
    .reduce<P | undefined>((b, x) => (!b || (x.asOf ?? '') >= (b.asOf ?? '') ? x : b), undefined);
  if (isHoldingsFileFund(p.source, p.isin)) return brokerFunds((x) => x.source === p.source && normAccount(x.account) === normAccount(p.account)) ?? p;
  if (p.source.startsWith(ANGEL_FUND_STATEMENT)) return brokerFunds((x) => x.source === `${HOLDINGS_FILE_PREFIX}Angel One`) ?? p;
  return p;
}

/**
 * Lots built from a holdings file's average cost are sized so their gain times (1 + this) fits the room: the average
 * can differ from the first-in-first-out cost the tax uses, and the cushion keeps an error from pushing gains past it.
 */
export const APPROX_MARGIN = 0.1;

export const isTradebook = (t: Txn) => t.source.startsWith('Trade history');
/**
 * How the generic Tax P&L reader's format names start (`Tax P&L · <broker> …`). The parser builds its names from this,
 * so a reworded label can't stop exits being dropped beside a tradebook. Saved families hold it: don't change it.
 */
export const TAX_PNL_PREFIX = 'Tax P&L · ';
/** A broker Tax P&L's format name: Zerodha's own reader, or the generic one for any broker. */
export const isTaxPnlSource = (source: string) => source.startsWith('Zerodha Tax P&L') || source.startsWith(TAX_PNL_PREFIX);
/** A broker Tax P&L's sold lots. */
const isTaxPnl = (t: Txn) => isTaxPnlSource(t.source);
const key = (memberId: string, isin: string, account = '') => `${memberId}|${isin}|${account}`;

/** Account labels are free text: one account matches whatever the spaces and case (defined in ledger.ts). */
export { normAccount };

/** The holdings file that decides what a member holds in one account. */
export interface DecidingFile { importId: string; asOf: ISODate; canTrim: boolean; positions: HeldPosition[] }

/**
 * Per member and account (`member|normAccount(account)`), the holdings file that decides what is held there: the one
 * with the latest date, and on a tie the import that came last. Only that file's positions count for the account.
 * Undated files never decide. A blank account label never trims.
 */
export function decidingFiles(positions: HeldPosition[]): Map<string, DecidingFile> {
  const best = new Map<string, { importId: string; asOf: ISODate }>();
  for (const p of positions) {
    if (!isHoldingsFileRow(p.source, p.isin) || !p.asOf) continue;
    const k = `${p.memberId}|${normAccount(p.account)}`;
    const b = best.get(k);
    if (!b || p.asOf >= b.asOf) best.set(k, { importId: p.importId ?? '', asOf: p.asOf });
  }
  const out = new Map<string, DecidingFile>();
  for (const [k, b] of best) {
    const mine = positions.filter((p) => isHoldingsFileRow(p.source, p.isin) && `${p.memberId}|${normAccount(p.account)}` === k && (p.importId ?? '') === b.importId && p.asOf === b.asOf);
    out.set(k, { ...b, canTrim: !k.endsWith('|') && mine.every((p) => p.canTrim === true), positions: mine });
  }
  return out;
}

/**
 * The positions that count: every statement's rows, but of the holdings files kept per import only the deciding file's
 * for each account (`decidingFiles`). A row from another file of that account counts only when it is that share's
 * newest row and the deciding file neither may trim nor lists the share (a file drops units only when it may trim).
 * Every consumer of saved positions (fill-in, unit checks, Plan gaps) uses these, never every stored import's rows.
 */
export function countingPositions<P extends HeldPosition>(positions: P[], files: Map<string, DecidingFile> = decidingFiles(positions), txns: Txn[] = []): P[] {
  const acctKey = (p: HeldPosition) => `${p.memberId}|${normAccount(p.account)}`;
  const isHoldingsFile = (p: HeldPosition) => isHoldingsFileRow(p.source, p.isin);
  // Per share and account, one holdings-file position at most: the newest (latest date, undated oldest; on a tie the
  // last import), so several files listing the same share never fill it in twice.
  const newest = new Map<string, HeldPosition>();
  for (const p of positions) {
    if (!isHoldingsFile(p)) continue;
    const k = `${acctKey(p)}|${p.isin}`;
    const b = newest.get(k);
    if (!b || (p.asOf ?? '') >= (b.asOf ?? '')) newest.set(k, p);
  }
  return positions.filter((p) => {
    if (!isHoldingsFile(p)) return supersededBy(p, positions) === p && !fundRowGone(p, positions, txns);
    const f = files.get(acctKey(p));
    if (f?.positions.includes(p)) return true;
    const onlyOne = newest.get(`${acctKey(p)}|${p.isin}`) === p;
    return onlyOne && (!f || (!f.canTrim && !f.positions.some((x) => x.isin === p.isin)));
  });
}

/** Shares in an account's history that its newest holdings file doesn't list (or lists fewer of): they left the account. */
export interface TrimNote { memberId: string; account: string; asOf: ISODate; isins: string[] }

/**
 * A share the history and its holdings file disagree on without a trade: `units` when the fill-in added or rescaled
 * units (a bonus, split or demerger credit), `cost` when only the history's cost was lowered to the file's.
 */
export interface CorporateActionNote { memberId: string; isin: string; account: string; kind: 'units' | 'cost' }

/**
 * Shares a holdings file shows that were bought before the tradebook, still held, with no date the app can use (#180):
 * the units `fillIn` would guess. `ref` is the file's date, `before` the day before the account's history, and
 * `fileSaysShort` is set when the file's long-term count says they were short-term on `ref`. `answered` is the date
 * of the family's answer in use, if any.
 */
export interface UndatedShare { memberId: string; isin: string; account: string; qty: Qty; ref: ISODate; before: ISODate; fileSaysShort: boolean; answered?: ISODate }

/** The date an answered lot takes: the day before the asked date, or the day before the history if that is earlier. */
export const answeredDate = (u: Pick<UndatedShare, 'before'>, buyDate: ISODate): ISODate => [addDays(buyDate, -1), u.before].sort()[0]!;

/**
 * Whether "bought all of these before `buyDate`" can count: not when the file's long-term count says the units were
 * still short-term on its date while the answer would make them long-term then. The broker's file wins.
 */
export const heldAnswerFits = (u: Pick<UndatedShare, 'before' | 'ref' | 'fileSaysShort'>, buyDate: ISODate): boolean =>
  !(u.fileSaysShort && isLongTerm(answeredDate(u, buyDate), u.ref, rulesFor(u.ref).longTermMonths));

/** The transactions the ledger should replay. See `effectiveTxnsWithNotes`. */
export function effectiveTxns(txns: Txn[], positions: HeldPosition[], asOf: ISODate, securities: PricedSecurity[] = [], answers: TermAnswer[] = [], gifts?: GiftInput): Txn[] {
  return effectiveTxnsWithNotes(txns, positions, asOf, securities, answers, gifts).txns;
}

/** The latest price of a security, for guessed lots from a holdings row with no cost. */
export type PricedSecurity = { isin: string; price?: Paise };

/**
 * Accounts holding a Tax P&L sale inside their tradebook's dates with no tradebook sale of that holding that day (#62
 * part 1). A family saved before the two files' rows got separate ids, which imported the P&L first, has that
 * tradebook sale merged into the P&L row, which is dropped beside the tradebook: the sale is in no row the engine
 * uses. The tradebook row was never stored, so only importing the trade history again brings it back. Only holdings
 * the tradebook trades count (its buy stayed): a fund sale in a mixed P&L beside a share tradebook is not one of these.
 * Buyback tenders are left out: they are never in a tradebook.
 */
export function tradebookSalesMissing(txns: Txn[]): Array<{ memberId: string; account: string }> {
  const span = new Map<string, { from: ISODate; to: ISODate }>();
  const sold = new Set<string>(), traded = new Set<string>();
  for (const t of txns) {
    if (!isTradebook(t)) continue;
    const k = `${t.memberId}|${normAccount(t.account)}`, sp = span.get(k);
    span.set(k, { from: !sp || t.date < sp.from ? t.date : sp.from, to: !sp || t.date > sp.to ? t.date : sp.to });
    traded.add(`${k}|${t.isin}`);
    if (t.side === 'sell') sold.add(`${k}|${t.isin}|${t.date}`);
  }
  const out = new Map<string, { memberId: string; account: string }>();
  for (const t of txns) {
    if (!isTaxPnl(t) || t.side !== 'sell' || t.buyback) continue;
    const k = `${t.memberId}|${normAccount(t.account)}`, sp = span.get(k);
    if (sp && t.date >= sp.from && t.date <= sp.to && traded.has(`${k}|${t.isin}`) && !sold.has(`${k}|${t.isin}|${t.date}`) && !out.has(k)) out.set(k, { memberId: t.memberId, account: t.account ?? '' });
  }
  return [...out.values()];
}

/**
 * The transactions the ledger should replay, worked out fresh on every compute so import order never matters:
 *
 * 1. Tax P&L exits are dropped for an account that also has tradebooks (they would count each sale twice), except the
 *    sale of a buyback exit: a tender never shows in a tradebook.
 * 2. Units a holdings file lists that the history cannot explain on the file's date are filled in (`fillIn`). Where
 *    an account has a deciding holdings file, only its positions fill in; a holdings file with no date fills in as of
 *    today and never trims. Guessed lots saved at import for a holdings file, or for a holding filled in here, are
 *    dropped: the fill-in replaces them.
 * 3. Units the history holds on the deciding file's date beyond what the file lists left the account: a `left` sell
 *    removes them, oldest first, with no gain. Only when the file may trim and is not older than the account's last
 *    trade (Tax P&L exits aside); a file older than that is returned in `staleFiles` instead.
 * 4. With `gifts`, units that left one member and appeared with another are matched (gifts.ts). A yes the files prove
 *    adds the gift to the history and 1–3 run again, so the receiver's fill-in shrinks by the gifted units. A yes they
 *    don't prove changes nothing here: it is `used` with `unproven`, and the family view makes no move on those units.
 *    `turnedDown` are yes answers already found not to hold: they count as unproven.
 */
export function effectiveTxnsWithNotes(
  txns: Txn[], positions: HeldPosition[], asOf: ISODate, securities: PricedSecurity[] = [], answers: TermAnswer[] = [], gifts?: GiftInput, turnedDown: GiftAnswer[] = [],
): Replay & { gifts: { open: GiftQuestion[]; used: GiftInUse[] } } {
  const plain = replay(txns, positions, asOf, securities, answers);
  if (!gifts) return { ...plain, gifts: { open: [], used: [] } };
  // Matched without the "bought all of these before" answers: they would claim the gifted units too.
  const undated = answers.some((a) => a.held) ? replay(txns, positions, asOf, securities, answers.filter((a) => !a.held)) : plain;
  const undone = new Set(turnedDown);
  const apply = () => {
    const m = matchGifts(txns, undated.txns, positions, asOf, gifts, undone);
    return { ...m, out: m.rows.length ? replay(txns.map((t) => (m.tagged.has(t.id) ? { ...t, giftOut: m.tagged.get(t.id)! } : t)), positions, asOf, securities, answers, m.rows) : plain };
  };
  let { open, used, out } = apply();
  // A gift that changes what the files explain isn't proven after all. Each pass turns down at least one yes, so it ends.
  for (let bad = giftsUndone(used, undated.txns, out.txns, positions); bad.length; bad = giftsUndone(used, undated.txns, out.txns, positions)) {
    for (const a of bad) undone.add(a);
    ({ open, used, out } = apply());
  }
  // The gift question, or a yes the files can't prove, stands in for "bought all of these before …?" about the same units.
  const asked = (u: UndatedShare) => [...open, ...used.filter((g) => g.unproven)].some((g) => g.toId === u.memberId && g.isin === u.isin && (('unproven' in g && g.unproven) || normAccount(g.toAccount) === normAccount(u.account)));
  return { ...out, undatedShares: out.undatedShares.filter((u) => u.answered || !asked(u)), gifts: { open, used } };
}

interface Replay {
  txns: Txn[]; trimmed: TrimNote[]; staleFiles: Array<{ memberId: string; account: string; asOf: ISODate }>; corporateActions: CorporateActionNote[];
  undatedShares: UndatedShare[];
}

/** Steps 1–3 of `effectiveTxnsWithNotes`, with the gift rows in the history. */
function replay(txns: Txn[], positions: HeldPosition[], asOf: ISODate, securities: PricedSecurity[], answers: TermAnswer[], giftRows: Txn[] = []): Replay {
  const tradebookAccounts = new Set(txns.filter(isTradebook).map((t) => `${t.memberId}|${normAccount(t.account)}`));
  // A buyback tender never shows in a tradebook: its sale stays and takes the tradebook's lots first in first out
  // (its buy leg would count the units twice).
  let out = txns.filter((t) => !(isTaxPnl(t) && tradebookAccounts.has(`${t.memberId}|${normAccount(t.account)}`) && !(t.buyback && t.side === 'sell')));
  if (giftRows.length) out = [...out, ...giftRows];

  const files = decidingFiles(positions);
  const isHoldingsFile = (p: HeldPosition) => isHoldingsFileRow(p.source, p.isin);
  const counting = countingPositions(positions, files, txns);
  // Holdings files fill in every row; other statements only rows with cost and long-term units.
  const fills = counting.filter((p) => p.qty > 0 && (isHoldingsFile(p) || (p.cost != null && p.ltQty != null)));
  const holdingKey = (memberId: string, isin: string, account?: string) => `${memberId}|${isin}|${normAccount(account)}`;
  const replaced = new Set(fills.map((p) => holdingKey(p.memberId, p.isin, p.account)));
  // A guessed lot a holdings file's own share row saved goes: that row fills itself in. Its fund rows are a fund
  // snapshot (`withSnapshots`), which keeps their saved lot, so a guessed lot saved for a fund row stays.
  const savedByHoldingsRow = new Set(positions.filter((p) => isHoldingsFile(p) && p.importId).map((p) => `${p.memberId}|${p.isin}|opening|${p.importId}`));
  out = out.filter((t) => !(t.estimated && (replaced.has(holdingKey(t.memberId, t.isin, t.account)) || savedByHoldingsRow.has(t.id))));

  const prices = new Map(securities.map((x) => [x.isin, x.price]));
  const added: Txn[] = [];
  const corporateActions: CorporateActionNote[] = [];
  const undatedShares: UndatedShare[] = [];
  for (const p of fills) {
    const r = fillIn(out, p, p.asOf ?? asOf, prices.get(p.isin), answers);
    if (r.undated) undatedShares.push(r.undated);
    if (r.scaled) out = out.map((t) => r.scaled!.get(t) ?? t);
    added.push(...r.lots);
    if (r.corporateAction) corporateActions.push({ memberId: p.memberId, isin: p.isin, account: p.account ?? '', kind: r.corporateAction });
  }
  const filled = added.length ? [...out, ...added] : out;
  const { left, trimmed, staleFiles } = unitsThatLeft(out, filled.filter((t) => !isFundSnapshotGuess(t, positions)), files, positions);
  return { txns: withSnapshots(left.length ? [...filled, ...left] : filled, positions, asOf, prices), trimmed, staleFiles, corporateActions, undatedShares };
}

/** A split or consolidation: the file's units are a whole multiple (or fraction) of the history's, at its cost within this. */
const SPLIT_COST_TOLERANCE = 0.01;

/**
 * One holding's trades with same-day buys and sells squared off, as the ledger does (`splitIntraday`): the matched
 * quantity is intraday and never takes or leaves a lot, so a same-day sell-and-buy-back keeps the older lots held, as
 * the broker's holdings file counts them. A shrunk buy keeps its original trade in `txn`, so a cost cap can change it.
 */
function deliveryParts(history: Txn[]): Array<{ side: Txn['side']; qty: Qty; amount: Paise; date: ISODate; txn: Txn }> {
  const byDate = new Map<ISODate, Txn[]>();
  for (const t of history) byDate.set(t.date, [...(byDate.get(t.date) ?? []), t]);
  const out: Array<{ side: Txn['side']; qty: Qty; amount: Paise; date: ISODate; txn: Txn }> = [];
  for (const day of byDate.values()) {
    const trades = day.filter((t) => !t.left && !t.giftIn);
    const buys = trades.filter((t) => t.side === 'buy'), sells = trades.filter((t) => t.side === 'sell');
    const bq = buys.reduce((a, t) => a + t.qty, 0), sq = sells.reduce((a, t) => a + t.qty, 0);
    const matched = buys.some((t) => t.estimated) ? 0 : Math.min(bq, sq);
    for (const t of day) {
      if (t.left || t.giftIn || matched === 0) { out.push({ side: t.side, qty: t.qty, amount: t.amount, date: t.date, txn: t }); continue; }
      const total = t.side === 'buy' ? bq : sq;
      const qty = Math.round((t.qty * (total - matched)) / total);
      if (qty > 0) out.push({ side: t.side, qty, amount: prorate(t.amount, qty, t.qty), date: t.date, txn: t });
    }
  }
  return out;
}

/**
 * What the history still holds on the file's date, first in first out, after `older` units bought before it took the
 * first sales. Same-day buys and sells square off first (`deliveryParts`). `unmatched` counts units sold that nothing held.
 */
function replayHeld(history: Txn[], older: Qty, ref: ISODate): { qty: Qty; cost: Paise; ltQty: Qty; unmatched: Qty; lots: HeldPart[] } {
  const queue: Array<HeldPart & { older?: true }> = older > 0 ? [{ qty: older, cost: 0, date: '', older: true }] : [];
  let unmatched = 0;
  const ordered = deliveryParts(history).sort((a, b) => a.date.localeCompare(b.date) || (a.side === 'sell' ? 0 : 1) - (b.side === 'sell' ? 0 : 1));
  for (const t of ordered) {
    if (t.side === 'buy') { queue.push({ qty: t.qty, cost: t.amount, date: t.date, txn: t.txn }); continue; }
    let remaining = t.qty;
    while (remaining > 0 && queue.length) {
      const lot = queue[0]!;
      const take = Math.min(lot.qty, remaining);
      lot.cost -= take === lot.qty ? lot.cost : prorate(lot.cost, take, lot.qty);
      lot.qty -= take;
      remaining -= take;
      if (lot.qty === 0) queue.shift();
    }
    unmatched += remaining;
  }
  const mine = queue.filter((l) => !l.older);
  // Long-term as a holdings file counts it: listed shares held past the equity holding period.
  const months = rulesFor(ref).longTermMonths;
  const ltQty = mine.filter((l) => isLongTerm(l.date, ref, months)).reduce((a, l) => a + l.qty, 0);
  return { qty: mine.reduce((a, l) => a + l.qty, 0), cost: mine.reduce((a, l) => a + l.cost, 0), ltQty, unmatched, lots: mine };
}

/** What is left of one history buy on the file's date. */
type HeldPart = { qty: Qty; cost: Paise; date: ISODate; txn?: Txn };

/**
 * Lowers the cost of the history's held buys so the newest `keep` units (what stays after the trim, which removes the
 * oldest first) cost no more than `fileCost`. Dates stay. Returns the buys to replace, or nothing when no cap is needed.
 * A buy partly sold earlier is lowered whole, so that sale's gain reads higher: the safe direction.
 */
function capHeldCost(lots: HeldPart[], keep: Qty, fileCost: Paise): Map<Txn, Paise> | undefined {
  const kept: HeldPart[] = [];
  let need = keep, cost = 0;
  for (const l of [...lots].reverse()) {
    if (need <= 0) break;
    const take = Math.min(need, l.qty);
    cost += take === l.qty ? l.cost : prorate(l.cost, take, l.qty);
    need -= take;
    kept.push(l);
  }
  if (cost <= fileCost) return undefined;
  return new Map(kept.map((l) => [l.txn!, Math.floor((l.txn!.amount * fileCost) / cost)]));
}

/**
 * Lots for the units one holdings row lists that the history can't explain on the file's date `ref`. The held lots
 * never cost more than the file's total cost (cost never stacks):
 *
 * - **Split or consolidation:** the file's units are a whole multiple or fraction of the history's held units and its
 *   cost matches theirs within 1%: when the held units all come from buys on one date, the history's units are
 *   rescaled (`scaled`), dates and costs kept, nothing filled in. From several dates (a later buy may postdate the
 *   split), nothing is rescaled: the held buys and the fill-in are guessed, so the share gets no moves.
 * - **No cost in the file:** one guessed lot at the latest price (0 without one).
 * - **No cost left** after the history's held lots (a bonus, a demerger credit): the held units come in at cost 0,
 *   guessed (`opening-ca`), and the share gets a corporate-action note. Units sold before the history then take the
 *   file's average (`perUnit`), an estimate of their real cost.
 * - **Otherwise** the cost left over, `file cost − history's held cost`, goes to the units held. With a long-term count:
 *   long-term units at that cost, marked `approx`, and any short-term rest guessed (`opening-lt` / `opening-st`).
 *   Without one (funds): one guessed lot (`opening-est`). Units sold from before the history take the lower of the
 *   file's average and that cost, an estimate (their real cost may differ either way); with a long-term count they get their own guessed lot (`opening-sold`), whose
 *   sales are term unknown (`buildLedger`).
 *
 * Fill-in lots take the account label of the history's trades in that account, so one account is one ledger queue.
 */
function fillIn(
  out: Txn[], p: HeldPosition, ref: ISODate, price: Paise | undefined, answers: TermAnswer[] = [],
): { lots: Txn[]; scaled?: Map<Txn, Txn>; corporateAction?: CorporateActionNote['kind']; undated?: UndatedShare } {
  const sameHolding = (t: Txn) => t.memberId === p.memberId && t.isin === p.isin && normAccount(t.account) === normAccount(p.account);
  const all = out.filter(sameHolding);
  const history = all.filter((t) => t.date <= ref);
  // Same-day buys and sells square off first (#176), as `replayHeld` and the ledger do: the matched part is intraday,
  // so a same-day sell-and-buy-back never counts as units sold from before the history.
  const parts = deliveryParts(history);
  const bought = parts.filter((t) => t.side === 'buy').reduce((a, t) => a + t.qty, 0);
  const sold = parts.filter((t) => t.side === 'sell').reduce((a, t) => a + t.qty, 0);

  let scaled: Map<Txn, Txn> | undefined;
  let guessAll = false;
  let corporateAction: CorporateActionNote['kind'] | undefined;
  let hist = history;
  if (p.cost != null) {
    const h = replayHeld(history, 0, ref);
    const whole = (a: Qty, b: Qty) => a % b === 0;
    const rescale = (qty: Qty) => Math.round((qty * p.qty) / h.qty);
    // A 1:1 bonus looks like a 1:2 split, but its new units are short-term for a year. More units count as a split
    // only when the long-term count tells the two apart: the history has long-term units and the file's count matches
    // them rescaled. Otherwise the extra units go to the corporate-action path.
    const up = p.qty > h.qty;
    if (h.unmatched === 0 && h.qty > 0 && p.qty !== h.qty && (whole(p.qty, h.qty) || whole(h.qty, p.qty))
      && Math.abs(p.cost - h.cost) <= h.cost * SPLIT_COST_TOLERANCE
      && (up ? p.ltQty != null && h.ltQty > 0 && rescale(h.ltQty) === p.ltQty : p.ltQty == null || rescale(h.ltQty) === p.ltQty)) {
      if (new Set(h.lots.map((l) => l.date)).size === 1) {
        scaled = new Map(history.map((t) => [t, { ...t, qty: rescale(t.qty) }]));
        hist = history.map((t) => scaled!.get(t)!);
      } else {
        // Held units from buys on several dates: a buy after the real split would be rescaled too, at the wrong cost.
        // Nothing is rescaled; the held buys and the fill-in are guessed, so the share gets no moves.
        guessAll = true;
        const held = new Set(h.lots.map((l) => l.txn!));
        scaled = new Map(history.filter((t) => held.has(t)).map((t) => [t, { ...t, estimated: true }]));
        hist = history.map((t) => scaled!.get(t) ?? t);
      }
      corporateAction = 'units';
    }
  }

  const opening = scaled && !guessAll ? 0 : p.qty - bought + sold;
  if (p.cost != null) {
    // Cost never stacks: the history units still held after the trim cost no more than the file says.
    const h = replayHeld(hist, Math.max(0, opening), ref);
    const cap = capHeldCost(h.lots, Math.min(h.qty, p.qty), p.cost);
    if (cap) {
      const orig = new Map(hist.map((t, i) => [t, history[i]!]));
      scaled ??= new Map();
      for (const [t, amount] of cap) scaled.set(orig.get(t)!, { ...t, amount });
      hist = hist.map((t) => (cap.has(t) ? { ...t, amount: cap.get(t)! } : t));
      corporateAction ??= 'cost';
    }
  }
  if (opening <= 0) return { lots: [], scaled, corporateAction };
  // First in, first out: this year's sales took the opening units first.
  const soldFromOpening = Math.min(sold, opening);
  const heldOpening = opening - soldFromOpening;
  const first = history.reduce<ISODate | null>((a, t) => (a == null || t.date < a ? t.date : a), null);
  const before = first ? addDays(first, -1) : addDays(ref, -1);
  const account = all.length ? [...all].sort((a, b) => a.date.localeCompare(b.date))[0]!.account ?? '' : p.account ?? '';
  const id = (kind: string) => `${p.memberId}|${p.isin}|${account}|${kind}`;
  const base = { memberId: p.memberId, isin: p.isin, side: 'buy' as const, account, source: 'Holdings file (bought before your trade history)' };
  const guessed = (kind: string, qty: Qty, amount: Paise): Txn => ({ ...base, id: id(kind), date: before, qty, amount, estimated: true });
  // Held units of a share the file can't date: the family's "bought all before <date>" answer can make them long-term
  // (#180), as an approx lot. Not after a split no single rescale explains: every lot there stays guessed.
  let undated: UndatedShare | undefined;
  const answerFor = (qty: Qty) => {
    if (guessAll || qty <= 0 || !isShareIsin(p.isin)) return undefined;
    undated = { memberId: p.memberId, isin: p.isin, account, qty, ref, before, fileSaysShort: p.ltQty != null };
    const a = answers.find((x) => x.held && x.buyDate && x.memberId === p.memberId && x.isin === p.isin && normAccount(x.account) === normAccount(account));
    if (!a || !heldAnswerFits(undated, a.buyDate!)) return undefined;
    undated.answered = a.buyDate!;
    return answeredDate(undated, a.buyDate!);
  };
  const answered = (kind: string, date: ISODate, qty: Qty, amount: Paise): Txn => ({ ...base, id: id(kind), date, qty, amount, approx: true, answered: true });

  if (p.cost == null) return { lots: [guessed('opening-est', opening, price != null ? Math.round((price * opening) / QTY_SCALE) : 0)] };

  const perUnit = p.cost / p.qty;
  const leftover = p.cost - replayHeld(hist, opening, ref).cost;
  const lots: Txn[] = [];
  // Units held: the cost the file has left after the history's held lots, so the held cost is never overstated.
  // Units sold before the file: the lower of that and the file's average. That is an estimate: the file only knows
  // what is held now, so a past sale's real cost can be higher or lower than this (a Tax P&L covering it wins).
  let held = heldOpening;
  let sale = soldFromOpening;
  let unit = heldOpening > 0 ? Math.min(perUnit, Math.max(0, leftover) / heldOpening) : perUnit;
  let total = soldFromOpening > 0 ? Math.floor(unit * opening) : Math.max(0, leftover);
  if (heldOpening > 0 && leftover <= 0) {
    // Nothing explains these units' cost: a bonus or demerger credit. Cost 0, term unknown.
    lots.push(guessed('opening-ca', heldOpening, 0));
    corporateAction = 'units';
    held = 0;
    unit = perUnit;
    total = Math.floor(unit * sale);
  }
  const units = sale + held;
  if (units > 0) {
    const date = answerFor(p.ltQty == null ? held : held - Math.min(held, p.ltQty));
    if (p.ltQty == null) {
      if (!date) lots.unshift(guessed('opening-est', units, total));
      else {
        // Sold units stay guessed and come first (same date, so the history's sales take them).
        const heldAmount = prorate(total, held, units);
        lots.unshift(answered('opening-answered', date, held, heldAmount));
        if (sale > 0) lots.unshift({ ...guessed('opening-est', sale, total - heldAmount), date });
      }
    } else {
      const ltHeld = Math.min(held, p.ltQty);
      const ltQty = sale + ltHeld;
      const stQty = held - ltHeld;
      const ltDate = [addMonths(ref, -13), before].sort()[0]!;
      const ltAmount = prorate(total, ltQty, units);
      const soldAmount = prorate(total, sale, units);
      if (ltHeld > 0) lots.unshift({ ...base, id: id('opening-lt'), date: ltDate, qty: ltHeld, amount: ltAmount - soldAmount, approx: true });
      // Units sold before the file: it proves what is long-term now, not at that sale, so their term is unknown
      // (`estimated`). First in the queue, so the sales take them and never the held long-term units: dated with the
      // long-term part (the day before the history, or earlier when that is under 13 months before the file).
      if (sale > 0) lots.unshift({ ...guessed('opening-sold', sale, soldAmount), date: ltDate, approx: true });
      // The long-term part is dated earlier (13+ months before the file), so it stays first in the queue.
      if (stQty > 0) lots.push(date ? answered('opening-st', date, stQty, total - ltAmount) : guessed('opening-st', stQty, total - ltAmount));
    }
  }
  // A share whose units changed in a way no single split explains: every fill-in lot is guessed too (no moves).
  return { lots: guessAll ? lots.map(({ approx: _a, ...l }) => ({ ...l, estimated: true })) : lots, scaled, corporateAction, undated };
}

/** A trade the family made: not a saved guess, not a Tax P&L exit, not a gift. These date the account's last trade. */
const isRealTrade = (t: Txn) => !isTaxPnl(t) && !t.id.includes('|opening') && !t.left && !t.giftIn;

/** Units from buys dated this many calendar days before a holdings file's date, or later up to it, are never trimmed (T+1). */
export const UNSETTLED_DAYS = 3;

/**
 * The `left` sells that bring each account down to its deciding file, except units from buys that may not have
 * settled into it (`UNSETTLED_DAYS`). `trades` are the imported transactions (to
 * find the account's last trade), `held` the same plus the units filled in from holdings files.
 */
function unitsThatLeft(trades: Txn[], held: Txn[], files: Map<string, DecidingFile>, positions: HeldPosition[]) {
  const left: Txn[] = [];
  const trimmed: TrimNote[] = [];
  const staleFiles: Array<{ memberId: string; account: string; asOf: ISODate }> = [];
  for (const [k, f] of files) {
    if (!f.canTrim) continue;
    const memberId = f.positions[0]!.memberId;
    const account = f.positions[0]!.account ?? '';
    const inAccount = (t: Txn) => `${t.memberId}|${normAccount(t.account)}` === k;
    const last = trades.filter((t) => inAccount(t) && isRealTrade(t)).reduce<ISODate>((a, t) => (t.date > a ? t.date : a), '');
    if (last > f.asOf) { staleFiles.push({ memberId, account, asOf: f.asOf }); continue; }
    // Units held on the file's date, per security. Every trade here is in this one account (`inAccount`), so labels
    // that differ only in spaces or case net in one count, as the ledger keeps one queue per account (#84). The units
    // that left take the first label seen. No per-label split: it only ever held one entry (#232).
    const units = new Map<string, { qty: Qty; label: string }>();
    for (const t of held) {
      if (!inAccount(t) || t.date > f.asOf) continue;
      const u = units.get(t.isin) ?? { qty: 0, label: t.account ?? '' };
      u.qty += t.side === 'buy' ? t.qty : -t.qty;
      units.set(t.isin, u);
    }
    // Buys in the last days up to the file's date may not have settled into it (T+1): they are never the units
    // trimmed. The count stays the full extra; it comes from older units only, oldest first, as far as they reach.
    const settledBy = addDays(f.asOf, -UNSETTLED_DAYS);
    const recent = new Map<string, Qty>();
    for (const t of trades) {
      if (!inAccount(t) || t.side !== 'buy' || !isRealTrade(t) || t.date < settledBy || t.date > f.asOf) continue;
      recent.set(t.isin, (recent.get(t.isin) ?? 0) + t.qty);
    }
    const isins: string[] = [];
    // The file's fund rows list units too (an ETF bought on the exchange is one): units beyond them left the account.
    const fileFunds = positions.filter((p) => isHoldingsFileFund(p.source, p.isin) && `${p.memberId}|${normAccount(p.account)}` === k && (p.importId ?? '') === f.importId);
    for (const [isin, u] of units) {
      const listed = [...f.positions, ...fileFunds].filter((p) => p.isin === isin).reduce((a, p) => a + p.qty, 0);
      // A net sold position holds nothing to net off.
      const extra = Math.max(0, u.qty) - listed;
      if (extra <= 0) continue;
      // First in, first out takes the oldest units, so leaving the recent buys' units untouched caps what can leave.
      const qty = Math.min(extra, u.qty - Math.min(u.qty, recent.get(isin) ?? 0));
      if (qty <= 0) continue;
      left.push({ id: `${memberId}|${isin}|${u.label}|left|${f.asOf}`, memberId, isin, account: u.label, side: 'sell', left: true, qty, amount: 0, date: f.asOf, source: 'Left the account' });
      isins.push(isin);
    }
    if (isins.length) trimmed.push({ memberId, account, asOf: f.asOf, isins });
  }
  return { left, trimmed, staleFiles };
}

/** A demat CAS (NSDL / CDSL) lists every demat holding of the PAN, across brokers: a snapshot, not one more account. */
// Shares (INE…) saved from a combined CAS before its demat rows were marked are demat rows too: a fund folio holds no shares.
const isDematSnapshot = (p: HeldPosition) => p.source.startsWith('Demat CAS') || (p.source.startsWith('Combined CAS') && p.isin.startsWith('INE'));
/** A platform's fund statement (Angel One) lists units held in folios; the fund CAS's folio purchases explain them. */
// A broker holdings file's fund rows (`Broker holdings · …`) are such a snapshot too: never the broker account's units.
const isFundSnapshot = (p: HeldPosition) =>
  p.source.startsWith('Angel One fund holdings') || (p.source.startsWith(HOLDINGS_FILE_PREFIX) && p.isin.startsWith('INF'));
const isSnapshot = (p: HeldPosition) => isDematSnapshot(p) || isFundSnapshot(p);
const SNAPSHOT_ACCOUNT = 'Demat (CAS)';
/** Units in a fund folio (from a fund CAS): a demat CAS never lists them, so they explain none of its units. */
const isFolio = (t: Txn) => t.source.startsWith('Mutual fund CAS') || t.source.startsWith('Combined CAS');
/** A broker holdings file's fund row also lists the units its own account's trades hold (an ETF, a fund bought there). */
const inFileAccount = (p: HeldPosition, t: Txn) => isHoldingsFileFund(p.source, p.isin) && !t.estimated && normAccount(t.account) === normAccount(p.account);
/** A guessed lot saved for a fund snapshot row: `withSnapshots` sizes it, so the account trim never counts it. */
const isFundSnapshotGuess = (t: Txn, positions: HeldPosition[]) => !!t.estimated && t.id.includes('|opening|')
  && positions.some((p) => isFundSnapshot(p) && p.memberId === t.memberId && p.isin === t.isin);

/** A guessed lot for a broker file's fund row that saved none (its import came after the account's trades, or its own
 * import was removed): dated the day before the file, at the row's cost or else its value at the latest price. */
function guessedLot(p: HeldPosition, ref: ISODate, price: Paise | undefined): Txn {
  const amount = p.cost ?? (price != null ? Math.round((price * p.qty) / QTY_SCALE) : 0);
  return { id: `${p.memberId}|${p.isin}|opening|${p.importId ?? ''}`, memberId: p.memberId, isin: p.isin, date: addDays(ref, -1), side: 'buy', qty: p.qty, amount, source: p.source, account: p.account ?? '', estimated: true, ...(p.importId ? { importId: p.importId } : {}) };
}

/**
 * Units a demat CAS shows that no other account explains on the statement's date. Its guessed lots saved at import
 * (ids `member|isin|opening|importId`) are dropped, older statements' too, and replaced by one guessed lot of the
 * difference. Everything else held then counts: trades, holdings-file lots, other files' guessed lots.
 */
function withSnapshots(txns: Txn[], positions: HeldPosition[], asOf: ISODate, prices: Map<string, Paise | undefined>): Txn[] {
  const all = positions.filter((p) => isSnapshot(p) && p.qty > 0);
  if (!all.length) return txns;
  // A guessed lot of a replaced fund row belongs to the row that replaced it (`supersededBy`): one lot, never two.
  // Broker files' fund rows first: a demat CAS on or after such a file counts the units the file explains (below).
  const snaps = all.filter((p) => supersededBy(p, positions) === p && !fundRowGone(p, positions, txns))
    .sort((a, b) => Number(isDematSnapshot(a)) - Number(isDematSnapshot(b)));
  const matches = (t: Txn) => (p: HeldPosition) => p.memberId === t.memberId && p.isin === t.isin && ((t.account ?? '') === (p.account || SNAPSHOT_ACCOUNT) || t.id.endsWith(`|opening|${p.importId}`));
  const snapOf = (t: Txn) => {
    if (!t.estimated || !t.id.includes('|opening|')) return undefined;
    const own = snaps.find(matches(t)) ?? all.find(matches(t));
    return own && supersededBy(own, positions);
  };
  const saved = new Map<HeldPosition, Txn>();
  const rest: Txn[] = [];
  for (const t of txns) {
    const p = snapOf(t);
    if (!p) { rest.push(t); continue; }
    if (!saved.has(p) || t.id.endsWith(`|opening|${p.importId}`)) saved.set(p, t);
  }
  const added: Txn[] = [];
  const fileUnits: Array<{ p: HeldPosition; qty: Qty }> = [];
  const giftedInto = (t: Txn, p: HeldPosition) => !!t.giftIn && normAccount(t.account) === normAccount(saved.get(p)?.account ?? p.account);
  for (const p of snaps) {
    const ref = p.asOf ?? asOf;
    const explained = rest
      .filter((t) => t.memberId === p.memberId && t.isin === p.isin && t.date <= ref && (isDematSnapshot(p) ? !isFolio(t) : isFolio(t) || inFileAccount(p, t) || giftedInto(t, p)))
      .reduce((a, t) => a + (t.side === 'buy' ? t.qty : -t.qty), 0)
      // A demat CAS lists the units a broker file dated on or before it shows beyond that account's trades.
      + (isDematSnapshot(p) ? fileUnits.filter((f) => f.p.memberId === p.memberId && f.p.isin === p.isin && (f.p.asOf ?? asOf) <= ref).reduce((a, f) => a + f.qty, 0) : 0);
    const keep = p.qty - Math.max(0, explained);
    if (keep <= 0) continue;
    const lot = saved.get(p) ?? (isHoldingsFileFund(p.source, p.isin) ? guessedLot(p, ref, prices.get(p.isin)) : undefined);
    if (!lot) continue;
    // Units beyond a broker account's trades were bought before them: dated first and in the trades' own queue (the
    // ledger keeps one per exact label), they come first in first in, first out, so no move is sized on the dated
    // units behind them.
    const firstTrade = isHoldingsFileFund(p.source, p.isin)
      ? rest.filter((t) => t.memberId === p.memberId && t.isin === p.isin && !t.estimated && normAccount(t.account) === normAccount(p.account)).reduce<Txn | undefined>((a, t) => (!a || t.date < a.date ? t : a), undefined)
      : undefined;
    const date = firstTrade && firstTrade.date <= lot.date ? addDays(firstTrade.date, -1) : lot.date;
    if (isHoldingsFileFund(p.source, p.isin)) fileUnits.push({ p, qty: keep });
    added.push({ ...lot, date, ...(firstTrade ? { account: firstTrade.account } : {}), qty: keep, amount: lot.qty ? Math.round((lot.amount * keep) / lot.qty) : 0 });
  }
  return added.length ? [...rest, ...added] : rest;
}
