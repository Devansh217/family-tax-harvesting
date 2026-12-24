import { classifyByIsin } from './parsers/common';
import { autoLink } from './engine/links';
import type { DatedMove, PlannedSale } from './engine/family';
import type { ConfirmedSip } from './engine/sips';
import type { Snapshot } from './ui/market';
import type { RecommendationRecord } from './engine/records';
import { isHoldingsFileFund, isHoldingsFileRow, isTaxPnlSource, isTradebook, normAccount } from './engine/openingLots';
import { accountKey, newestEvidence, type TradeSpan } from './engine/freshness';
import { todayISO } from './engine/dates';
import { FY_2026_27 } from './engine/rules';
import type { GiftAnswer, ISODate, Member, Paise, PnlExit, Qty, Security, TaxType, TermAnswer, Txn } from './engine/types';
import type { BrokerSummary, ParsedPrice, ParseResult } from './parsers';

export interface ImportRecord {
  id: string;
  memberId: string;
  fileName: string;
  format: string;
  at: string;
  txns: number;
  prices: number;
  warnings: string[];
  /** A fund statement's period, which dates its folios (`accounts`) for the Plan's old-data marks (freshness.ts). */
  statementFrom?: ISODate;
  statementTo?: ISODate;
  accounts?: string[];
  /** A tradebook's first and last trade per account, from its own rows: dates the room (#225, freshness.ts). */
  tradeSpans?: TradeSpan[];
}

/** Units a statement says a member holds, to check the trade history against. */
export interface Position {
  memberId: string; isin: string; qty: Qty; ltQty?: Qty; asOf?: ISODate; source: string;
  /** Total cost at the broker's average price, and the account: together with `ltQty` they fill in lots bought before the trade history. */
  cost?: Paise; account?: string;
  /** A holdings file that was dated and fully read: the engine may trim lots to its units (see HeldPosition). */
  canTrim?: boolean;
}

export interface AppState {
  version: 1;
  isSample: boolean;
  members: Member[];
  securities: Security[];
  txns: (Txn & { importId: string })[];
  positions: (Position & { importId: string })[];
  imports: ImportRecord[];
  done: Record<string, boolean>;
  plannedSales: PlannedSale[];
  /** Broker tax P&L totals from imported reports, to reconcile the engine against. */
  brokerSummaries: Array<{ importId: string; memberId: string; account: string; summary: BrokerSummary }>;
  /** One row per closing date: family value, gains and room, for the daily "since last close" view. */
  history: Snapshot[];
  /** The person confirmed they read that suggestions are tax arithmetic, not buy or sell advice. */
  ackGuidance?: boolean;
  /** `${memberId}|${isin}` → money needed within 12 months. */
  needSoon: Record<string, boolean>;
  /** ISIN → tax type the person chose for a fund, overriding AMFI's category. */
  taxTypeOverrides: Record<string, TaxType>;
  /** Every move shown and every status change, append-only (kept 5 years once registered as an adviser). */
  recommendations: RecommendationRecord[];
  /** Moves the family picked a day for; sized first on every recompute so they hold their room. */
  datedMoves: DatedMove[];
  /** The family's answers for sales whose buy date is unknown: a term or a buy date per sale. */
  termAnswers: TermAnswer[];
  /** The family's answers to "Did A gift these to B?" (#31). */
  giftAnswers: GiftAnswer[];
  /** Tax P&L exits no tradebook sale explains, from reports kept only to check gains (#31). Never trades. */
  pnlExits: (PnlExit & { importId: string })[];
  /** SIP amounts the family confirmed per member and fund; `monthly: 0` means stopped. */
  confirmedSips: ConfirmedSip[];
  /** Harvest season help: the server may read this family on email days, 1 Feb to 31 Mar, to email what is left to do. Off until switched on. */
  alerts?: { seasonHelp: boolean; chosen?: boolean };
}


export const emptyState = (): AppState => ({
  version: 1, isSample: false, members: [], securities: [], txns: [], positions: [], imports: [], done: {}, plannedSales: [], needSoon: {}, history: [], brokerSummaries: [], taxTypeOverrides: {}, recommendations: [], datedMoves: [], termAnswers: [], giftAnswers: [], pnlExits: [], confirmedSips: [], alerts: { seasonHelp: false, chosen: false },
});

