/** Money is always integer paise. Quantities are integer units scaled by QTY_SCALE. Dates are ISO `YYYY-MM-DD`. */
export type Paise = number;
export type Qty = number;
export type ISODate = string;

export const QTY_SCALE = 10_000;

/**
 * How a holding's gains are taxed (Income-tax Act 2025): `equity` 20% short / 12.5% long above ₹1.25 L (s.196, s.198);
 * `slab` at the member's slab rate, e.g. debt and conservative hybrid funds (s.76); `other_lt` slab short-term and
 * 12.5% long-term with no exemption, e.g. gold, international and balanced hybrid funds; `interest` taxed yearly at
 * slab; `exempt` not taxed; `check` not yet known (shown in the slab line, taxed the highest way it could be, and its member gets only exemption-room harvests: `typeReadings`).
 */
export type TaxType = 'equity' | 'slab' | 'other_lt' | 'interest' | 'exempt' | 'check';

export type Relation =
  | 'self'
  | 'spouse'
  | 'parent'
  | 'grandparent'
  | 'child_adult'
  | 'child_minor'
  | 'sibling'
  | 'daughter_in_law'
  | 'other';

export type IncomeKind = 'salary' | 'pension' | 'interest' | 'rent' | 'business' | 'other';

/** One yearly income stream before deductions. `band` is set when the person gave a slab, not a figure. */
export interface IncomeSource { kind: IncomeKind; amount: Paise; from: 'ais' | 'manual' | 'band'; band?: string; asOf?: ISODate }

export interface Member {
  id: string;
  name: string;
  /** Absent means a person. */
  type?: 'person' | 'huf';
  /** Relation to the manager, for display. Tax rules use the links below, which work for any pair of members. */
  relation: Relation;
  /** Used when `dob` is missing. */
  age: number;
  dob?: ISODate;
  /** Resident in India (default). Non-residents get no basic-exemption room against special-rate gains. */
  resident?: boolean;
  regime: 'new' | 'old';
  spouseId?: string;
  parentIds?: string[];
  /** The links in `spouseId` and `parentIds` that were filled in from "Relation to you" (see links.ts), not set by hand. */
  autoLinks?: { spouseId?: string; parentIds?: string[] };
  /** Set when links were changed by hand on the member form: auto-linking then leaves this member's own links alone. */
  linksByHand?: boolean;
  /** For an HUF: the members (coparceners) whose gifts to it are clubbed back (s.99(3)). */
  hufMemberIds?: string[];
  /** Income other than capital gains this tax year. Undefined = not entered (no basic-exemption room assumed); [] = none. */
  income?: IncomeSource[];
  /** Old regime only: total of deductions such as 80C and 80D, as one figure. */
  deductions?: Paise;
  /** The manager's record that this adult agreed to being managed in the app. */
  consent?: { agreedAt: ISODate; recordedBy: string };
  /** Never the full PAN. */
  panLast4?: string;
  /** Losses brought forward into the tax year `year` (its label, e.g. 'FY 2026-27'); used only in that year (#182). */
  carriedLoss?: { st: Paise; lt: Paise; year?: string };
  /**
   * Trading income for this tax year, from the broker's tax P&L. Intraday (speculative) is also detected from
   * tradebooks; a figure entered here replaces the detected one. Used only in the tax year `year` (#182).
   */
  business?: { intraday?: Paise; fno?: Paise; fnoTurnover?: Paise; year?: string };
  /**
   * The family answered "Nothing to import" for this member (no demat account or funds, often a gift receiver). Read
   * only by the import guide and `planGaps` (ui/plan.ts), and only while the member has no account; the engine never does.
   */
  noFiles?: true;
}

/** Delivery shares bought and sold on the same day in the same account: speculative business income. */
export interface IntradayTrade {
  memberId: string;
  isin: string;
  account: string;
  date: ISODate;
  qty: Qty;
  pnl: Paise;
}

export interface Security {
  isin: string;
  name: string;
  taxType: TaxType;
  /** Traded on an exchange (shares, ETFs): decides holding period for `other_lt` and dealing costs. */
  listed: boolean;
  /** Where the tax type came from: the ISIN (a share), AMFI's category, the repo override list, or the user. */
  taxTypeSource?: 'share' | 'amfi' | 'override' | 'user';
  /** Worked out on every compute, never saved: the AMFI type came from a name word (`Classification.byName`). */
  taxTypeByName?: true;
  /** Worked out on every compute, never saved: a suggested type for a fund still `check`, applied only when the family confirms it (#91). */
  suggested?: { taxType: 'other_lt'; why: 'fof' | 'overseas' };
  /** Worked out on every compute, never saved: the curated entry's type, set only when the family's own pick differs from it (#91). */
  curated?: { taxType: Exclude<TaxType, 'check'>; read: string; doc: 'SID' | 'KIM' | 'SAI' | 'Factsheet' };
  /** SEBI category heading from AMFI, e.g. "Hybrid Scheme - Conservative Hybrid Fund". */
  category?: string;
  plan?: 'direct' | 'regular';
  /** A close-ended or interval scheme (AMFI's heading, set on each compute): its units cannot be bought on any day. */
  closedEnded?: boolean;
  option?: 'growth' | 'idcw';
  /** Distributor (ARN) code from the CAS, for regular plans. */
  distributor?: string;
  /** Latest price per whole unit. */
  price?: Paise;
  priceDate?: ISODate;
  /** Fair market value per unit on 31 Jan 2018, for grandfathering. */
  fmv2018?: Paise;
  /** Other names this security appears under in imported files (tickers), for matching. */
  symbols?: string[];
}

