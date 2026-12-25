import { equityPickDisputed, isClosedScheme, isElssFund } from './categories';
import { accountKey, isOld, newestEvidence, newestRoomEvidence, type TradeSpan } from './freshness';
import { addMonths, daysBetween, isLongTerm, longTermFrom } from './dates';
import { asBrokerSees, buildLedger, effectiveCost, lotKey, prorate, saleTerms, taxedRows } from './ledger';
import { APPROX_MARGIN, countingPositions, effectiveTxnsWithNotes, isTaxPnlSource, isTradebook, tradebookSalesMissing, normAccount, type CorporateActionNote, type HeldPosition, type TrimNote, type UndatedShare } from './openingLots';
import type { GiftInUse, GiftQuestion } from './gifts';
import { terGapFor } from './data/ter-gap';
import { directTwin, type FundsMap } from './directTwin';
import { giftTransferCost, incomeTooVagueForRoom, ltRate, roundTripCost, saleCost, slabRate, stRate, type TaxRules } from './rules';
import { switchDecision } from './switch';
import { doneStatus, moveId, retiredMoveIds, type MoveDraft, type RecommendationRecord } from './records';
import { canGift } from './relations';
import type { ConfirmedSip } from './sips';
import { buybackDate, holidaysIn } from './season';
import { compactRows, extraRoomOf, extraTaxOf, lotTaxType, normalIncomeOf, shownLongTermMonths, summariseYear, type BusinessIncome, type YearSummary } from './tax';
import { inRange } from './dates';
import {
  QTY_SCALE, type GiftAnswer, type ISODate, type Ledger, type PnlExit, type Lot, type Member, type Paise, type Qty, type Realised, type Security, type Term, type TermAnswer, type Txn,
} from './types';

export interface PlannedSale { id: string; memberId: string; isin: string; qty: Qty }

export interface FamilyState {
  members: Member[];
  securities: Security[];
  txns: Txn[];
  /** Sales the family intends to make this tax year. They use room and lots before any move is suggested. */
  plannedSales?: PlannedSale[];
  /** `${memberId}|${isin}` → the money is needed within 12 months, so no sell-and-buy-back or gift is suggested. */
  needSoon?: Record<string, boolean>;
  /** Broker tax P&L totals. Where the engine's own gains for that account and period differ, the broker's are used. */
  brokerSummaries?: Array<{ memberId: string; account: string; summary: BrokerTotals }>;
  /** Nightly funds.json (ISIN → name and category), used to find the direct twin of a regular plan. */
  funds?: FundsMap;
  /** Units holdings files say each member holds: fill in lots bought before the trade history (openingLots.ts). */
  positions?: HeldPosition[];
  /** Imported files: a fund statement's period and a tradebook's span date accounts for the old-data marks (freshness.ts). */
  imports?: Array<{ memberId: string; format?: string; statementFrom?: ISODate; statementTo?: ISODate; accounts?: string[]; tradeSpans?: TradeSpan[] }>;
  /** Moves the family picked a day for. They are sized first, in date order, and hold their room. */
  datedMoves?: DatedMove[];
  /** The family's records. A dated move that is done (marked or seen in a statement) is retired: no longer sized first. */
  recommendations?: RecommendationRecord[];
  /** The family's answers for sales whose buy date is unknown (see `Realised.termUnknown`). */
  termAnswers?: TermAnswer[];
  /** The family's answers to "Did A gift these to B?" and the Tax P&L exits no tradebook sale explains (#31). */
  giftAnswers?: GiftAnswer[];
  pnlExits?: PnlExit[];
  /** SIP amounts the family confirmed per member and fund (sips.ts); `monthly: 0` means stopped. */
  confirmedSips?: ConfirmedSip[];
}

export interface DatedMove { moveId: string; date: ISODate }

export interface BrokerTotals {
  broker: string;
  from: ISODate | null;
  to: ISODate | null;
  equityShortTerm: Paise | null;
  equityLongTerm: Paise | null;
  mfShortTerm: Paise | null;
  mfLongTerm: Paise | null;
}

/**
 * The broker Tax P&L totals that count. Per member and account (whatever its spaces and case), an older P&L stops
 * counting only when one imported later covers its whole period: a P&L imported again (or over a wider period)
 * replaces it, and it stays stored but is ignored. P&Ls that only partly overlap, or don't overlap, all count, so a
 * follow-on P&L never hides the months only the older one covers. A P&L whose period couldn't be read is replaced by a
 * newer one from 1 Apr of a tax year through its own end date. Every use of the totals goes through here: the broker
 * correction, Tax P&L coverage, the buyback caveat and the Plan's ask to import a P&L again.
 */
export function countingSummaries<S extends { memberId: string; account: string; summary: { from: ISODate | null; to: ISODate | null } }>(summaries: S[]): S[] {
  const lo = (b: S) => b.summary.from ?? '0000-00-00';
  const hi = (b: S) => b.summary.to ?? '9999-12-31';
  // A P&L whose period wasn't read is taken as the tax year of a newer one that starts on 1 Apr, up to its end.
  const fromApril = (n: S) => !!n.summary.from?.endsWith('-04-01') && n.summary.to != null;
  const covers = (n: S, b: S) => (fromApril(n) ? lo(n) <= (b.summary.from ?? lo(n)) && hi(n) >= (b.summary.to ?? hi(n)) : lo(n) <= lo(b) && hi(n) >= hi(b));
  return summaries.filter((b, i) => !summaries.some((n, j) => j > i && n.memberId === b.memberId
    && normAccount(n.account) === normAccount(b.account) && covers(n, b)));
}

type SummaryRow = { memberId: string; account: string; summary: { from: ISODate | null; to: ISODate | null } };

/**
 * The counting P&Ls (`countingSummaries`) grouped per member and account (whatever its spaces and case), joining any
 * that partly overlap in period, directly or through another. Each group comes back as the first P&L with its
 * period widened to the group's and every number in its summary summed over the group (null where every P&L has
 * none); `group` lists the P&Ls in it. A P&L that overlaps no other is a group of one, unchanged.
 */
export function pnlGroups<S extends SummaryRow>(summaries: S[]): Array<S & { group: S[] }> {
  const lo = (b: SummaryRow) => b.summary.from ?? '0000-00-00';
  const hi = (b: SummaryRow) => b.summary.to ?? '9999-12-31';
  const groups: S[][] = [];
  for (const b of countingSummaries(summaries)) {
    const same = (g: S[]) => g[0]!.memberId === b.memberId && normAccount(g[0]!.account) === normAccount(b.account);
    const touching = groups.filter((g) => same(g) && g.some((x) => lo(x) <= hi(b) && lo(b) <= hi(x)));
    const merged = [...touching.flat(), b];
    for (const g of touching) groups.splice(groups.indexOf(g), 1);
    groups.push(merged);
  }
  return groups.map((g) => {
    if (g.length === 1) return { ...g[0]!, group: g };
    const first = g[0]!;
    const summary: Record<string, unknown> = { ...first.summary };
    for (const [k, v] of Object.entries(first.summary)) {
      if (k === 'from' || k === 'to' || (typeof v !== 'number' && v !== null)) continue;
      const vals = g.map((x) => (x.summary as Record<string, unknown>)[k]).filter((x): x is number => typeof x === 'number');
      summary[k] = vals.length ? vals.reduce((a, x) => a + x, 0) : null;
    }
    const froms = g.map((x) => x.summary.from), tos = g.map((x) => x.summary.to);
    summary.from = froms.includes(null) ? null : froms.sort()[0]!;
    summary.to = tos.includes(null) ? null : tos.sort().at(-1)!;
    return { ...first, summary: summary as S['summary'], group: g };
  });
}

/** One booked-gain correction per category where the broker's total and the engine's differ. */
export interface BrokerAdjustment {
  memberId: string; account: string; broker: string; label: string; term: Term; gain: Paise;
  /** A gain from an account whose sales of that kind (funds #190, listed #196) are not all known equity, or none: typed `check`, read every way, and the member gets only their own sell-and-buy-back moves. */
  fundTypeUnknown?: true;
}

export interface HoldingLot {
  account: string;
  date: ISODate;
  qty: Qty;
  cost: Paise;
  value: Paise | null;
  gain: Paise | null;
  term: Term;
  longTermOn: ISODate;
  /** False when the date or cost was guessed, or the 31 Jan 2018 value is missing. Such lots get no moves. */
  certain: boolean;
  /** ELSS only: the date the three-year lock-in ends. Shown even after it has passed. */
  lockedUntil?: ISODate;
  /** Bought before the trade history: long-term, at the broker's average cost. */
  approx?: boolean;
  /** Long-term only because the family answered when it was bought (#180). */
  answered?: true;
  /** A relative's gift whose gain is this member's income, not the holder's: no move is made on it (#31). */
  clubbedTo?: string;
  /** The gift in use (`GiftInUse.id`) the units came by. */
  giftId?: string;
}

export interface Holding {
  memberId: string;
  isin: string;
  name: string;
  taxType: Security['taxType'];
  listed: boolean;
  qty: Qty;
  cost: Paise;
  price: Paise | null;
  value: Paise | null;
  ltGain: Paise;
  stGain: Paise;
  lots: HoldingLot[];
  accounts: string[];
  uncertainLots: number;
}

/**
 * `gain` moves into tax-free room; `taxAvoided` is that gain at today's rate (paid only on a future sale, and only if
 * that year's gains go past the exemption). For losses and waits it is tax cut this year. `saving` is net of `costs`.
 */
interface MoveBase {
  id: string; isin: string; name: string; account: string; qty: Qty; value: Paise; taxAvoided: Paise; costs: Paise; saving: Paise;
  /** One plain-English line per reason, e.g. "Uses ₹40,000 of Asha's ₹1,25,000 tax-free room". */
  reasons: string[];
  /** The day the family picked to make this move. */
  date?: ISODate;
  /** The day to buy back (or buy the direct plan) after the sale: the next trading day. */
  buyOn?: ISODate;
  /** A dated move whose room or units are gone: shown with nothing to do. */
  noRoom?: boolean;
  /** Sized from lots at the broker's average cost (bought before the trade history), with a cushion left in the room. */
  approx?: boolean;
  /** Some of its units are long-term only because the family said when they were bought (#180). */
  answered?: true;
  /** The newest date of this move's account (the giver's, for a gift), set when that is 30+ days old: the units may have changed since. */
  oldData?: ISODate;
  /** Set on a harvest, gift or in-room switch when the member whose room it uses has an old account, dated by its trades, fund statements and Tax P&Ls (its holdings file only when it has none of those); the oldest such date. */
  roomMayBeSmaller?: ISODate;
}
export type Move =
  | (MoveBase & { kind: 'harvest_gain'; memberId: string; gain: Paise })
  | (MoveBase & {
    kind: 'harvest_loss'; memberId: string; loss: Paise; term: Term;
    /** A close-ended or interval scheme: it can't be bought back, so the move is a sale only, with no buy-back day. */
    closedScheme?: true;
    /** The family marked this holding as needed within 12 months: the move is a sale only, with no buy-back day. */
    needSoon?: true;
    /** An unlisted fund: it may charge an exit load, which the app can't work out, so the card says to check it (#115). */
    exitLoadCheck?: true;
  })
  | (MoveBase & {
    kind: 'wait'; memberId: string; gain: Paise; until: ISODate; days: number;
    /**
     * Gain that could be sold and bought back inside the member's room once the lot turns long-term, before the year ends
     * (#149). Out of the room left after the plan's own moves, shared across the member's waits by date. Never set on old
     * data, and never counted in the season's figures: it is a pointer to a later harvest, not a move.
     */
    harvestRoom?: Paise;
    /** The units that `harvestRoom` is, at today's price. */
    harvestQty?: Qty;
  })
  | (MoveBase & { kind: 'gift'; fromId: string; toId: string; gain: Paise })
  | (MoveBase & {
    kind: 'switch_direct'; memberId: string;
    /** The direct twin's ISIN and its AMFI scheme name from funds.json, when one fund fits (#76). */
    toIsin?: string; toName?: string; gain: Paise; tax: Paise; feeSavedPerYear: Paise;
    /** The part of `gain` booked inside the member's tax-free room: made tax-free, like a harvest. */
    taxFreeGain: Paise;
    when: 'now' | 'wait' | 'next_year'; until?: ISODate;
  })
  /**
   * Placement (placementMoves.ts): a yearly gift of a SIP's money, so the receiver runs the SIP. `value` is the yearly
   * gift, `qty` 0; `taxAvoided` and `saving` are `savingPerYear`, the ten-year saving averaged per year.
   */
  | (MoveBase & { kind: 'place_sip'; fromId: string; toId: string; monthly: Paise; yearlyGift: Paise; savingPerYear: Paise; saving10y: Paise })
  /** Placement: a gift of held units. `value` is those units' value; `taxAvoided` and `saving` are `savingPerYear`. */
  | (MoveBase & { kind: 'place_holding'; fromId: string; toId: string; savingPerYear: Paise; saving10y: Paise; approx?: true });