/** Shapes saved before the member profile and tax-type changes (Nov 2026). */
type LegacyMember = Member & { otherIncome?: Paise; incomeBand?: string };
type LegacySecurity = Security & { kind?: 'equity' | 'equity_mf' | 'other' };

/** Moves ticked before ticks carried their tax year belong to the year they were made in. */
const TICK_YEAR = FY_2026_27.label;

function migrateMember(m: LegacyMember): Member {
  const { otherIncome, incomeBand, noFiles, ...rest } = m;
  // Saved copies and backups are untrusted: "Nothing to import" is kept only as true.
  const out: Member = { ...rest, type: rest.type ?? 'person', ...((noFiles as unknown) === true ? { noFiles: true as const } : {}) };
  if (out.income === undefined && otherIncome != null) {
    out.income = [incomeBand ? { kind: 'other', amount: otherIncome, from: 'band', band: incomeBand } : { kind: 'other', amount: otherIncome, from: 'manual' }];
  }
  // Figures saved before they carried a tax year were entered for FY 2026-27, the only year the app had (#182).
  const year = (x?: { year?: unknown }) => (typeof x?.year === 'string' ? x.year : TICK_YEAR);
  if (out.carriedLoss) out.carriedLoss = { ...out.carriedLoss, year: year(out.carriedLoss) };
  if (out.business) out.business = { ...out.business, year: year(out.business) };
  return out;
}

function migrateSecurity(x: LegacySecurity): Security {
  if (x.taxType) return x;
  const { kind, ...rest } = x;
  if (kind === 'equity_mf') return { ...rest, taxType: 'equity', listed: false };
  if (kind === 'other') return { ...rest, taxType: 'check', listed: false };
  return { ...rest, ...classifyByIsin(rest.isin) };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v: unknown) => typeof v === 'string' && ISO_DATE.test(v);
/**
 * A saved or restored term answer the engine can use: every key present, and a term or a buy date. An answer for
 * units still held (`held`, #180) needs the buy date.
 */
const validAnswer = (a: TermAnswer) => typeof a.memberId === 'string' && typeof a.account === 'string' && typeof a.isin === 'string'
  && isDate(a.sellDate) && (a.held === undefined ? a.term === 'lt' || a.term === 'st' || isDate(a.buyDate) : a.held === true && isDate(a.buyDate));

const isUnits = (v: unknown) => Number.isInteger(v) && (v as number) > 0;
const validGift = (g: GiftAnswer) => [g.fromId, g.fromAccount, g.toId, g.isin].every((x) => typeof x === 'string') && isUnits(g.qty) && isDate(g.date) && typeof g.gift === 'boolean';
const validExit = (x: PnlExit & { importId: string }) => [x.id, x.importId, x.memberId, x.account, x.isin].every((y) => typeof y === 'string')
  && isDate(x.buyDate) && isDate(x.date) && isUnits(x.qty) && Number.isInteger(x.cost) && Number.isInteger(x.amount);
/** The well-formed rows of a saved list; an older or damaged copy may lack it. */
const kept = <T>(list: T[] | undefined, ok: (x: T) => boolean): T[] => (Array.isArray(list) ? list.filter((x) => x && typeof x === 'object' && ok(x)) : []);

/** A saved or restored confirmed SIP: ids as text, a whole-paise amount of zero or more, and a real date. */
const validSip = (c: ConfirmedSip) => typeof c.memberId === 'string' && typeof c.isin === 'string'
  && Number.isInteger(c.monthly) && c.monthly >= 0 && isDate(c.confirmedAt);

/**
 * Saves the family's answer for one sale whose buy date is unknown, replacing any earlier answer for that sale (same
 * member, ISIN, sale date and account, whatever its spaces and case). An answer for units still held (`held`) replaces
 * the earlier held answer for that share and account, whatever day it was given. An answer with no term and no buy
 * date clears it.
 */
export function setTermAnswer(state: AppState, answer: TermAnswer): AppState {
  const same = (a: TermAnswer) => a.memberId === answer.memberId && a.isin === answer.isin && !!a.held === !!answer.held
    && (answer.held || a.sellDate === answer.sellDate) && normAccount(a.account) === normAccount(answer.account);
  const rest = (state.termAnswers ?? []).filter((a) => !same(a));
  return { ...state, termAnswers: answer.term || answer.buyDate ? [...rest, answer] : rest };
}