export interface Txn {
  id: string;
  memberId: string;
  isin: string;
  date: ISODate;
  side: 'buy' | 'sell';
  qty: Qty;
  /** Total consideration for the whole quantity, in paise. */
  amount: Paise;
  /** Where it came from, e.g. "Zerodha tradebook". */
  source: string;
  /** Demat account or MF folio. First-in-first-out matching happens within one account. */
  account?: string;
  /** Date or cost was guessed (holdings with no trade history). Never used for suggested moves. */
  estimated?: boolean;
  /** Long-term for sure, but the date is before the history and the cost is the broker's average (openingLots.ts). */
  approx?: boolean;
  /** An `approx` lot that is long-term only because the family answered when it was bought (`TermAnswer.held`). */
  answered?: true;
  /**
   * On a sell: the units left the account (a transfer, gift or buyback the history doesn't show), found by comparing
   * the newest holdings file with the history (openingLots.ts). Not a sale: no gain, no warning, never intraday.
   */
  left?: true;
  /**
   * A buyback exit from a broker Tax P&L (both legs). A tender never shows in a tradebook, so its sale is kept in an
   * account with tradebooks, where other Tax P&L exits are dropped (openingLots.ts).
   */
  buyback?: true;
  /** On a sell: the lots it takes go to the gift with this id (#31). With `left` nothing is booked; else the sale stays booked. */
  giftOut?: string;
  /** On a buy: units a relative gave (#31). The ledger gives them the giver's lots; `amount` is only what the broker shows. */
  giftIn?: GiftMark;
}

/** Marks units that came as a gift within the family (#31). */
export interface GiftMark {
  id: string; fromId: string; on: ISODate;
  /** Whose income a gain on them is, when the gift is clubbed back (`taxedRows`): no move is made on them. */
  clubbedTo?: string;
  /** Clubbed only if the receiver is a son's wife, which the family's details don't say. */
  clubbedMaybe?: true;
  /** Clubbed only on sales before this day, the receiver's 18th birthday. */
  clubbedBefore?: { to: string; until: ISODate };
  /** No file gives the gift's day: `on` is the latest it can be, so the term the broker gives a sale isn't known. */
  undated?: true;
  /** The cost the receiver's broker shows for all `qty` units, where known. */
  broker?: { cost: Paise; qty: Qty };
}

export interface Lot {
  memberId: string;
  isin: string;
  account: string;
  estimated?: boolean;
  /** See Txn.approx: moves on it keep a cushion in the room. */
  approx?: boolean;
  /** Some units of this share here were a gift the files can't pin down (#31): no figure changes, and no move is made on any. */
  giftUnsure?: true;
  /** See Txn.answered. */
  answered?: true;
  gift?: GiftMark;
  date: ISODate;
  qty: Qty;
  cost: Paise;
  source: string;
}

export type Term = 'st' | 'lt';

export interface Realised {
  memberId: string;
  isin: string;
  account?: string;
  buyDate: ISODate;
  sellDate: ISODate;
  qty: Qty;
  proceeds: Paise;
  cost: Paise;
  gain: Paise;
  term: Term;
  taxType: TaxType;
  /**
   * Sold from a guessed lot (`estimated`), so the buy date is unknown and the term was set the safe way for room: a
   * gain long-term, a loss short-term; ELSS always long-term; non-equity keeps its own type. A `TermAnswer` clears it.
   */
  termUnknown?: true;
  /** Sold from units a relative gave: `buyDate` and `cost` are the giver's, not what the broker shows. */
  gift?: GiftMark;
}

/**
 * The family's answer for one sale whose buy date is unknown, keyed by member, account, ISIN and sale date: the term
 * itself, or the buy date the term is worked out from. It only sets that past sale's term; a covering broker Tax P&L
 * still wins.
 */
export interface TermAnswer {
  memberId: string; account: string; isin: string; sellDate: ISODate; term?: Term; buyDate?: ISODate;
  /**
   * Units still held, not a sale (#180): the family said every unit of this share in this account that a holdings
   * file shows from before the tradebook was bought before `buyDate`. `sellDate` is the day they answered. Never
   * matched to a sale.
   */
  held?: true;
}

/**
 * The family's answer to "Did A gift these to B?" (#31). `date` is the day the units left A as asked: exact when a Tax
 * P&L shows it, else no later than either holdings file. A yes gives B's units A's cost and dates (gifts.ts); a no
 * changes nothing. The receiver's account isn't kept: it is worked out each time, as newer files can change it.
 */
export interface GiftAnswer {
  fromId: string; fromAccount: string; toId: string; isin: string; qty: Qty; date: ISODate; gift: boolean;
}

/**
 * One sold lot of a Tax P&L imported beside a tradebook that shows no sale of that share that day (#31). Zerodha books
 * a gift this way. Kept apart from the trades: it books nothing and only helps to recognise a gift.
 */
export interface PnlExit {
  id: string; memberId: string; account: string; isin: string; buyDate: ISODate; date: ISODate; qty: Qty; cost: Paise; amount: Paise;
}

export interface LedgerWarning {
  memberId: string;
  isin: string;
  date: ISODate;
  message: string;
  /** The account the sale was in, and the units sold beyond what the history holds there. */
  account?: string;
  qty?: Qty;
}

export interface Ledger {
  /** Open lots, oldest first, keyed `${memberId}|${isin}|${account}`. */
  lots: Map<string, Lot[]>;
  realised: Realised[];
  intraday: IntradayTrade[];
  warnings: LedgerWarning[];
}