/** A placement move: whose name money sits in over the years. Kept out of this season's lists and totals. */
export const isPlacement = (m: Move): m is Extract<Move, { kind: 'place_sip' | 'place_holding' }> =>
  m.kind === 'place_sip' || m.kind === 'place_holding';

/** The member whose units or money a move uses: the giver for a gift or placement. */
export const giverOf = (m: Move): string => ('fromId' in m ? m.fromId : m.memberId);
/** The member whose room a move uses or who ends up holding: the receiver for a gift or placement. */
export const receiverOf = (m: Move): string => ('fromId' in m ? m.toId : m.memberId);

export const isLaterBenefit = (m: Move) => m.kind === 'harvest_gain' || m.kind === 'gift';

/** A move resting on old data, or whose room may be smaller: shown, but left out of the headlines. */
export const isMarked = (m: Move) => !!(m.oldData || m.roomMayBeSmaller);

/** Gain a move makes tax-free: a harvest's or gift's whole gain, and the in-room part of a switch to direct. */
export const taxFreeGainOf = (m: Move): Paise =>
  m.kind === 'harvest_gain' || m.kind === 'gift' ? m.gain : m.kind === 'switch_direct' ? m.taxFreeGain ?? 0 : 0;

/**
 * A regular-plan equity fund whose units have only guessed buy dates, so it gets no switch move ("Known lots only").
 * The fee saving needs no dates; the tax is shown both ways, with the guessed lots as long-term and as short-term
 * (dated lots keep their own term), after the tax-free room left. Never dated, never detected as done, never in the season's figures.
 */
export interface UndatedSwitch {
  memberId: string; isin: string; name: string; account: string; toIsin?: string; toName?: string;
  qty: Qty; value: Paise; gain: Paise; feeSavedPerYear: Paise; taxIfLongTerm: Paise; taxIfShortTerm: Paise;
  /** Some lot is at a gain (the net `gain` can be a loss while a dated lot still owes tax). */
  atGain: boolean;
}

export interface HoldingsNotes {
  trimmed: TrimNote[];
  staleFiles: Array<{ memberId: string; account: string; asOf: ISODate }>;
  corporateActions: CorporateActionNote[];
  /** Shares from before the tradebook with no usable date, answered or not (#180). */
  undatedShares: UndatedShare[];
}

export interface MemberView {
  member: Member;
  /** Intraday and F&O income used in the tax figures; `intradayDetected` is what the tradebooks show. */
  business: BusinessIncome & { intradayDetected: Paise };
  /** Booked so far. */
  year: YearSummary;
  /** Booked plus planned sales: what moves and room are worked out from. */
  plan: YearSummary;
  planned: { gain: Paise; tax: Paise; roomUsed: Paise };
  holdings: Holding[];
  /** Free room left after this member's own suggested harvests. */
  roomAfterPlan: Paise;
}

export interface FamilyView {
  asOf: ISODate;
  rules: TaxRules;
  members: MemberView[];
  moves: Move[];
  ledger: Ledger;
  /** Corrections that make booked gains equal the broker's tax P&L where trade history is incomplete. */
  brokerAdjustments: BrokerAdjustment[];
  /** What the holdings files changed: units that left, files older than the trades, units changed without a trade. */
  holdingsNotes: HoldingsNotes;
  /** Units that may have been a gift between members, to ask about, and the yes answers in use (#31). */
  gifts: { open: GiftQuestion[]; used: GiftInUse[] };
  /** Each account with newest data 30+ days old in which a member holds something. */
  oldAccounts: Array<{ memberId: string; account: string; newest: ISODate }>;
  /** Each member whose room a move uses while that room rests on old data (`roomMayBeSmaller`), in move order. */
  oldRoom: Array<{ memberId: string; since: ISODate }>;
  /** Regular-plan funds with guessed buy dates: a switch to direct shown with the tax both ways, never a move (#82). */
  undatedSwitches: UndatedSwitch[];
  /** Members with a sale of unknown fund type this year: only their own sell-and-buy-back, inside the least room, until it is known (#190). */
  heldMembers: string[];
  /** The saved positions that count (`countingPositions`): older holdings files of an account with a newer one left out. */
  positions: HeldPosition[];
  /** The date of the oldest tradebook trade, per `${memberId}|${normAccount(account)}`. */
  tradebookFrom: Record<string, ISODate>;
  /** Accounts whose trade history should be imported again: a tax P&L sale in its dates is in no row used (#62). */
  tradebookAgain: Array<{ memberId: string; account: string }>;
  /** Realised gains used for tax: the ledger's plus any broker adjustments. */
  booked: Realised[];
  /** Gains the planned sales would realise. Their lots are already removed from `ledger.lots`. */
  plannedRealised: Realised[];
  securities: Map<string, Security>;
  totals: {
    /** Free room after booked and planned sales. */
    freeRoom: Paise; bonusFree: Paise; limit: Paise; taxBooked: Paise; plannedGain: Paise;
    /** Gains the moves make tax-free (harvest + gift). */
    taxFreeGains: Paise;
    /** Future tax those gains avoid, net of costs. */
    laterSaving: Paise;
    /** Tax cut this year from losses and waiting, net of costs. */
    nowSaving: Paise;
    costs: Paise;
    uncertainLots: number;
  };
}

const WAIT_WINDOW_DAYS = 90;
const MIN_GAIN: Paise = 1_000_00;
export const MIN_NET_SAVING: Paise = 1_000_00;
const ELSS_LOCK_YEARS = 3;

/** Date an ELSS lot can first be sold (same calendar date three years on); null for anything else. */
export function lockedUntil(lot: { date: ISODate }, sec: Pick<Security, 'category' | 'name'>): ISODate | null {
  return isElssFund(sec) ? addMonths(lot.date, ELSS_LOCK_YEARS * 12) : null;
}
const isLocked = (lot: { date: ISODate }, sec: Pick<Security, 'category' | 'name'>, asOf: ISODate) => {
  const until = lockedUntil(lot, sec);
  return until != null && until > asOf;
};

/** Smallest tradable step: 0.001 units for mutual funds (INF…), whole shares otherwise. */
export const unitStep = (sec: Pick<Security, 'isin'>): Qty => (sec.isin.startsWith('INF') ? QTY_SCALE / 1000 : QTY_SCALE);
/**
 * Gain a member can still book this year with no tax: exemption and basic room, plus a long-term loss carried forward,
 * which by law absorbs long-term gains first (#188, founder 6 Dec 2026). A short-term loss is not counted: carried
 * forward it can offset gains taxed at 20%. None when the income can't size the room.
 */
export const freeRoom = (s: Pick<YearSummary, 'room' | 'bonus' | 'lossCarriedForward'>): Paise =>
  s.room.free + s.bonus.free + (s.room.incomeNeeded ? 0 : s.lossCarriedForward.lt);
const valueOf = (sec: Security, qty: Qty) => Math.round(((sec.price ?? 0) * qty) / QTY_SCALE);

/** Term shown for a held lot (shownLongTermMonths): an unlisted `check` lot is not shown as long-term before 24 months. */
function shownTerm(sec: Security, buyDate: ISODate, asOf: ISODate, rules: TaxRules): Term {
  const months = shownLongTermMonths(lotTaxType(sec, buyDate, rules), sec.listed, rules);
  return months != null && isLongTerm(buyDate, asOf, months) ? 'lt' : 'st';
}

/** Whether a move may use the lot: date and cost known, and a gain on it is the holder's own income (not clubbed back, #31). */
function isCertain(lot: Pick<Lot, 'date' | 'estimated' | 'gift' | 'giftUnsure'>, sec: Security, rules: TaxRules) {
  return !lot.gift?.clubbedTo && isDated(lot, sec, rules);
}

function isDated(lot: Pick<Lot, 'date' | 'estimated' | 'giftUnsure'>, sec: Security, rules: TaxRules) {
  if (lot.estimated || lot.giftUnsure) return false;
  return !(sec.taxType === 'equity' && lot.date <= rules.grandfatherDate && !sec.fmv2018);
}

function lotGain(lot: Pick<Lot, 'date' | 'qty' | 'cost'>, qty: Qty, sec: Security, rules: TaxRules) {
  const value = valueOf(sec, qty);
  const actual = qty === lot.qty ? lot.cost : prorate(lot.cost, qty, lot.qty);
  return value - effectiveCost(lot, actual, qty, value, sec, rules);
}

/** Every account's lot queue for one member and security. */
function queues(ledger: Ledger, memberId: string, isin: string): Array<{ account: string; lots: Lot[] }> {
  const prefix = `${memberId}|${isin}|`;
  const out: Array<{ account: string; lots: Lot[] }> = [];
  for (const [key, lots] of ledger.lots) if (key.startsWith(prefix) && lots.length) out.push({ account: key.slice(prefix.length), lots });
  return out;
}

/** The lots left after skipping `skip` units from the front (copies; the queue is not changed). */
function remainingLots(lots: Lot[], skip: Qty): Lot[] {
  const out: Lot[] = [];
  let left = skip;
  for (const l of lots) {
    if (left >= l.qty) { left -= l.qty; continue; }
    out.push(left > 0 ? { ...l, qty: l.qty - left, cost: l.cost - prorate(l.cost, left, l.qty) } : l);
    left = 0;
  }
  return out;
}

/** Removes `qty` units from the front of a lot queue (mutates it). */
function consumeFront(lots: Lot[], qty: Qty) {
  let left = qty;
  while (left > 0 && lots.length) {
    const lot = lots[0]!;
    const take = Math.min(lot.qty, left);
    lot.cost -= take === lot.qty ? lot.cost : prorate(lot.cost, take, lot.qty);
    lot.qty -= take;
    left -= take;
    if (lot.qty === 0) lots.shift();
  }
}

/** Sells `qty` from a member's accounts, the account holding the oldest lot first. */
function sellAcrossAccounts(ledger: Ledger, memberId: string, sec: Security, qty: Qty, date: ISODate, rules: TaxRules, mutate: boolean): Realised[] {
  const qs = queues(ledger, memberId, sec.isin).sort((a, b) => a.lots[0]!.date.localeCompare(b.lots[0]!.date));
  const out: Realised[] = [];
  let left = qty;
  for (const q of qs) {
    if (left <= 0) break;
    const take = Math.min(q.lots.reduce((a, l) => a + l.qty, 0), left);
    out.push(...previewSale(q.lots, take, sec, date, rules));
    if (mutate) consumeFront(q.lots, take);
    left -= take;
  }
  return out;
}