/** Takes back a gift answer: the same giver, account (whatever its spaces and case), receiver, ISIN, units and date. */
export function clearGiftAnswer(state: AppState, a: Omit<GiftAnswer, 'gift'>): AppState {
  const same = (g: GiftAnswer) => g.fromId === a.fromId && g.toId === a.toId && g.isin === a.isin && g.qty === a.qty && g.date === a.date
    && normAccount(g.fromAccount) === normAccount(a.fromAccount);
  return { ...state, giftAnswers: state.giftAnswers.filter((g) => !same(g)) };
}

/** Saves the family's answer to "Did A gift these to B?", replacing an earlier answer for the same units. */
export const setGiftAnswer = (state: AppState, answer: GiftAnswer): AppState => ({ ...state, giftAnswers: [...clearGiftAnswer(state, answer).giftAnswers, answer] });

/** Answers "Nothing to import" for one member, or clears the answer. The guide ignores it once the member has a file. */
export function setNoFiles(state: AppState, memberId: string, on: boolean): AppState {
  return {
    ...state,
    members: state.members.map((m) => {
      if (m.id !== memberId) return m;
      const { noFiles: _, ...rest } = m;
      return on ? { ...rest, noFiles: true } : rest;
    }),
  };
}

/** Fills fields added after a copy was saved (older browser data or an account copy). Null if unusable. */
export function normalizeState(s: AppState | null | undefined): AppState | null {
  if (!s || s.version !== 1 || !Array.isArray(s.members)) return null;
  const done = Object.fromEntries(Object.entries(s.done ?? {}).map(([k, v]) => [k.startsWith('FY ') ? k : `${TICK_YEAR}|${k}`, v]));
  return {
    ...s,
    imports: (s.imports ?? []).map(cleanImport),
    members: autoLink((s.members as LegacyMember[]).map(migrateMember)),
    securities: ((s.securities ?? []) as LegacySecurity[]).map(migrateSecurity),
    plannedSales: s.plannedSales ?? [], needSoon: s.needSoon ?? {}, history: s.history ?? [], done, positions: s.positions ?? [],
    brokerSummaries: s.brokerSummaries ?? [], taxTypeOverrides: s.taxTypeOverrides ?? {}, recommendations: s.recommendations ?? [], datedMoves: s.datedMoves ?? [], termAnswers: Array.isArray(s.termAnswers) ? s.termAnswers.filter((a) => a && typeof a === 'object' && validAnswer(a)) : [],
    giftAnswers: kept(s.giftAnswers, validGift), pnlExits: kept(s.pnlExits, validExit),
    confirmedSips: Array.isArray(s.confirmedSips) ? s.confirmedSips.filter((c) => c && typeof c === 'object' && validSip(c)) : [],
    alerts: { seasonHelp: s.alerts?.seasonHelp === true, chosen: s.alerts?.chosen === true },
  };
}