/**
 * Extra tax a preview (Simulate, planned sales) adds to `base`. A sale from a guessed-date lot counts its
 * gain long-term for room (`saleTerms`), but the preview can't know its real term, so the tax shown is the highest of
 * the rows as given, every such equity row (ELSS aside: it is always long-term) as long-term, every one as
 * short-term, and their gains short-term with their losses long-term. Room is not changed here: the caller keeps the summary of the rows as given.
 */
function previewTax(member: Member, base: Realised[], preview: Realised[], secs: Map<string, Security>, rules: TaxRules, business: BusinessIncome): Paise {
  // Extra tax over `base`, per fund-type reading (#190), each the highest of the term readings below.
  return extraTaxOf(member, base, preview, rules, business, (rows, add) => {
    const all = [...rows, ...add];
    const top = summariseYear(member, all, rules, business).tax;
    const unknown = new Set(add.filter((r) => {
      const sec = secs.get(r.isin);
      return r.termUnknown && r.taxType === 'equity' && !(sec && isElssFund(sec));
    }));
    if (!unknown.size) return top;
    const as = (gain: Term, loss: Term) =>
      summariseYear(member, all.map((r) => (unknown.has(r) ? { ...r, term: r.gain >= 0 ? gain : loss } : r)), rules, business).tax;
    // The fourth, gains short-term and losses long-term, bounds a preview that mixes the two.
    return Math.max(top, as('lt', 'lt'), as('st', 'st'), as('st', 'lt'));
  });
}

/** What selling `qty` units now would realise, first-in-first-out. Does not mutate the lots. Guessed lots get the unknown-term rule. */
export function previewSale(lots: Lot[], qty: Qty, sec: Security, saleDate: ISODate, rules: TaxRules): Realised[] {
  const out: Realised[] = [];
  let left = qty;
  for (const lot of lots) {
    if (left <= 0) break;
    const take = Math.min(lot.qty, left);
    const value = valueOf(sec, take);
    const actual = take === lot.qty ? lot.cost : prorate(lot.cost, take, lot.qty);
    const cost = effectiveCost(lot, actual, take, value, sec, rules);
    out.push({
      memberId: lot.memberId, isin: lot.isin, account: lot.account, buyDate: lot.date, sellDate: saleDate, qty: take, proceeds: value, cost,
      gain: value - cost, ...saleTerms(sec, lot, saleDate, value - cost, rules), ...(lot.gift ? { gift: lot.gift } : {}),
    });
    left -= take;
  }
  return out;
}

/**
 * Largest quantity, after skipping `skip` units from the front of one account's queue, that can be sold using only
 * long-term lots with known data, without the cumulative gain exceeding `room`.
 */
function harvestableQty(lots: Lot[], sec: Security, asOf: ISODate, rules: TaxRules, room: Paise, skip: Qty) {
  // `used` is the room the gain takes: an approx lot's gain counts (1 + margin) times, a loss on one (1 − margin) times.
  let qty = 0, gain = 0, used = 0, approx = false, answered = false, giftFrom: string | undefined, toSkip = skip;
  const weight = (lot: Lot, g: Paise) => (lot.approx ? (g > 0 ? 1 + APPROX_MARGIN : 1 - APPROX_MARGIN) : 1);
  const unit = unitStep(sec);
  for (const lot of lots) {
    let avail = lot.qty;
    if (toSkip > 0) {
      const s = Math.min(avail, toSkip);
      avail -= s;
      toSkip -= s;
      if (avail === 0) continue;
    }
    if (!isLongTerm(lot.date, asOf, rules.longTermMonths) || !isCertain(lot, sec, rules) || isLocked(lot, sec, asOf)) break;
    const view = { date: lot.date, qty: avail, cost: avail === lot.qty ? lot.cost : prorate(lot.cost, avail, lot.qty) };
    const whole = lotGain(view, avail, sec, rules);
    const w = weight(lot, whole);
    if (whole * w <= room - used) {
      qty += avail;
      gain += whole;
      used += whole * w;
      approx ||= !!lot.approx;
      answered ||= !!lot.answered; giftFrom ??= lot.gift?.fromId;
      continue;
    }
    const perUnit = (whole * w) / avail;
    let take = Math.floor((room - used) / perUnit / unit) * unit;
    while (take > 0 && lotGain(view, take, sec, rules) * w > room - used) take -= unit;
    if (take > 0) {
      const g = lotGain(view, take, sec, rules);
      qty += take;
      gain += g;
      used += g * w;
      approx ||= !!lot.approx;
      answered ||= !!lot.answered; giftFrom ??= lot.gift?.fromId;
    }
    break;
  }
  return { qty, gain, used: Math.round(used), approx, answered, giftFrom };
}

/**
 * The broker's term for fund sales whose type is still to check (#95). Such a sale takes the 12-month term, but a fund
 * that is not equity-oriented is short-term to the broker until 24 months. Matched as the engine dates it, the Tax P&L
 * would book a short-term and an opposite long-term correction as equity, moving the gain out of slab. So, for the match
 * only, each such sale takes the other term when that brings the engine's fund totals closer to the broker's. Tax still
 * reads the sale every way (`typeReadings`).
 */
function brokerTerms(mine: Realised[], group: Array<{ account: string; summary: BrokerTotals }>, over: (b: { summary: BrokerTotals }) => (r: Realised) => boolean, fundLine: (r: Realised) => boolean): Map<Realised, Term> {
  const out = new Map<Realised, Term>();
  const withBoth = group.filter((b) => b.summary.mfShortTerm != null && b.summary.mfLongTerm != null);
  const inWindow = (r: Realised) => withBoth.some((b) => normAccount(r.account) === normAccount(b.account) && over(b)(r));
  const checks = mine.filter((r) => r.taxType === 'check' && fundLine(r) && inWindow(r)).sort((a, b) => Math.abs(b.gain) - Math.abs(a.gain));
  if (!checks.length) return out;
  const funds = mine.filter((r) => fundLine(r) && inWindow(r));
  const broker = { st: withBoth.reduce((a, b) => a + b.summary.mfShortTerm!, 0), lt: withBoth.reduce((a, b) => a + b.summary.mfLongTerm!, 0) };
  const eng = { st: 0, lt: 0 };
  for (const r of funds) eng[r.term] += r.gain;
  const gap = () => Math.abs(broker.st - eng.st) + Math.abs(broker.lt - eng.lt);
  for (const r of checks) {
    const before = gap(), to: Term = r.term === 'st' ? 'lt' : 'st';
    eng[r.term] -= r.gain; eng[to] += r.gain;
    if (gap() < before - 100) out.set(r, to);
    else { eng[to] -= r.gain; eng[r.term] += r.gain; }
  }
  return out;
}

/** `turnedDown`: yes answers about gifts (#31) that the receiver's own broker totals contradict. Only this function passes it. */
export function computeFamily(state: FamilyState, asOf: ISODate, rules: TaxRules, turnedDown: GiftAnswer[] = []): FamilyView {
  // A carried loss or trading figure entered for another tax year is not this year's: left out, so it never makes room (#182).
  // One with no year was saved before years were kept, when FY 2026-27 was the only year (the alerts function reads unmigrated copies).
  const other = (x?: { year?: string }) => !!x && (x.year ?? 'FY 2026-27') !== rules.label;
  state = { ...state, members: state.members.map((m) => (other(m.carriedLoss) || other(m.business)
    ? { ...m, carriedLoss: other(m.carriedLoss) ? undefined : m.carriedLoss, business: other(m.business) ? undefined : m.business } : m)) };
  const { txns: effective, gifts, ...holdingsNotes } = effectiveTxnsWithNotes(state.txns, state.positions ?? [], asOf, state.securities, state.termAnswers,
    { members: state.members, answers: state.giftAnswers ?? [], exits: state.pnlExits ?? [] }, turnedDown);
  const ledger = buildLedger(effective, state.securities, rules, state.termAnswers);
  // A yes the files can't prove (#31) changes no figure: it only keeps every move off the receiver's units of that share.
  // With more units gone from the giver and no one to say where, the giver's lots of the share get no move either.
  for (const g of gifts.used) {
    const unsure = g.unproven ? g.toId : g.giverUnsure ? g.fromId : undefined;
    if (unsure) for (const { lots } of queues(ledger, unsure, g.isin)) for (const l of lots) l.giftUnsure = true;
  }
  const tradebookFrom: Record<string, ISODate> = {};
  for (const t of state.txns) {
    if (!isTradebook(t)) continue;
    const k = `${t.memberId}|${normAccount(t.account)}`;
    if (!tradebookFrom[k] || t.date < tradebookFrom[k]!) tradebookFrom[k] = t.date;
  }
  const secs = new Map(state.securities.map((s) => [s.isin, s]));
  /** An Equity pick that a cited entry contradicts: its tax figures stand, its equity moves are held back (#91). */
  const noEquityMoves = (isin: string) => { const x = secs.get(isin); return x != null && equityPickDisputed(x); };
  const moves: Move[] = [];
  // Dated moves: the family's picked days, by move id. Later entries for the same id win.
  const dated = new Map<string, ISODate>();
  const retired = retiredMoveIds(state.recommendations ?? []);
  for (const d of state.datedMoves ?? []) if (!retired.has(d.moveId)) dated.set(d.moveId, d.date);
  const made = new Set<string>();
  // A member with a sale of unknown fund type this year gets no moves, in or out, until it is known (#190), except their
  // own sell-and-buy-back: sized inside the room left in the reading where the sale used the most (the year's room is
  // already that least), and only when no reading taxes it. Every other step skips them, so nothing else is used up.
  const held = new Set<string>();
  const push = (m: MoveDraft) => {
    const id = moveId(m, rules);
    const date = m.kind === 'wait' ? undefined : dated.get(id);
    made.add(id);
    const noBuyBack = m.kind === 'harvest_loss' && (m.closedScheme || m.needSoon);
    moves.push({ ...m, id, ...(date ? { date, ...(noBuyBack ? {} : { buyOn: buybackDate(date, secs.get(m.isin)?.listed ?? true, holidaysIn(date.slice(0, 4))?.dates ?? []) }) } : {}) } as Move);
  };
  const idFor = (kind: Move['kind'], memberId: string, isin: string, account: string, toId?: string) =>
    `${rules.label}|${kind === 'gift' ? `gift|${memberId}>${toId}` : `${kind}|${memberId}`}|${isin}|${account}`;
  /** Earlier picked day first; a dated move always before an undated one; 0 when neither is dated. */
  const dateCmp = (a?: ISODate, b?: ISODate) => (a && b ? a.localeCompare(b) : a ? -1 : b ? 1 : 0);
  const DATABLE = new Set<string>(['harvest_gain', 'switch_direct', 'gift', 'harvest_loss']);
  const parseDated = (id: string) => {
    const pre = `${rules.label}|`;
    if (!id.startsWith(pre)) return null;
    const [kind, who, isin, ...acct] = id.slice(pre.length).split('|');
    return kind && who && isin && DATABLE.has(kind) ? { kind: kind as Move['kind'], who, isin, account: acct.join('|') } : null;
  };
  const nameOf = (memberId: string) => views.find((v) => v.member.id === memberId)?.member.name ?? 'This member';
  const rupees = (p: Paise) => `₹${Math.round(p / 100).toLocaleString('en-IN')}`;
  const LT = ltRate(rules), ST = stRate(rules);
  const approxOf = (r: { approx: boolean; answered?: boolean }) => ({ ...(r.approx ? { approx: true as const } : {}), ...(r.answered ? { answered: true as const } : {}) });
  /** A move on gifted units rests on the family's answer, and says so (#31). */
  const giftWhy = (fromId?: string) => (fromId ? [`Uses ${nameOf(fromId)}'s cost and buy dates for units you said were a gift`] : []);
  const approxWhy = (r: { approx: boolean; answered?: boolean; giftFrom?: string }) => [
    ...giftWhy(r.giftFrom),
    ...(r.approx ? [`Some units were bought before your trade history, so their cost is the broker's average cost: this leaves ${Math.round(APPROX_MARGIN * 100)}% of the room spare in case the real gain is higher. After selling, check the gain in your broker's tax P&L; import the full tradebook or a CAS for exact figures`] : []),
    ...(r.answered ? ['Counted as long-term from your answer about when these units were bought. If any were bought later, their gain is taxed as short-term: import last year\'s tradebook to be sure'] : []),
  ];

  // Where history is incomplete, trust the broker's booked totals so room and tax are right.
  const brokerAdjustments: BrokerAdjustment[] = [];
  // P&Ls that partly overlap are one group: each corrected on its own would count the shared days twice. The group
  // takes the higher booked gain of the two ways: per P&L as before, or its summed totals against the engine's gains
  // over the group's dates.
  const isEq = (isin: string) => secs.get(isin)?.listed ?? true;
  const over = (b: { summary: BrokerTotals }) => (r: Realised) => inRange(r.sellDate, b.summary.from ?? rules.start, b.summary.to ?? rules.end);
  const catsOf = (x: BrokerTotals): Array<[string, Paise | null, Term, boolean]> => [
    ['Shares, short-term', x.equityShortTerm, 'st', true], ['Shares, long-term', x.equityLongTerm, 'lt', true],
    ['Mutual funds, short-term', x.mfShortTerm, 'st', false], ['Mutual funds, long-term', x.mfLongTerm, 'lt', false],
  ];
  const tolerance = (broker: Paise) => Math.max(100, Math.abs(broker) * 0.0005);
  // A P&L that covers none of this tax year doesn't correct it: an older year's totals would be booked here as if
  // earned this year. (The import guide's Tax P&L step uses the same overlap.)
  const thisYear = (state.brokerSummaries ?? []).filter((b) => (b.summary.from ?? rules.start) <= rules.end && (b.summary.to ?? rules.end) >= rules.start);
  for (const g of pnlGroups(thisYear)) {
    // Gifted units at the broker's own cost and date, or the true gain on them would be corrected away (#31).
    const sales = ledger.realised.filter((r) => r.memberId === g.memberId && g.group.some((b) => normAccount(r.account) === normAccount(b.account)));
    const correct = (undatedAs: Term): BrokerAdjustment[] => {
      const found: BrokerAdjustment[] = [];
      const mine = sales.map((r) => asBrokerSees(r, secs.get(r.isin), rules, undatedAs));
      const termOf = brokerTerms(mine, g.group, over, (r) => !isEq(r.isin));
      // Zerodha's Equity rows leave out gold, silver, debt and liquid ETFs (its Non Equity rows) but keep international
      // ETFs, and the engine can't tell those apart (#202). Where the history with every listed sale already matches
      // Zerodha's total, nothing is missing: no correction, as before. Otherwise a listed sale that isn't equity counts
      // against it only when it is a loss, so the correction is never below the true one whichever row Zerodha used.
      const zerodha = g.group.some((b) => b.summary.broker === 'Zerodha');
      const outOfZerodhaEquity = (r: Realised) => zerodha && r.taxType !== 'equity' && r.gain >= 0;
      catsOf(g.summary).forEach(([label, , term, eq], i) => {
        const inCatAll = (r: Realised) => (termOf.get(r) ?? r.term) === term && isEq(r.isin) === eq;
        const inCat = (r: Realised) => inCatAll(r) && !(eq && outOfZerodhaEquity(r));
        const sumOf = (rows: Realised[]) => rows.reduce((x, r) => x + r.gain, 0);
        /** The broker total less the history's sales: zero when the history with every listed sale matches it. */
        const gap = (broker: Paise, rows: Realised[]) => (Math.abs(broker - sumOf(rows.filter(inCatAll))) <= tolerance(broker) ? 0 : broker - sumOf(rows.filter(inCat)));
        const withTotal = g.group.filter((b) => catsOf(b.summary)[i]![1] != null);
        if (!withTotal.length) return;
        const perPnl = withTotal.reduce((a, b) => {
          const broker = catsOf(b.summary)[i]![1]!;
          const diff = gap(broker, mine.filter((r) => normAccount(r.account) === normAccount(b.account) && over(b)(r)));
          return a + (Math.abs(diff) > tolerance(broker) ? diff : 0);
        }, 0);
        const broker = withTotal.reduce((a, b) => a + catsOf(b.summary)[i]![1]!, 0);
        const asOne = gap(broker, mine.filter((r) => withTotal.some((b) => normAccount(r.account) === normAccount(b.account) && over(b)(r))));
        const gain = g.group.length === 1 ? perPnl : Math.max(perPnl, Math.abs(asOne) > tolerance(broker) ? asOne : 0);
        if (gain === 0) return;
        // What the broker books on gifted units of unknown cost can't be told from a wrong history: a correction may then
        // add a gain, never take one away (#31).
        if (gain < 0 && mine.some((r) => r.gift && !r.gift.broker && isEq(r.isin) === eq)) return;
        // Whether a missing sale is known to be equity (rules below). A loss stays equity: it
        // meets the same gains whatever was sold, so typing it `check` would only free a long-term loss to meet slab.
        // Fund lines (#190): unknown unless the account sold a fund there and all were equity. Shares lines (#196): unknown
        // only when the account sold a listed holding that is not equity (a gold or debt ETF). With no listed sale they stay
        // equity: a buyback beside a tradebook reaches the engine only as a correction, and no import would clear it.
        const sold = mine.filter((r) => isEq(r.isin) === eq && withTotal.some((b) => normAccount(r.account) === normAccount(b.account) && over(b)(r)));
        const notEquity = sold.some((r) => r.taxType !== 'equity');
        const unknown = gain > 0 && (eq ? notEquity : !sold.length || notEquity);
        found.push({ memberId: g.memberId, account: g.account, broker: g.summary.broker, label, term, gain, ...(unknown ? { fundTypeUnknown: true as const } : {}) });
      });
      return found;
    };
    const st = correct('st');
    if (!st.length || !sales.some((r) => r.gift?.undated)) { brokerAdjustments.push(...st); continue; }
    // A gift with no known day: the term that leaves nothing to correct is the broker's. With neither, each line takes the
    // higher gain of the two, none counting as nil, so a correction never frees room on a guess.
    const lt = correct('lt');
    if (lt.length) for (const [label] of catsOf(g.summary)) {
      const [x, y] = [st, lt].map((l) => l.find((a) => a.label === label));
      const top = (x?.gain ?? 0) >= (y?.gain ?? 0) ? x : y;
      if (top) brokerAdjustments.push(top);
    }
  }
  // A receiver's sales of a gifted share must add up to the total their broker booked. Where they don't, the units sold
  // may not be the gifted ones, and with the broker's cost of the gift unknown no total can tell, so the yes proves nothing: work the family out again without it. Each pass turns down one more.
  const contradicted = gifts.used.filter((g) => !g.unproven && (g.brokerCost == null || brokerAdjustments.some((a) => a.memberId === g.toId && a.label.startsWith('Shares') === isEq(g.isin)))
    && thisYear.some((b) => b.memberId === g.toId && normAccount(b.account) === normAccount(g.toAccount)
      && ledger.realised.some((r) => r.memberId === g.toId && r.isin === g.isin && normAccount(r.account) === normAccount(g.toAccount) && over(b)(r))));
  if (contradicted.length) return computeFamily(state, asOf, rules, [...turnedDown, ...contradicted.map((g) => g.answer)]);
  const adjRealised: Realised[] = brokerAdjustments.map((a) => ({
    memberId: a.memberId, isin: `ADJ:${a.label}`, account: a.account, buyDate: rules.start, sellDate: rules.start,
    qty: 0, proceeds: 0, cost: 0, gain: a.gain, term: a.term, taxType: a.fundTypeUnknown ? 'check' : 'equity',
  }));
  const booked = [...ledger.realised.flatMap(taxedRows), ...adjRealised];

  const views: MemberView[] = state.members.map((member) => {
    const intradayDetected = ledger.intraday
      .filter((t) => t.memberId === member.id && inRange(t.date, rules.start, rules.end))
      .reduce((a, t) => a + t.pnl, 0);
    const business = {
      speculative: member.business?.intraday ?? intradayDetected,
      nonSpeculative: member.business?.fno ?? 0,
      intradayDetected,
    };
    const year = summariseYear(member, booked, rules, business);
    const plan = year;
    const isins = new Set<string>();
    for (const [key, lots] of ledger.lots) if (key.startsWith(`${member.id}|`) && lots.length) isins.add(lots[0]!.isin);
    const holdings: Holding[] = [];
    for (const isin of isins) {
      const sec = secs.get(isin);
      if (!sec) continue;
      const priced = sec.price != null;
      const qs = queues(ledger, member.id, isin);
      const hl: HoldingLot[] = qs.flatMap(({ lots }) => lots.map((l) => {
        const g = priced ? lotGain(l, l.qty, sec, rules) : null;
        const locked = lockedUntil(l, sec);
        return {
          account: l.account, date: l.date, qty: l.qty, cost: l.cost, value: priced ? valueOf(sec, l.qty) : null, gain: g,
          // Term per lot and type: slab-taxed funds never turn long-term (longTermOn then shows the equity date, unused).
          term: shownTerm(sec, l.date, asOf, rules),
          longTermOn: longTermFrom(l.date, shownLongTermMonths(lotTaxType(sec, l.date, rules), sec.listed, rules) ?? rules.longTermMonths),
          certain: isDated(l, sec, rules),
          ...(l.gift?.clubbedTo ? { clubbedTo: l.gift.clubbedTo } : {}),
          ...(l.gift ? { giftId: l.gift.id } : {}),
          ...(l.approx ? { approx: true } : {}),
          ...(l.answered ? { answered: true as const } : {}),
          ...(locked ? { lockedUntil: locked } : {}),
        } satisfies HoldingLot;
      }));
      const sum = (f: (x: HoldingLot) => number) => hl.reduce((a, x) => a + f(x), 0);
      holdings.push({
        memberId: member.id, isin, name: sec.name, taxType: sec.taxType, listed: sec.listed,
        qty: sum((x) => x.qty), cost: sum((x) => x.cost), price: sec.price ?? null,
        value: priced ? sum((x) => x.value ?? 0) : null,
        ltGain: sum((x) => (x.term === 'lt' ? x.gain ?? 0 : 0)),
        stGain: sum((x) => (x.term === 'st' ? x.gain ?? 0 : 0)),
        lots: hl, accounts: qs.map((q) => q.account), uncertainLots: qs.reduce((a, q) => a + q.lots.filter((l) => !isDated({ ...l, giftUnsure: undefined }, sec, rules)).length, 0),
      });
    }
    holdings.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    return { member, business, year, plan, planned: { gain: 0, tax: 0, roomUsed: 0 }, holdings, roomAfterPlan: 0 };
  });

  // Planned sales come first: they take their lots out of the queues and use room before any move is suggested.
  const plannedRealised: Realised[] = [];
  for (const p of state.plannedSales ?? []) {
    const sec = secs.get(p.isin);
    if (!sec || sec.price == null) continue;
    plannedRealised.push(...sellAcrossAccounts(ledger, p.memberId, sec, p.qty, asOf, rules, true));
  }
  // `plannedRealised` is under the holder, whose lots it takes; the tax on it is under the member taxed.
  const plannedTaxed = plannedRealised.flatMap(taxedRows);
  for (const v of views) {
    const mine = plannedTaxed.filter((r) => r.memberId === v.member.id);
    v.plan = mine.length ? summariseYear(v.member, [...booked, ...mine], rules, v.business) : v.year;
    v.planned = {
      gain: mine.reduce((a, r) => a + r.gain, 0),
      tax: mine.length ? previewTax(v.member, booked, mine, secs, rules, v.business) : 0,
      roomUsed: mine.length ? extraRoomOf(v.member, booked, mine, rules, v.business) : 0,
    };
    v.roomAfterPlan = freeRoom(v.plan);
  }
  for (const r of [...booked, ...plannedTaxed]) if (r.taxType === 'check' && inRange(r.sellDate, rules.start, rules.end)) held.add(r.memberId);
  const needSoon = (memberId: string, isin: string) => !!state.needSoon?.[`${memberId}|${isin}`];

  const usedQty = new Map<string, Qty>();
  // Gains the moves sized so far would book, per member, so a later move's tax is what doing all of them costs.
  const saleDay = inRange(asOf, rules.start, rules.end) ? asOf : rules.end;
  const moveGains = new Map<string, Realised[]>();
  const bookLt = (memberId: string, isin: string, gain: Paise) => {
    const rows = moveGains.get(memberId) ?? [];
    rows.push({ memberId, isin, account: '', buyDate: rules.start, sellDate: saleDay, qty: 0, proceeds: 0, cost: 0, gain, term: 'lt', taxType: 'equity' });
    moveGains.set(memberId, rows);
  };
  const summaryWith = (v: MemberView, rows: Realised[], keep: (r: Realised) => boolean = () => true, r: TaxRules = rules) => summariseYear(
    v.member, [...booked, ...plannedTaxed.filter((x) => x.memberId === v.member.id), ...(moveGains.get(v.member.id) ?? []), ...rows].filter(keep), r, v.business);
  /**
   * The loss carried forward that a long-term gain booked now would use up (#188): by law this year's leftover losses
   * and earlier years' are set off against it before the exemption. Call before the gain is booked (`bookLt`).
   */
  const lossUsedBy = (v: MemberView, gain: Paise) => {
    const before = summaryWith(v, []).lossCarriedForward;
    if (!before.st && !before.lt) return { st: 0, lt: 0 };
    const row: Realised = { memberId: v.member.id, isin: '', account: '', buyDate: rules.start, sellDate: saleDay, qty: 0, proceeds: 0, cost: 0, gain, term: 'lt', taxType: 'equity' };
    const after = summaryWith(v, [row]).lossCarriedForward;
    return { st: before.st - after.st, lt: before.lt - after.lt };
  };
  /**
   * The tax a gain booked now avoids later, less what the losses carried forward that it uses up could have saved
   * (#222). Kept, a long-term loss would cut a later gain just the same, so the part it absorbs saves nothing; a
   * short-term loss could cut a later short-term gain, so using it up costs it at the short-term rate. Never below 0.
   */
  const avoidedBy = (gain: Paise, used: { st: Paise; lt: Paise }): Paise => Math.max(0, Math.round((gain - used.lt) * LT - used.st * ST));
  /** The card lines for the part of a gain that uses a loss carried forward (#222). */
  const lossSavesNothing = (used: { st: Paise; lt: Paise }): string[] => [
    ...(used.lt > 0 ? [`The ${rupees(used.lt)} that uses the long-term loss carried forward saves no tax later: kept, the loss would have cut a later gain just the same`] : []),
    ...(used.st > 0 ? [`Kept, the ${rupees(used.st)} of short-term loss could have cut a later short-term gain: ${rupees(Math.round(used.st * ST))} is taken off what this saves`] : []),
  ];
  /** The card's room line, naming a long-term loss carried forward that the gain uses first, then a short-term one it uses up. */
  const roomWords = (v: MemberView, gain: Paise, used: { st: Paise; lt: Paise }, roomLine: string): string[] => {
    const inRoom = gain - used.lt - used.st;
    const roomPart = `${rupees(inRoom)} of ${v.member.name}'s ${rupees(rules.ltcgExemption)} tax-free room for this year, which lapses on 31 March`;
    return [
      used.lt > 0 ? `Uses ${rupees(used.lt)} of ${v.member.name}'s long-term loss carried forward${inRoom > 0 ? ` and ${roomPart}` : ''}`
        : used.st > 0 ? (inRoom > 0 ? `Uses ${roomPart}` : '') : roomLine,
      ...(used.st > 0 ? [`Also uses up ${rupees(used.st)} of ${v.member.name}'s short-term loss carried forward: by law it is set off against this gain first`] : []),
    ].filter((x) => x);
  };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const plainDate = (d: ISODate) => { const [y, m, day] = d.split('-').map(Number) as [number, number, number]; return `${day} ${MON[m - 1]} ${y}`; };
  // A listed fund (an ETF) has no direct plan to switch to, and a close-ended or interval scheme's direct plan cannot be
  // bought on any day, so neither is treated as regular.
  /** The direct twin of a regular plan and its AMFI name, when the funds file has one fund that fits. */
  const twinOf = (sec: Security): { toIsin?: string; toName?: string } => {
    const toIsin = state.funds ? directTwin(sec, state.funds) : undefined;
    const toName = toIsin ? state.funds?.[toIsin]?.n : undefined;
    return { toIsin, ...(toName ? { toName } : {}) };
  };
  const isRegular = (sec: Security) => sec.plan === 'regular' && !sec.listed && !isClosedScheme(sec) && !isElssFund(sec);
  const feeSaved = (sec: Security, value: Paise): Paise => Math.round((value * terGapFor(sec.category, sec.name)) / 100);
  const switchWaits = new Set<string>();
  // Switching sells and buys again, so ELSS (a fresh three-year lock) is left out; the caller has checked isRegular.
  const pushSwitch = (member: Member, sec: Security, account: string, qty: Qty, value: Paise, gain: Paise, tax: Paise, fee: Paise, taxAvoided: Paise, taxFreeGain: Paise, when: 'now' | 'wait' | 'next_year', until: ISODate | undefined, why: string[]) => {
    const { toIsin, toName } = twinOf(sec);
    if (when === 'wait') switchWaits.add(`${member.id}|${sec.isin}|${account}`);
    push({
      kind: 'switch_direct', memberId: member.id, isin: sec.isin, name: sec.name, account, qty, value, gain, tax, feeSavedPerYear: fee, taxFreeGain, when, toIsin, ...(toName ? { toName } : {}),
      ...(until ? { until } : {}), taxAvoided, costs: 0, saving: taxAvoided + fee,
      reasons: [
        `Moves to the direct plan of the same fund: saves about ${rupees(fee)} a year in fees (estimate)`,
        ...why,
        ...(toIsin ? [] : ['Find the direct plan of this fund at the fund house']),
        'Check the exit load in your fund statement before selling',
      ],
    });
  };

  // Gifts. A dated gift is sized before step 1 so the receiver's own harvests cannot take its room.
  const sizeGift = (giver: MemberView, h: Holding, q: { account: string; lots: Lot[] }, rec: MemberView) => {
    const sec = secs.get(h.isin)!;
    const id = idFor('gift', giver.member.id, h.isin, q.account, rec.member.id);
    const isDated = dated.has(id);
    if (made.has(id) || h.taxType !== 'equity' || noEquityMoves(h.isin) || !h.listed || h.price == null || needSoon(giver.member.id, h.isin) || isElssFund(sec) || isClosedScheme(sec)) return;
    if ((rec.roomAfterPlan < MIN_GAIN && !isDated) || !canGift(giver.member, rec.member, state.members, asOf)) return;
    if (held.has(giver.member.id) || held.has(rec.member.id)) return;
    // The receiver's sale would take their own units first, and those are unsure (#31).
    if (queues(ledger, rec.member.id, h.isin).some((x) => x.lots.some((l) => l.giftUnsure))) return;
    const key = lotKey(giver.member.id, h.isin, q.account);
    const r = harvestableQty(q.lots, sec, asOf, rules, rec.roomAfterPlan, usedQty.get(key) ?? 0);
    if (isDated ? r.qty === 0 : r.gain < MIN_GAIN) return;
    const value = valueOf(sec, r.qty);
    const costs = giftTransferCost(value, rules) + roundTripCost(sec, value, rules);
    const used = lossUsedBy(rec, r.gain);
    const taxAvoided = avoidedBy(r.gain, used);
    if (!isDated && taxAvoided - costs < MIN_NET_SAVING) return;
    push({ kind: 'gift', fromId: giver.member.id, toId: rec.member.id, isin: h.isin, name: h.name, account: q.account, qty: r.qty, value, gain: r.gain, taxAvoided, costs, saving: taxAvoided - costs, ...approxOf(r),
      reasons: [...approxWhy(r), giver.year.room.incomeNeeded
        ? `No room is worked out for ${giver.member.name} ${giver.member.income == null ? 'until the income is added' : 'from the top tax slab'}; ${rec.member.name} has ${rupees(rec.roomAfterPlan)} unused`
        : `${giver.member.name} has no tax-free room left; ${rec.member.name} has ${rupees(rec.roomAfterPlan)} unused`, `A gift between these relatives is not taxed and is not added back to ${giver.member.name}'s income`, `It becomes ${rec.member.name}'s money for good`,
      ...(used.st || used.lt ? roomWords(rec, r.gain, used, '').filter((x) => x) : []), ...lossSavesNothing(used)] });
    usedQty.set(key, (usedQty.get(key) ?? 0) + r.qty);
    rec.roomAfterPlan -= r.used;
    bookLt(rec.member.id, h.isin, r.gain);
  };
  for (const [id] of [...dated].sort((a, b) => a[1].localeCompare(b[1]))) {
    const p = parseDated(id);
    if (p?.kind !== 'gift') continue;
    const [fromId, toId] = p.who.split('>');
    const giver = views.find((v) => v.member.id === fromId), rec = views.find((v) => v.member.id === toId);
    const h = giver?.holdings.find((x) => x.isin === p.isin);
    const q = giver && h ? queues(ledger, giver.member.id, p.isin).find((x) => x.account === p.account) : undefined;
    if (giver && rec && h && q) sizeGift(giver, h, q, rec);
  }

  // 1. Each member fills their own room from their own long-term lots, biggest gains first.
  for (const v of views) {
    const onHold = held.has(v.member.id);
    // On hold: exemption room only, never the bonus room below the basic exemption, which the readings can split.
    const startRoom = onHold ? Math.min(v.roomAfterPlan, v.plan.room.free) : v.roomAfterPlan;
    let room = startRoom;
    // Regular-plan lots inside the room switch to direct first: the same room also stops a fee.
    const switched = new Set<string>();
    type Q = { account: string; lots: Lot[] };
    const takenKey = (isin: string, account: string) => lotKey(v.member.id, isin, account);
    const trySwitch = (h: Holding, q: Q) => {
      const id = idFor('switch_direct', v.member.id, h.isin, q.account);
      const isDated = dated.has(id);
      if (onHold || made.has(id) || (room < MIN_GAIN && !isDated)) return;
      const sec = secs.get(h.isin)!;
      const r = harvestableQty(q.lots, sec, asOf, rules, room, usedQty.get(takenKey(h.isin, q.account)) ?? 0);
      if (isDated ? r.qty === 0 : r.gain < MIN_GAIN) return;
      const value = valueOf(sec, r.qty);
      const used = lossUsedBy(v, r.gain);
      const taxAvoided = avoidedBy(r.gain, used);
      const fee = feeSaved(sec, value);
      if (!isDated && taxAvoided + fee < MIN_NET_SAVING) return;
      pushSwitch(v.member, sec, q.account, r.qty, value, r.gain, 0, fee, taxAvoided, r.gain, 'now', undefined,
        [...roomWords(v, r.gain, used, `Uses ${rupees(r.gain)} of ${v.member.name}'s ${rupees(rules.ltcgExemption)} tax-free room, which lapses on 31 March`), ...lossSavesNothing(used)]);
      usedQty.set(takenKey(h.isin, q.account), (usedQty.get(takenKey(h.isin, q.account)) ?? 0) + r.qty);
      switched.add(`${h.isin}|${q.account}`);
      room -= r.used;
      bookLt(v.member.id, h.isin, r.gain);
    };
    const tryHarvest = (h: Holding, q: Q) => {
      const id = idFor('harvest_gain', v.member.id, h.isin, q.account);
      const isDated = dated.has(id);
      if (made.has(id) || switched.has(`${h.isin}|${q.account}`) || (room < MIN_GAIN && !isDated)) return;
      const sec = secs.get(h.isin)!;
      const r = harvestableQty(q.lots, sec, asOf, rules, room, usedQty.get(takenKey(h.isin, q.account)) ?? 0);
      if (isDated ? r.qty === 0 : r.gain < MIN_GAIN) return;
      const value = valueOf(sec, r.qty);
      const costs = roundTripCost(sec, value, rules);
      const used = lossUsedBy(v, r.gain);
      const taxAvoided = avoidedBy(r.gain, used);
      if (!isDated && taxAvoided - costs < MIN_NET_SAVING) return;
      if (onHold) {
        // Checked in every reading of the unknown sale, at the cushioned gain: a move never creates tax.
        const base = [...booked, ...plannedTaxed.filter((x) => x.memberId === v.member.id), ...(moveGains.get(v.member.id) ?? [])];
        const row: Realised = { memberId: v.member.id, isin: h.isin, account: '', buyDate: rules.start, sellDate: saleDay, qty: 0, proceeds: 0, cost: 0, gain: r.used, term: 'lt', taxType: 'equity' };
        if (extraTaxOf(v.member, base, [row], rules, v.business) > 0) return;
      }
      push({ kind: 'harvest_gain', memberId: v.member.id, isin: h.isin, name: h.name, account: q.account, qty: r.qty, value, gain: r.gain, taxAvoided, costs, saving: taxAvoided - costs, ...approxOf(r),
        reasons: [...roomWords(v, r.gain, used, `Uses ${rupees(r.gain)} of ${v.member.name}'s ${rupees(rules.ltcgExemption)} tax-free room for this year, which lapses on 31 March`), `Selling and buying back the next day resets the cost, so ${rupees(taxAvoided)} less tax when sold later`, ...lossSavesNothing(used), ...approxWhy(r),
          ...(onHold ? [`Sized as if a sale this year of unknown kind used ${v.member.name}'s room, so it stays tax-free whatever that sale was`] : [])] });
      usedQty.set(takenKey(h.isin, q.account), (usedQty.get(takenKey(h.isin, q.account)) ?? 0) + r.qty);
      room -= r.used;
      bookLt(v.member.id, h.isin, r.gain);
    };
    const regularQs = v.holdings
      .filter((h) => h.taxType === 'equity' && !noEquityMoves(h.isin) && h.price != null && isRegular(secs.get(h.isin)!) && !needSoon(v.member.id, h.isin))
      .flatMap((h) => queues(ledger, v.member.id, h.isin).map((q) => ({ h, q })));
    const harvestQs = v.holdings
      // Selling and buying back the next day needs a fund that can be bought again: not a close-ended or interval scheme.
      .filter((h) => h.taxType === 'equity' && !noEquityMoves(h.isin) && h.price != null && !isClosedScheme(secs.get(h.isin)!) && !needSoon(v.member.id, h.isin))
      .flatMap((h) => queues(ledger, v.member.id, h.isin).map((q) => ({ h, q })));
    // Dated moves first, whichever kind, in date order: they hold their room before any undated one.
    const datedPass = [
      ...regularQs.map((c) => ({ ...c, kind: 'switch_direct' as const })),
      ...harvestQs.map((c) => ({ ...c, kind: 'harvest_gain' as const })),
    ].map((c) => ({ ...c, date: dated.get(idFor(c.kind, v.member.id, c.h.isin, c.q.account)) })).filter((c) => c.date)
      .sort((a, b) => a.date!.localeCompare(b.date!));
    for (const c of datedPass) (c.kind === 'switch_direct' ? trySwitch : tryHarvest)(c.h, c.q);
    const biggest = (kind: 'switch_direct' | 'harvest_gain', list: Array<{ h: Holding; q: Q }>) => list
      .filter((c) => !dated.has(idFor(kind, v.member.id, c.h.isin, c.q.account)))
      .map((c) => ({ ...c, gain: harvestableQty(c.q.lots, secs.get(c.h.isin)!, asOf, rules, room, usedQty.get(takenKey(c.h.isin, c.q.account)) ?? 0).gain }))
      .sort((x, y) => y.gain - x.gain);
    for (const c of biggest('switch_direct', regularQs)) trySwitch(c.h, c.q);
    for (const c of biggest('harvest_gain', harvestQs)) tryHarvest(c.h, c.q);

    // Regular-plan units beyond the room: switch now (paying tax), wait, or next tax year.
    const slabNow = (slabRate(v.member, rules) ?? 0.3) * (1 + rules.cess);
    const vague = incomeTooVagueForRoom(v.member, rules);
    for (const h of onHold ? [] : v.holdings) {
      const sec = secs.get(h.isin)!;
      if (h.price == null || !isRegular(sec) || needSoon(v.member.id, h.isin) || (sec.taxType !== 'equity' && sec.taxType !== 'slab') || noEquityMoves(h.isin)) continue;
      for (const { account, lots } of queues(ledger, v.member.id, h.isin)) {
        if (switched.has(`${h.isin}|${account}`)) continue;
        const swId = idFor('switch_direct', v.member.id, h.isin, account);
        const isDatedSw = dated.has(swId);
        let skip = usedQty.get(lotKey(v.member.id, h.isin, account)) ?? 0;
        let qty = 0, gain = 0, allLt = true, longTermOn = '', newest = '';
        const rows: Realised[] = [];
        // Equity: the leading long-term run decides (newer short-term lots wait their turn); only with none is it a wait.
        let ltRun = false;
        for (const lot of lots) {
          // Answered lots (#180) feed gain harvests and gifts only.
          if (!isCertain(lot, sec, rules) || lot.answered) break;
          if (skip >= lot.qty) { skip -= lot.qty; continue; }
          ltRun = isLongTerm(lot.date, asOf, rules.longTermMonths);
          break;
        }
        skip = usedQty.get(lotKey(v.member.id, h.isin, account)) ?? 0;
        for (const lot of lots) {
          let avail = lot.qty;
          if (skip > 0) { const t = Math.min(avail, skip); avail -= t; skip -= t; if (avail === 0) continue; }
          // Answered lots (#180) feed gain harvests and gifts only.
          if (!isCertain(lot, sec, rules) || lot.answered) break;
          if (sec.taxType === 'equity' && ltRun && !isLongTerm(lot.date, asOf, rules.longTermMonths)) break;
          const view = { date: lot.date, qty: avail, cost: avail === lot.qty ? lot.cost : prorate(lot.cost, avail, lot.qty) };
          const row = previewSale([{ ...lot, qty: avail, cost: view.cost }], avail, sec, saleDay, rules);
          rows.push(...row);
          qty += avail;
          gain += row.reduce((a, r) => a + r.gain, 0);
          if (!isLongTerm(lot.date, asOf, rules.longTermMonths)) { allLt = false; const on = longTermFrom(lot.date, rules.longTermMonths); if (on > longTermOn) longTermOn = on; }
          if (lot.date > newest) newest = lot.date;
        }
        if (qty === 0) continue;
        const equity = sec.taxType === 'equity';
        const loadFree = newest ? addMonths(newest, 12) : asOf;
        const under12m = equity && asOf < loadFree;
        const value = valueOf(sec, qty);
        const gap = terGapFor(sec.category, sec.name);
        if (gap <= 0.1) continue;
        // Tax now is exact: what selling these lots adds on top of booked, planned and this member's earlier moves, so a slab
        // gain that eats the nil band a harvest relied on carries that harvest's tax too.
        const taxNow = Math.max(0, summaryWith(v, rows).tax - summaryWith(v, []).tax);
        const d = switchDecision({
          value, gain, term: allLt ? 'lt' : 'st', monthsToLongTerm: allLt ? 0 : Math.ceil(daysBetween(asOf, longTermOn) / 30.4375),
          equityUnitsUnder12m: under12m, taxType: sec.taxType, freeRoom: room, slabRate: slabNow, gap, taxNow,
        });
        // A picked day belongs to a tax-free switch: one that would now cost tax shows "No room left" instead (final pass).
        if (isDatedSw && !(d.when === 'now' && d.taxNow === 0)) continue;
        // Income too vague to size tax by (not entered, or the open top slab read at its lower edge, missing the surcharge):
        // no switch that books a gain, even one priced at ₹0 inside the ₹1.25 L exemption, since near ₹12 L or ₹50 L that
        // gain still costs tax; nor one that pays tax on a net loss (an old lot's long-term loss can't offset a newer lot's
        // slab gain). The plan asks for the income as amounts instead (#199, founder 6 Dec 2026).
        if (vague && d.when !== 'wait' && (gain > 0 || d.taxNow > 0)) continue;
        const fee = feeSaved(sec, value);
        const inRoom = d.when === 'now' && equity && allLt ? Math.max(0, Math.min(gain, room)) : 0;
        const taxAvoided = inRoom > 0 ? avoidedBy(inRoom, lossUsedBy(v, inRoom)) : 0;
        if (taxAvoided + fee < MIN_NET_SAVING && !isDatedSw) continue;
        const until = d.when === 'wait' ? (under12m && loadFree > longTermOn ? loadFree : longTermOn) : undefined;
        const why = d.when === 'now'
          ? (d.taxNow > 0 ? [`Tax now: ${rupees(d.taxNow)}`]
            : gain < 0 ? ['No tax: these units are at a loss']
            : gain === 0 ? ['No tax: these units have no gain']
            : equity ? [`Uses ${rupees(gain)} of ${v.member.name}'s tax-free room`]
              : [`No tax now: ${v.member.name}'s income is below the taxable limit`])
          : d.when === 'wait'
            ? [`Waiting until ${plainDate(until!)} avoids short-term tax and an exit load`]
            : [`Better done next tax year, inside the new tax-free room, than paying ${rupees(d.taxNow)} of tax now`];
        pushSwitch(v.member, sec, account, qty, value, gain, d.when === 'now' ? d.taxNow : 0, fee, taxAvoided, inRoom, d.when, until, [...why, ...giftWhy(rows.find((x) => x.gift)?.gift?.fromId)]);
        if (d.when === 'now') {
          const rowsOf = moveGains.get(v.member.id) ?? [];
          rowsOf.push(...rows);
          moveGains.set(v.member.id, rowsOf);
          usedQty.set(lotKey(v.member.id, h.isin, account), (usedQty.get(lotKey(v.member.id, h.isin, account)) ?? 0) + qty);
          const after = summaryWith(v, []);
          room = Math.min(room - inRoom, freeRoom(after));
        }
      }
    }
    v.roomAfterPlan = onHold ? v.roomAfterPlan - (startRoom - room) : room;
  }

  // 2. Gifts of listed shares from members with gains left over to members with room left over.
  for (const giver of views) {
    for (const h of giver.holdings) {
      for (const q of queues(ledger, giver.member.id, h.isin)) {
        for (const rec of [...views].sort((a, b) => b.roomAfterPlan - a.roomAfterPlan)) sizeGift(giver, h, q, rec);
      }
    }
  }

  // Loss moves done this year, by member: what they saved still counts toward the cutoff for the member's other loss
  // moves (#147). A move recorded done but still in the plan is counted there instead, not twice.
  const doneLosses = [...doneStatus(state.recommendations ?? [])].flatMap(([id, { record: { move: m } }]) =>
    m?.kind === 'harvest_loss' && id.startsWith(`${rules.label}|`) ? [{ id, memberId: m.memberId, saving: Math.max(0, m.saving ?? 0) }] : []);
  // 3. Loss harvesting against tax already due this year, and 4. wait alerts. Known-data lots only.
  for (const v of views) {
    if (held.has(v.member.id)) continue;
    // Loss rows of the moves kept so far: each loss move is sized on top of them, through the one tax function (#189).
    const keptLossRows: Realised[] = [];
    // With income not entered, tax assumes a top income: a slab-taxed gain may really sit under the rebate, and the
    // surcharge may not apply, so a loss is priced against neither (#189). Gains keep their own special rates.
    const incomeKnown = normalIncomeOf(v.member, rules, rules.end) != null;
    const keep = (r: Realised) => incomeKnown || r.gain < 0 || r.taxType === 'exempt' || r.taxType === 'equity' || (r.taxType === 'other_lt' && r.term === 'lt');
    // The open top slab is taxed like an income not entered (#205), but its slab gains are surely at 30%: only the
    // surcharge, which it may not reach, is left out of a loss's price.
    const lossRules: TaxRules = incomeKnown && !incomeTooVagueForRoom(v.member, rules) ? rules : { ...rules, surcharge: { ...rules.surcharge, bands: rules.surcharge.bands.map((b) => ({ ...b, rate: 0 })) } };
    // The member's booked, planned and move rows don't change in this step: summed once, so each of the many calls
    // while sizing loss lots doesn't walk every sale again (#198). `compactRows` gives the same year.
    const fixedRows = compactRows(v.member, [...booked, ...plannedTaxed, ...(moveGains.get(v.member.id) ?? [])].filter(keep), lossRules);
    const lossSummary = (rows: Realised[], stacked = true) =>
      summariseYear(v.member, [...fixedRows, ...(stacked ? keptLossRows : []), ...rows].filter(keep), lossRules, v.business);
    let before: YearSummary | null = null, alone0: YearSummary | null = null;
    const waits: Array<{ move: Extract<Move, { kind: 'wait' }>; front: Lot; sec: Security }> = [];
    const items = v.holdings
      .filter((h) => h.taxType === 'equity' && !noEquityMoves(h.isin) && h.price != null)
      .flatMap((h) => queues(ledger, v.member.id, h.isin).map((q) => ({ h, ...q })))
      .sort((a, b) => dateCmp(dated.get(idFor('harvest_loss', v.member.id, a.h.isin, a.account)), dated.get(idFor('harvest_loss', v.member.id, b.h.isin, b.account))));
    // Loss moves are sized holding by holding, sharing the tax due, then kept or dropped together: the cutoff applies to
    // the member's undated loss moves added up (#147), so two small losses that clear it together both show. Each one
    // must still save more than it costs; one that doesn't gives its share of the tax due back to the next.
    const losses: Array<{ draft: MoveDraft; isDated: boolean }> = [];
    for (const { h, account, lots } of items) {
      const sec = secs.get(h.isin)!;
      const isDated = dated.has(idFor('harvest_loss', v.member.id, h.isin, account));
      // Units already used by a harvest, switch or gift are not sold again.
      const rest = remainingLots(lots, usedQty.get(lotKey(v.member.id, h.isin, account)) ?? 0);
      // The known loss lots at the front of the queue, sold first-in-first-out.
      const front: Lot[] = [];
      for (const l of rest) {
        if (!isCertain(l, sec, rules) || l.answered || isLocked(l, sec, asOf) || lotGain(l, l.qty, sec, rules) >= 0) break;
        front.push(l);
      }
      if (!front.length) continue;
      before ??= lossSummary([]);
      if (before.tax > 0) {
        const maxQty = front.reduce((a, l) => a + l.qty, 0);
        const rowsFor = (n: number) => previewSale(front, Math.min(n * unitStep(sec), maxQty), sec, saleDay, rules);
        const steps = Math.ceil(maxQty / unitStep(sec));
        // The fewest units that save all the tax these lots can save: tax never rises as the loss grows, so a binary search works.
        const best = lossSummary(rowsFor(steps)).tax;
        let lo = 0, hi = best < before.tax ? steps : 0;
        while (lo < hi) {
          const mid = Math.floor((lo + hi) / 2);
          if (lossSummary(rowsFor(mid)).tax === best) hi = mid; else lo = mid + 1;
        }
        const rows = lo ? rowsFor(lo) : [];
        const after = lossSummary(rows);
        const qty = rows.reduce((a, r) => a + r.qty, 0);
        // The loss set against gains: what the sale books less what it adds to the loss carried forward.
        const cf = (s: YearSummary) => s.lossCarriedForward.st + s.lossCarriedForward.lt;
        const lossTotal = -rows.reduce((a, r) => a + r.gain, 0) - (cf(after) - cf(before));
        const term: Term = rows.at(-1)?.term ?? 'st';
        // Priced at the lower of its saving on top of the moves kept before it and its saving done alone: near the ₹12 L
        // line a loss can save far more once another has been booked, and the family may do only this one.
        alone0 ??= lossSummary([], false);
        const saved = Math.min(before.tax - after.tax, alone0.tax - lossSummary(rows, false).tax);
        let kept = false;
        if (lossTotal >= MIN_GAIN || (isDated && qty > 0)) {
          const value = valueOf(sec, qty);
          // A close-ended or interval scheme can't be bought back: the move is the sale alone.
          const closed = isClosedScheme(sec);
          // Money needed within 12 months isn't bought back: bought-back units would be short-term when it is cashed out.
          const soon = needSoon(v.member.id, h.isin);
          // An unlisted fund may charge an exit load (an interval fund in its redemption period, an open-ended one sold early). The
          // app has no load schedules, so the cost leaves it out and the card says to check it (#115).
          const exitLoad = !sec.listed;
          const costs = closed || soon ? saleCost(value, rules) : roundTripCost(sec, value, rules);
          const taxAvoided = Math.round(saved);
          if (taxAvoided - costs > 0 || isDated) {
            kept = true;
            losses.push({ isDated, draft: { kind: 'harvest_loss', memberId: v.member.id, isin: h.isin, name: h.name, account, qty, value, loss: lossTotal, term, taxAvoided, costs, saving: taxAvoided - costs, ...(closed ? { closedScheme: true as const } : {}), ...(soon ? { needSoon: true as const } : {}),
              ...(exitLoad ? { exitLoadCheck: true as const } : {}),
              reasons: [
                `Books a ${rupees(lossTotal)} loss against gains ${nameOf(v.member.id)} is already paying tax on this year`,
                ...giftWhy(rows.find((x) => x.gift)?.gift?.fromId),
                ...(exitLoad ? ['Check the exit load in your fund statement before selling'] : []),
              ] } });
          }
        }
        if (kept) { keptLossRows.push(...rows); before = null; }
      }
    }
    // Dated moves always show; the undated ones only when the member's loss moves clear the cutoff together. The group
    // counts the dated ones and the ones already done this year, so picking a day for one, or doing it, never makes
    // the rest disappear.
    const inPlan = new Set(losses.map((l) => moveId(l.draft, rules)));
    const groupSaving = losses.reduce((a, l) => a + Math.max(0, l.draft.saving), 0)
      + doneLosses.reduce((a, d) => a + (d.memberId === v.member.id && !inPlan.has(d.id) ? d.saving : 0), 0);
    for (const l of losses) if (l.isDated || groupSaving >= MIN_NET_SAVING) push(l.draft);

    for (const { h, account, lots } of items) {
      const sec = secs.get(h.isin)!;
      const rest = remainingLots(lots, usedQty.get(lotKey(v.member.id, h.isin, account)) ?? 0);

      const front = rest[0];
      if (switchWaits.has(`${v.member.id}|${h.isin}|${account}`)) continue;
      if (!front || !isCertain(front, sec, rules) || isLongTerm(front.date, asOf, rules.longTermMonths)) continue;
      const gain = lotGain(front, front.qty, sec, rules);
      const until = longTermFrom(front.date, rules.longTermMonths);
      // Units still locked (ELSS) on the day they turn long-term can't be sold then either: waiting is not a move.
      if (isLocked(front, sec, until)) continue;
      const days = daysBetween(asOf, until);
      if (gain >= MIN_GAIN && days > 0 && days <= WAIT_WINDOW_DAYS) {
        const taxAvoided = Math.round(gain * (ST - LT));
        push({ kind: 'wait', memberId: v.member.id, isin: h.isin, name: h.name, account, qty: front.qty, value: valueOf(sec, front.qty), gain, until, days, taxAvoided, costs: 0, saving: taxAvoided,
          reasons: [`Turns long-term on ${plainDate(until)}: taxed at 12.5% instead of 20% if sold after that`, ...giftWhy(front.gift?.fromId)] });
        // A sale-and-buy-back needs a fund that can be bought again and money not needed soon, as for a harvest.
        if (until < rules.end && !isClosedScheme(sec) && !needSoon(v.member.id, h.isin)) waits.push({ move: moves.at(-1) as Extract<Move, { kind: 'wait' }>, front, sec });
      }
    }

    // Once a wait's lot turns long-term it could be harvested inside the room the plan leaves. Earliest first, so the
    // cards never promise more room than is left; the room is sized as for a harvest (an approx lot with the cushion).
    // A switch to direct waiting to turn long-term (equity, before 31 March) will switch inside the room on its date, so
    // it claims its gain first when its date is earlier, with the cushion, since its lots may be at average cost.
    const switchClaims = moves.filter((m): m is Extract<Move, { kind: 'switch_direct' }> => m.kind === 'switch_direct' && m.memberId === v.member.id
      && m.when === 'wait' && !!m.until && m.until < rules.end && m.gain > 0 && secs.get(m.isin)?.taxType === 'equity');
    const claims = [
      ...waits.map((w) => ({ until: w.move.until, w })),
      ...switchClaims.map((m) => ({ until: m.until!, gain: Math.round(m.gain * (1 + APPROX_MARGIN)) })),
    ].sort((a, b) => a.until.localeCompare(b.until) || ('w' in a ? 1 : 0) - ('w' in b ? 1 : 0));
    let left = v.roomAfterPlan;
    for (const c of claims) {
      if (!('w' in c)) { left = Math.max(0, left - c.gain); continue; }
      const { move, front, sec } = c.w;
      if (left < MIN_GAIN) continue;
      const r = harvestableQty([front], sec, move.until, rules, left, 0);
      if (r.gain < MIN_GAIN) continue;
      move.harvestRoom = r.gain;
      move.harvestQty = r.qty;
      move.reasons.push(r.gain === move.gain
        ? `After ${plainDate(move.until)} this gain can be made tax-free inside ${v.member.name}'s room before 31 March, by selling and buying back`
        : `After ${plainDate(move.until)}, ${rupees(r.gain)} of this gain can be made tax-free inside ${v.member.name}'s room before 31 March, by selling and buying back`);
      left -= r.used;
    }
  }

  // A dated move with no room or units left still shows, with nothing to do. One matching no holding is dropped.
  for (const [id] of [...dated].sort((a, b) => a[1].localeCompare(b[1]))) {
    const p = parseDated(id);
    if (!p || made.has(id)) continue;
    const [first, toId] = p.kind === 'gift' ? p.who.split('>') : [p.who, undefined];
    const h = views.find((v) => v.member.id === first)?.holdings.find((x) => x.isin === p.isin && x.accounts.includes(p.account));
    if (!h || (p.kind === 'gift' && !views.some((v) => v.member.id === toId))) continue;
    const fromHuf = p.kind === 'gift' && views.find((v) => v.member.id === first)?.member.type === 'huf';
    const onHold = held.has(first!) || (!!toId && held.has(toId));
    const base = { isin: p.isin, name: h.name, account: p.account, qty: 0, value: 0, taxAvoided: 0, costs: 0, saving: 0, reasons: [onHold ? 'On hold until we know what kind of holding a sale this year was'
      : p.kind === 'harvest_loss' ? 'Nothing left to do for this move'
      : fromHuf ? 'Gifts from an HUF to a member are not suggested until a CA confirms they are allowed, so this move no longer applies'
      : isClosedScheme(secs.get(p.isin) ?? { name: h.name }) ? 'This is a close-ended or interval scheme: it cannot be bought back, so this move no longer applies'
      : 'No room left for this move'], noRoom: true };
    if (p.kind === 'gift') push({ ...base, kind: 'gift', fromId: first!, toId: toId!, gain: 0 });
    else if (p.kind === 'harvest_loss') push({ ...base, kind: 'harvest_loss', memberId: first!, loss: 0, term: 'st', ...(isClosedScheme(secs.get(p.isin) ?? { name: h.name }) ? { closedScheme: true as const } : {}) });
    else if (p.kind === 'switch_direct') push({ ...base, kind: 'switch_direct', memberId: first!, gain: 0, tax: 0, feeSavedPerYear: 0, taxFreeGain: 0, when: 'now' });
    else push({ ...base, kind: 'harvest_gain', memberId: first!, gain: 0 });
  }

  // Old-data marks: only labels on the moves; sizes, ids and totals are untouched.
  const evidence = newestEvidence(state);
  const roomEvidence = newestRoomEvidence(state);
  const oldFor = (memberId: string, account?: string) => {
    const d = evidence.get(accountKey(memberId, account));
    return d && isOld(d, asOf) ? d : undefined;
  };
  const oldestOldOf = (memberId: string) => {
    let oldest: ISODate | undefined;
    // An account's room date: its room evidence, or its holdings date when it has none (a holdings file never clears it).
    for (const [k, held] of evidence) {
      if (!k.startsWith(`${memberId}|`)) continue;
      const d = roomEvidence.get(k) ?? held;
      if (isOld(d, asOf) && (!oldest || d < oldest)) oldest = d;
    }
    return oldest;
  };
  const marked: Move[] = moves.map((m) => {
    if (m.noRoom) return m;
    // A wait on old data, or for a member whose room may be smaller, promises no room (#149).
    if (m.kind === 'wait' && m.harvestRoom != null && (oldFor(m.memberId, m.account) || oldestOldOf(m.memberId))) {
      const { harvestRoom: _, harvestQty: __, ...rest } = m;
      m = { ...rest, reasons: m.reasons.slice(0, 1) };
    }
    const oldData = oldFor(giverOf(m), m.account);
    const usesRoom = m.kind === 'harvest_gain' || m.kind === 'gift' || (m.kind === 'switch_direct' && m.taxFreeGain > 0);
    const roomMayBeSmaller = usesRoom ? oldestOldOf(receiverOf(m)) : undefined;
    return { ...m, ...(oldData ? { oldData } : {}), ...(roomMayBeSmaller ? { roomMayBeSmaller } : {}) };
  });
  const oldAccounts: FamilyView['oldAccounts'] = [];
  for (const v of views) {
    const seen = new Set<string>();
    const mine: FamilyView['oldAccounts'] = [];
    for (const h of v.holdings) for (const account of h.accounts) {
      const k = accountKey(v.member.id, account);
      const d = evidence.get(k);
      if (!d || !isOld(d, asOf) || seen.has(k)) continue;
      seen.add(k);
      mine.push({ memberId: v.member.id, account, newest: d });
    }
    oldAccounts.push(...mine.sort((a, b) => a.account.localeCompare(b.account)));
  }
  moves.splice(0, moves.length, ...marked);
  const oldRoom: FamilyView['oldRoom'] = [];
  for (const m of moves) {
    const memberId = receiverOf(m);
    if (!m.noRoom && m.roomMayBeSmaller && !oldRoom.some((o) => o.memberId === memberId)) oldRoom.push({ memberId, since: m.roomMayBeSmaller });
  }

  const undatedSwitches: UndatedSwitch[] = [];
  for (const v of views) {
    // Income too vague to size the tax both ways by: the plan asks for it instead (#199).
    if (held.has(v.member.id) || incomeTooVagueForRoom(v.member, rules)) continue;
    for (const h of v.holdings) {
      const sec = secs.get(h.isin)!;
      if (h.price == null || sec.taxType !== 'equity' || noEquityMoves(h.isin) || !isRegular(sec) || needSoon(v.member.id, h.isin) || terGapFor(sec.category, sec.name) <= 0.1) continue;
      for (const { account, lots } of queues(ledger, v.member.id, h.isin)) {
        // From the first guessed lot on: the switch moves stop there (first in, first out sells it first), so dated
        // units behind it get no move either and belong on the card.
        const first = lots.findIndex((l) => l.estimated);
        const guessed = first < 0 ? [] : lots.slice(first);
        const qty = guessed.reduce((a, l) => a + l.qty, 0);
        // Tax on a clubbed gift is the giver's, so this member's figures would be wrong (#31).
        if (qty === 0 || guessed.some((l) => l.gift?.clubbedTo || l.giftUnsure)) continue;
        const value = valueOf(sec, qty);
        const fee = feeSaved(sec, value);
        if (fee < MIN_NET_SAVING) continue;
        // One row per lot, through the one tax function: on top of booked, planned and this member's moves, after the
        // tax-free room they leave, with the rebate and the ₹12 L line counted. Dated lots keep their real term; only
        // the guessed ones are taken both ways, so a loss in one term never hides a gain in the other. Each card is
        // worked out on its own.
        const rowsAs = (guess: 'lt' | 'st') => guessed.map((l) => {
          const proceeds = valueOf(sec, l.qty);
          const gain = lotGain(l, l.qty, sec, rules);
          const term = l.estimated ? guess : isLongTerm(l.date, saleDay, rules.longTermMonths) ? 'lt' as const : 'st' as const;
          return { memberId: v.member.id, isin: h.isin, account, buyDate: l.date, sellDate: saleDay, qty: l.qty, proceeds, cost: proceeds - gain, gain, term, taxType: 'equity' as const };
        });
        const gain = rowsAs('lt').reduce((a, r) => a + r.gain, 0);
        const base = summaryWith(v, []).tax;
        const taxAs = (guess: 'lt' | 'st') => Math.max(0, summaryWith(v, rowsAs(guess)).tax - base);
        undatedSwitches.push({
          memberId: v.member.id, isin: h.isin, name: h.name, account, qty, value, gain, feeSavedPerYear: fee,
          taxIfLongTerm: taxAs('lt'), taxIfShortTerm: taxAs('st'), atGain: rowsAs('lt').some((r) => r.gain > 0),
          ...(() => { const t = twinOf(sec); return t.toIsin ? t : {}; })(),
        });
      }
    }
  }

  const sum = (f: (v: MemberView) => number) => views.reduce((a, v) => a + f(v), 0);
  const later = moves.filter(isLaterBenefit);
  const now = moves.filter((m) => !isLaterBenefit(m));
  // A Tax P&L sale that is or may be a gift is not a tradebook sale gone missing.
  const isGift = (t: Txn) => isTaxPnlSource(t.source) && [...gifts.open, ...gifts.used]
    .some((g) => g.booked && g.fromId === t.memberId && g.isin === t.isin && g.date === t.date && normAccount(g.fromAccount) === normAccount(t.account));
  return {
    asOf, rules, members: views, moves, ledger, brokerAdjustments, holdingsNotes, gifts, oldAccounts, oldRoom, undatedSwitches, heldMembers: [...held], positions: countingPositions(state.positions ?? [], undefined, state.txns), tradebookFrom, tradebookAgain: tradebookSalesMissing(state.txns.filter((t) => !isGift(t))), booked, plannedRealised, securities: secs,
    totals: {
      freeRoom: sum((v) => v.plan.room.free),
      bonusFree: sum((v) => v.plan.bonus.free),
      limit: sum((v) => v.plan.room.limit),
      taxBooked: sum((v) => v.year.tax),
      plannedGain: sum((v) => v.planned.gain),
      taxFreeGains: moves.reduce((a, m) => a + taxFreeGainOf(m), 0),
      laterSaving: later.reduce((a, m) => a + m.saving, 0) + moves.reduce((a, m) => a + (m.kind === 'switch_direct' ? m.taxAvoided : 0), 0),
      nowSaving: now.filter((m) => m.kind !== 'switch_direct').reduce((a, m) => a + m.saving, 0),
      costs: moves.reduce((a, m) => a + m.costs, 0),
      uncertainLots: sum((v) => v.holdings.reduce((a, h) => a + h.uncertainLots, 0)),
    },
  };
}