/** A backup file's text as a family, migrated like any saved copy; null when it is not a backup. */
export function parseBackup(text: string): AppState | null {
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    if (!backupShapeOk(raw)) return null;
    const s = normalizeState({ ...raw, txns: raw.txns ?? [], imports: raw.imports ?? [] } as unknown as AppState);
    // Consent is not carried in a file: after a restore the family chooses again.
    return s && { ...s, alerts: { seasonHelp: false, chosen: false } };
  } catch {
    return null;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const LIST_FIELDS = ['members', 'securities', 'txns', 'positions', 'imports', 'plannedSales', 'history', 'brokerSummaries', 'recommendations', 'datedMoves', 'termAnswers', 'giftAnswers', 'pnlExits', 'confirmedSips'];
const MAP_FIELDS = ['done', 'needSoon', 'taxTypeOverrides'];

/**
 * A backup file is untrusted input (anyone can hand someone a file): before it replaces the family, every list must
 * be a list of objects, every map an object, and each member needs a text id and name. A file that fails this would
 * otherwise load, crash the screens, and be saved over the family in this browser and the account.
 */
function backupShapeOk(raw: unknown): boolean {
  if (!isObj(raw) || !Array.isArray(raw.members)) return false;
  for (const f of LIST_FIELDS) {
    const v = raw[f];
    if (v !== undefined && !(Array.isArray(v) && v.every(isObj))) return false;
  }
  for (const f of MAP_FIELDS) if (raw[f] !== undefined && !isObj(raw[f])) return false;
  return (raw.members as Record<string, unknown>[]).every((m) => typeof m.id === 'string' && typeof m.name === 'string');
}

export const RESTORE_ALERTS_NOTE = 'Harvest season help is off after a restore; turn it on in Account.';

/** True when the backup file had harvest season help switched on (so the restore switches it off). */
export function backupHadSeasonHelp(text: string): boolean {
  try {
    return (JSON.parse(text) as AppState).alerts?.seasonHelp === true;
  } catch {
    return false;
  }
}

/** True when the state holds a real family worth keeping, not the sample or an untouched start. */
export const hasRealData = (s: AppState) => !s.isSample && s.members.length > 0 && (s.txns.length > 0 || s.members.length > 1);

export const uid = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const norm = (s: string) => s.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Statements without ISINs (holdings exports) name securities by symbol; match them to known securities. */
function resolveIsin(isin: string, name: string, securities: Security[]): string {
  if (!isin.startsWith('SYM:')) return isin;
  const sym = norm(isin.slice(4));
  const hit = securities.find((s) => !s.isin.startsWith('SYM:') && (norm(s.name) === sym || (s.symbols ?? []).some((x) => norm(x) === sym)));
  return hit?.isin ?? isin;
}

function upsertSecurity(list: Security[], p: { isin: string; name: string }, price?: ParsedPrice) {
  let s = list.find((x) => x.isin === p.isin);
  if (!s) {
    s = { isin: p.isin, name: p.name, ...classifyByIsin(p.isin) };
    list.push(s);
  } else if ((s.name === s.isin || s.name.length < 3) && p.name) s.name = p.name;
  if (p.name && !p.isin.startsWith('SYM:') && p.name !== s.name) s.symbols = [...new Set([...(s.symbols ?? []), p.name])];
  if (price && (!s.priceDate || !price.priceDate || price.priceDate >= s.priceDate)) {
    s.price = price.price;
    s.priceDate = price.priceDate ?? s.priceDate;
  }
  // Plan, option and distributor from a fund statement: kept for the regular-to-direct switch.
  if (price?.plan) s.plan = price.plan;
  if (price?.option) s.option = price.option;
  if (price?.plan === 'direct') delete s.distributor;
  else if (price?.distributor) s.distributor = price.distributor;
}

/** Source of positions read from a depository statement's demat holdings (see engine/openingLots.ts). */
export const DEMAT_SNAPSHOT_SOURCE = 'Demat CAS (NSDL / CDSL)';

export interface ImportOptions {
  /** Demat account or platform for rows the file does not label, e.g. "Zerodha". */
  account?: string;
  /** Keep only the broker's totals, F&O figures and buyback exits, not the other trades (when tradebooks cover the same dates). */
  checkOnly?: boolean;
  /** For holdings with no trade history: create an opening lot dated this, at the statement's cost if known. */
  openingDate?: ISODate;
}

/**
 * Each of a file's transactions with its resolved ISIN and the id it is saved under: its content plus its occurrence
 * count within the file, so identical fills stay separate but repeats merge. `securities` must already hold the file's
 * securities. A check-only import saves only buyback rows (#203).
 *
 * A Tax P&L and a tradebook list the same sale with the same content, but they are not the same row: the engine drops
 * an account's Tax P&L trades when it has a tradebook, so merging them would lose the sale from both. A row whose
 * plain id a file of the other kind already saved gets the id with its kind added (`saved` are the stored trades).
 */
function keyedTxns(securities: Security[], memberId: string, r: ParseResult, opts: ImportOptions, saved: Map<string, Txn>) {
  const seen = new Map<string, number>();
  const pnl = isTaxPnlSource(r.format);
  // Check-only (beside a tradebook) still keeps a buyback's rows: a tender is in no tradebook, and without them it came in
  // only as a broker correction, which a non-equity ETF sale in the account could turn into a hold (#203).
  return (opts.checkOnly ? r.txns.filter((t) => t.buyback) : r.txns).map((t) => {
    const isin = resolveIsin(t.isin, t.name, securities);
    const base = `${memberId}|${t.ref ?? isin}|${t.date}|${t.side}|${t.qty}|${t.amount}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const plain = `${base}|${n}`;
    const prior = saved.get(plain), tagged = `${plain}|${pnl ? 'pnl' : 'trade'}`;
    // Once saved with its kind, a row keeps that id, even after the other file is removed.
    return { t, isin, id: saved.has(tagged) || (prior && isTaxPnlSource(prior.source) !== pnl) ? tagged : plain };
  });
}

/**
 * The sold lots of a check-only Tax P&L that the account's tradebook shows no sale for that day (#31). Every P&L reader
 * lists a lot as its buy then its sale.
 */
function unexplainedExits(securities: Security[], memberId: string, r: ParseResult, opts: ImportOptions, saved: Txn[]): PnlExit[] {
  if (!opts.checkOnly || !isTaxPnlSource(r.format)) return [];
  const sold = new Set(saved.filter((t) => t.memberId === memberId && t.side === 'sell' && isTradebook(t)).map((t) => `${normAccount(t.account)}|${t.isin}|${t.date}`));
  const seen = new Map<string, number>();
  return r.txns.flatMap((t, i) => {
    const buy = r.txns[i - 1];
    if (t.side !== 'sell' || t.buyback || buy?.side !== 'buy' || buy.isin !== t.isin || buy.qty !== t.qty) return [];
    const isin = resolveIsin(t.isin, t.name, securities), account = t.account ?? opts.account ?? '';
    if (isin.startsWith('SYM:') || sold.has(`${normAccount(account)}|${isin}|${t.date}`)) return [];
    const base = `${memberId}|${normAccount(account)}|${isin}|${buy.date}|${t.date}|${t.qty}|${buy.amount}|${t.amount}`, n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return [{ id: `${base}|${n}`, memberId, account, isin, buyDate: buy.date, date: t.date, qty: t.qty, cost: buy.amount, amount: t.amount }];
  });
}

/** The ids `applyImport` would give a file's transactions in this state, without changing it. */
export function importTxnIds(state: Pick<AppState, 'securities' | 'txns'>, memberId: string, r: ParseResult, opts: ImportOptions = {}): string[] {
  const securities = structuredClone(state.securities);
  for (const t of r.txns) upsertSecurity(securities, t);
  return keyedTxns(securities, memberId, r, opts, new Map(state.txns.map((t) => [t.id, t]))).map((k) => k.id);
}

/**
 * Adds a parsed file to a member. Re-importing the same file is harmless: each transaction's id is derived from its
 * content plus its occurrence count within the file, so identical fills stay separate but repeats merge.
 */
export function applyImport(state: AppState, memberId: string, fileName: string, r: ParseResult, opts: ImportOptions = {}): AppState {
  const s: AppState = structuredClone(state);
  const importId = uid('imp');
  // A holdings file may trim lots only when every row was read and matched to an ISIN.
  const fileComplete = r.skipped === 0 && !r.prices.some((x) => x.isin.startsWith('SYM:'));
  const existing = new Map(s.txns.map((t) => [t.id, t]));
  let added = 0;

  for (const t of r.txns) upsertSecurity(s.securities, t);
  for (const { t, isin, id } of keyedTxns(s.securities, memberId, r, opts, existing)) {
    // A name matched now also matches this member's trades saved earlier by that name, from any file.
    if (t.ref && !isin.startsWith('SYM:')) for (const x of s.txns) if (x.memberId === memberId && x.isin === t.ref) x.isin = isin;
    const prior = existing.get(id);
    if (prior) {
      // The same row again: a name matched now upgrades the trade saved by name; a match is never undone.
      if (prior.isin.startsWith('SYM:') && !isin.startsWith('SYM:')) prior.isin = isin;
      // A Tax P&L saved before buybacks were marked gets the mark when it is imported again.
      if (t.buyback && !prior.buyback) prior.buyback = true;
      continue;
    }
    const account = t.account ?? opts.account ?? '';
    s.txns.push({ id, memberId, isin, date: t.date, side: t.side, qty: t.qty, amount: t.amount, source: r.format, importId, account, ...(t.buyback ? { buyback: true as const } : {}) });
    added++;
  }

  const exits = unexplainedExits(s.securities, memberId, r, opts, s.txns);
  if (exits.length) {
    const ids = new Set(exits.map((x) => x.id));
    s.pnlExits = [...s.pnlExits.filter((x) => !ids.has(x.id)), ...exits.map((x) => ({ ...x, importId }))];
  }

  for (const p of r.prices) {
    const isin = resolveIsin(p.isin, p.name, s.securities);
    upsertSecurity(s.securities, { ...p, isin }, p);
    if (p.qty != null) {
      // Demat rows keep one source whatever the statement is called, so the engine treats them as a snapshot.
      const source = p.demat ? DEMAT_SNAPSHOT_SOURCE : r.format;
      // A holdings file is kept per import: the engine picks the newest per account (`countingPositions`), so an older
      // file, another account's file or removing the newest file never drops shares still held. Only the same file
      // downloaded again (same account and date) replaces it.
      const replaces = isHoldingsFileRow(source, isin) || isHoldingsFileFund(source, isin)
        ? (x: Position) => x.source === source && normAccount(x.account) === normAccount(opts.account) && x.asOf === p.priceDate
        : (x: Position) => x.source === source || (!!p.demat && x.source.startsWith('Combined CAS'));
      s.positions = s.positions.filter((x) => !(x.memberId === memberId && x.isin === isin && replaces(x)));
      s.positions.push({
        memberId, isin, qty: p.qty, ltQty: p.ltQty, asOf: p.priceDate, source, importId,
        ...(p.cost != null ? { cost: p.cost } : {}), account: opts.account ?? '',
        ...(isHoldingsFileRow(r.format, isin) || isHoldingsFileFund(r.format, isin) ? { canTrim: !!p.priceDate && fileComplete } : {}),
      });
    }
    const hasHistory = s.txns.some((t) => t.memberId === memberId && t.isin === isin && (t.account ?? '') === (opts.account ?? ''));
    // A holdings file (or any row with cost and long-term units) needs no guessed lot: the engine fills in the units
    // the history can't explain on every compute (openingLots.ts).
    const filledByEngine = isHoldingsFileRow(r.format, isin) || (p.ltQty != null && p.cost != null);
    if (opts.openingDate && p.qty && p.qty > 0 && !hasHistory && !filledByEngine) {
      const cost = p.cost ?? Math.round((p.price * p.qty) / 10_000);
      s.txns.push({
        id: `${memberId}|${isin}|opening|${importId}`, memberId, isin, date: opts.openingDate, side: 'buy', qty: p.qty, amount: cost,
        source: 'Opening balance (estimated date)', importId, account: opts.account ?? '', estimated: true,
      });
      added++;
    }
  }

  for (const [rawIsin, v] of Object.entries(r.fmv2018 ?? {})) {
    const sec = s.securities.find((x) => x.isin === resolveIsin(rawIsin, '', s.securities));
    if (sec && !sec.fmv2018) sec.fmv2018 = v;
  }
  if (r.brokerSummary) {
    const b = r.brokerSummary;
    s.brokerSummaries.push({ importId, memberId, account: opts.account ?? '', summary: b });
    // The F&O figure belongs to the P&L's tax year; an older year's P&L never replaces a newer year's figure (#182).
    // From the P&L's own date, not rulesFor: that gives FY 2026-27 for any earlier date, so a FY 2025-26 P&L would count this year.
    const d = b.to ?? b.from ?? todayISO(), y = +d.slice(0, 4) - (d.slice(5) < '04-01' ? 1 : 0);
    const year = `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}`;
    if (b.fno != null) {
      s.members = s.members.map((m) => {
        if (m.id !== memberId || (m.business?.year && m.business.year > year)) return m;
        const prev = m.business?.year === year ? m.business : undefined;
        return { ...m, business: { ...prev, fno: b.fno ?? undefined, fnoTurnover: b.fnoTurnover ?? prev?.fnoTurnover, year } };
      });
    }
  }

  // A tradebook's own span per account, from every row it holds, kept or not: reading it after duplicates are dropped
  // would depend on import order (#225).
  const tradeSpans: TradeSpan[] = [];
  if (r.format.startsWith('Trade history')) {
    const by = new Map<string, TradeSpan>();
    for (const t of r.txns) {
      const account = t.account ?? opts.account ?? '', k = normAccount(account), sp = by.get(k);
      if (!sp) by.set(k, { account, from: t.date, to: t.date });
      else { if (t.date < sp.from) sp.from = t.date; if (t.date > sp.to) sp.to = t.date; }
    }
    tradeSpans.push(...by.values());
  }
  s.imports.push({
    id: importId, memberId, fileName, format: r.format, at: new Date().toISOString(), txns: added, prices: r.prices.length, warnings: r.warnings,
    ...(validPeriod(r.statementFrom, r.statementTo) ? { statementFrom: r.statementFrom, statementTo: r.statementTo, accounts: r.statementAccounts ?? [] } : {}),
    ...(tradeSpans.length ? { tradeSpans } : {}),
  });
  return s;
}

/** A period of real dates, start before end, ending no later than today: a future end would clear every mark. */
function validPeriod(from: unknown, to: unknown): boolean {
  const iso = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
  return iso(from) && iso(to) && from <= to && to <= todayISO();
}

/** An import record from a saved copy or backup, keeping its statement period only when it is well formed. */
function cleanImport(i: ImportRecord): ImportRecord {
  const { statementFrom, statementTo, accounts, tradeSpans, ...rest } = i;
  const ok = validPeriod(statementFrom, statementTo) && Array.isArray(accounts) && accounts.every((a) => typeof a === 'string');
  // Tradebook spans (#225) are kept only when every one is well formed; without them the room falls back to the older rule.
  const spansOk = Array.isArray(tradeSpans) && tradeSpans.length > 0
    && tradeSpans.every((sp) => sp && typeof sp === 'object' && typeof sp.account === 'string' && validPeriod(sp.from, sp.to));
  return { ...rest, ...(ok ? { statementFrom, statementTo, accounts } : {}), ...(spansOk ? { tradeSpans } : {}) };
}

/**
 * True when `after` (from `applyImport`) holds the same transactions and positions as `before` and its fund statement,
 * if any, moves no folio's date: the file was already in.
 */
export function importAddedNothing(before: AppState, after: AppState): boolean {
  const strip = (ps: AppState['positions']) => JSON.stringify(ps.map(({ importId: _i, ...p }) => JSON.stringify(p)).sort());
  const last = after.imports[after.imports.length - 1];
  let reachesFurther = false;
  if (last?.statementTo) {
    const [was, now] = [newestEvidence(before), newestEvidence(after)];
    reachesFurther = (last.accounts ?? []).some((a) => (now.get(accountKey(last.memberId, a)) ?? '') > (was.get(accountKey(last.memberId, a)) ?? ''));
  }
  return !reachesFurther && after.txns.length === before.txns.length && after.pnlExits.length === before.pnlExits.length && strip(after.positions) === strip(before.positions);
}

export function removeImport(state: AppState, importId: string): AppState {
  return {
    ...state,
    txns: state.txns.filter((t) => t.importId !== importId),
    pnlExits: state.pnlExits.filter((x) => x.importId !== importId),
    positions: state.positions.filter((p) => p.importId !== importId),
    imports: state.imports.filter((i) => i.id !== importId),
    brokerSummaries: state.brokerSummaries.filter((b) => b.importId !== importId),
  };
}

export function removeMember(state: AppState, memberId: string): AppState {
  return {
    ...state,
    // An HUF stops listing the person as one of its members.
    members: state.members.filter((m) => m.id !== memberId).map((m) => (m.hufMemberIds?.includes(memberId) ? { ...m, hufMemberIds: m.hufMemberIds.filter((h) => h !== memberId) } : m)),
    plannedSales: state.plannedSales.filter((p) => p.memberId !== memberId),
    txns: state.txns.filter((t) => t.memberId !== memberId),
    pnlExits: state.pnlExits.filter((x) => x.memberId !== memberId),
    giftAnswers: state.giftAnswers.filter((g) => g.fromId !== memberId && g.toId !== memberId),
    positions: state.positions.filter((p) => p.memberId !== memberId),
    imports: state.imports.filter((i) => i.memberId !== memberId),
    brokerSummaries: state.brokerSummaries.filter((b) => b.memberId !== memberId),
  };
}

/** Clears the sample and starts a real family with just the owner. */
export const startOwnFamily = (): AppState => ({
  ...emptyState(),
  members: [{ id: 'me', name: 'You', relation: 'self', age: 35, regime: 'new' }],
});

/** A sensible account name from the file name or format; the user can change it before adding. */
export function guessAccount(fileName: string, format: string): string {
  const f = `${fileName} ${format}`.toLowerCase();
  if (/zerodha|console|kite|tradebook/.test(f)) return 'Zerodha';
  if (/groww/.test(f)) return 'Groww';
  if (/angel/.test(f)) return 'Angel One';
  if (/upstox/.test(f)) return 'Upstox';
  if (/et\s?money|etmoney/.test(f)) return 'ET Money';
  if (/nsdl|cdsl|demat cas/.test(f)) return 'Demat (CAS)';
  if (/mutual fund cas|cams|kfin/.test(f)) return 'MF folios';
  return '';
}