export interface SaleResult {
  qty: Qty;
  proceeds: Paise;
  gain: Paise;
  stGain: Paise;
  ltGain: Paise;
  extraTax: Paise;
  roomUsed: Paise;
  available: Qty;
  /** Gain from units whose buy date is unknown: counted long-term for room, taxed the higher way in `extraTax`. */
  unknownTermGain: Paise;
  /** The members the sale is taxed under: not the holder for a clubbed gift (`taxedRows`). `extraTax` and `roomUsed` add them up. */
  taxedInIds: string[];
}

/**
 * Tax a member would add by selling `qty` units now, on top of what they have booked and planned this year. With several
 * accounts, units come from the account holding the oldest lot first, oldest-first within each account.
 */
export function simulateSale(fam: FamilyView, memberId: string, isin: string, qty: Qty, asOf: ISODate, rules: TaxRules): SaleResult {
  const sec = fam.securities.get(isin)!;
  const available = queues(fam.ledger, memberId, isin).reduce((a, q) => a + q.lots.reduce((b, l) => b + l.qty, 0), 0);
  const sold = sellAcrossAccounts(fam.ledger, memberId, sec, Math.min(qty, available), asOf, rules, false);
  const planned = fam.plannedRealised.flatMap(taxedRows), taxed = sold.flatMap(taxedRows);
  const taxedInIds = [...new Set(taxed.map((r) => r.memberId))];
  const each = (f: (m: MemberView, base: Realised[], rows: Realised[]) => Paise) => taxedInIds.reduce((a, id) => {
    const v = fam.members.find((m) => m.member.id === id);
    return v ? a + f(v, [...fam.booked, ...planned.filter((r) => r.memberId === id)], taxed.filter((r) => r.memberId === id)) : a;
  }, 0);
  const s = (t: Term) => sold.filter((r) => r.term === t).reduce((a, r) => a + r.gain, 0);
  return {
    qty: Math.min(qty, available), available,
    proceeds: sold.reduce((a, r) => a + r.proceeds, 0),
    gain: sold.reduce((a, r) => a + r.gain, 0),
    stGain: s('st'), ltGain: s('lt'),
    unknownTermGain: sold.filter((r) => r.termUnknown).reduce((a, r) => a + r.gain, 0),
    // Room as the rows are given; tax the higher way for units whose term is unknown (`previewTax`).
    extraTax: each((v, base, rows) => previewTax(v.member, base, rows, fam.securities, rules, v.business)),
    roomUsed: each((v, base, rows) => extraRoomOf(v.member, base, rows, rules, v.business)),
    taxedInIds,
  };
}
