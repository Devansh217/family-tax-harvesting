/**
 * Independent hand-check of the Plan on the real files in ../data/private (git-ignored), one subfolder per member.
 * Reads the files with the app's own readers and holdings-first replay (the input), then redoes the tax math with
 * its own code: FIFO lots, grandfathering, terms, set-off, ₹1.25 L exemption, basic-exemption room, slab tax,
 * and each suggested move's gain, cost and saving. Compares with computeFamily.
 *
 * Console: counts and MATCH / MISMATCH with % gaps only (GUARDRAILS §4). The full report with rupee figures and
 * names goes to data/private/manual-check-<profile>.md, for the founder only.
 *
 *   npm run check:manual                  # members on ₹20 L other income (new regime)
 *   PROFILE=none npm run check:manual     # members with no other income (basic-exemption room in play)
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import readXlsxFile from 'read-excel-file/node';
import { xlsRows } from '../src/ui/readers';
import { cellText, extractItems, linesOf, parseCSV, parsePdfStatement, readSoldLots, isAngelTrades, parseAngelTrades, readHoldings, resolveNames, isZerodhaHoldings, isZerodhaTaxPnl, parseZerodhaHoldings, parseTablePreview, parseZerodhaTaxPnl, PdfPasswordError, previewRows, previewTable, type PdfJsLike, type ParseResult } from '../src/parsers';
import { addMonths } from '../src/engine/dates';
import { computeFamily, countingSummaries, taxFreeGainOf, type Move } from '../src/engine/family';
import { FY_2026_27 } from '../src/engine/rules';
import { summariseYear } from '../src/engine/tax'; // diagnostics only
import { effectiveTxnsWithNotes } from '../src/engine/openingLots';
import { withFunds, withPrices } from '../src/engine/market';
import { isClosedScheme, isElssFund } from '../src/engine/categories';
import { applyImport, emptyState, guessAccount, type AppState } from '../src/store';
import { QTY_SCALE, type Security, type Txn } from '../src/engine/types';

const PROFILE = process.env.PROFILE === 'none' ? 'none' : 'high';
const dir = resolve(import.meta.dirname, '../../data/private');
const ASOF = new Date().toISOString().slice(0, 10);
const FY = { start: '2026-04-01', end: '2027-03-31' };
const SCALE = QTY_SCALE;
const L = 1_00_000_00;
const rs = (p: number) => `₹${Math.round(p / 100).toLocaleString('en-IN')}`;
const pct = (a: number, b: number) => (b === 0 ? (a === 0 ? '0%' : '100%') : `${((Math.abs(a - b) / Math.abs(b)) * 100).toFixed(2)}%`);
const near = (a: number, b: number, tol = 100) => Math.abs(a - b) <= tol; // ₹1 by default
const norm = (a?: string) => (a ?? '').trim().toLowerCase();

// ---------- input: the app's readers and replay (the same as check-private) ----------
const readBook = async (path: string) => (path.toLowerCase().endsWith('.xls') ? xlsRows(new Uint8Array(readFileSync(path)))
  : (await readXlsxFile(path)).map((s) => ({ sheet: s.sheet, data: s.data as unknown[][] })));
// PRICES=<folder> reads the live site's files (shares, latest, funds) instead of the repo's copies.
const PX = process.env.PRICES ?? resolve(import.meta.dirname, '../public/prices');
const sharesPath = join(PX, 'shares.json');
const shares = existsSync(sharesPath) ? JSON.parse(readFileSync(sharesPath, 'utf8')) : null;
async function readStatement(path: string): Promise<ParseResult | null> {
  const lower = path.toLowerCase();
  if (lower.endsWith('.pdf')) {
    try { const w = await extractItems(pdfjs as unknown as PdfJsLike, new Uint8Array(readFileSync(path)), process.env.PDF_PASSWORD); return parsePdfStatement(linesOf(w), w); }
    catch (e) { if (e instanceof PdfPasswordError) return null; throw e; }
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    try {
      const sheets = await readBook(path);
      if (isZerodhaTaxPnl(sheets)) return parseZerodhaTaxPnl(sheets);
      if (isZerodhaHoldings(sheets)) return parseZerodhaHoldings(sheets);
      if (isAngelTrades(sheets)) return resolveNames(parseAngelTrades(sheets), shares);
      const cells = sheets.map((s) => ({ sheet: s.sheet, rows: s.data.map((row) => row.map(cellText)) }));
      const read = readSoldLots(cells); if (read.confidence === 'high') return read.result;
      const held = readHoldings(cells); if (held.confidence === 'high') return held.result;
      const p = sheets.map((s) => previewRows(s.data)).find((x) => x.kind !== 'unknown');
      return p ? parseTablePreview(p, p.mapping, 'file.xlsx') : null;
    } catch { return null; }
  }
  if (lower.endsWith('.csv')) {
    const text = readFileSync(path, 'utf8');
    const read = readSoldLots([{ sheet: '', rows: parseCSV(text) }]); if (read.confidence === 'high') return read.result;
    const p = previewTable(text); return parseTablePreview(p, p.mapping, 'file.csv');
  }
  return null;
}

const memberDirs = readdirSync(dir).filter((f) => !f.startsWith('.') && statSync(join(dir, f)).isDirectory()).sort();
let st: AppState = emptyState();
let unreadable = 0;
const income = PROFILE === 'high' ? [{ kind: 'other' as const, amount: 20 * L, from: 'manual' as const }] : [];
for (const [i, d] of memberDirs.entries()) {
  const id = `m${i + 1}`;
  st = { ...st, members: [...st.members, { id, name: `Member ${i + 1}`, relation: 'self', age: 40, regime: 'new', income }] };
  for (const f of readdirSync(join(dir, d)).filter((x) => !x.startsWith('.') && statSync(join(dir, d, x)).isFile()).sort()) {
    const r = await readStatement(join(dir, d, f));
    if (!r) { unreadable++; console.log(`member ${i + 1}: 1 file unreadable or locked (${f.slice(f.lastIndexOf('.'))})`); continue; }
    st = applyImport(st, id, f, r, { account: guessAccount(f, r.format) || undefined, openingDate: addMonths(ASOF, -13) });
  }
}
const prices = JSON.parse(readFileSync(join(PX, 'latest.json'), 'utf8'));
const funds = JSON.parse(readFileSync(join(PX, 'funds.json'), 'utf8'));
const securities = withPrices(withFunds(st.securities, funds, st.taxTypeOverrides ?? {}), prices);
const fam = computeFamily({ ...st, securities, funds: funds.funds }, ASOF, FY_2026_27);

// ---------- independent math (no engine tax code below this line) ----------
const R = { exemption: 1.25 * L, ltRate: 0.125, stRate: 0.2, cess: 0.04, basic: 4 * L, line: 12 * L, rebateMax: 60_000_00, fmvDate: '2018-01-31', debtCutoff: '2023-04-01' };
const sec = new Map<string, Security>(securities.map((s) => [s.isin, s]));
type Type = 'equity' | 'other_lt' | 'slab' | 'check' | 'exempt';
interface Lot { date: string; qty: number; cost: number; est: boolean; approx: boolean }
interface Row { m: string; isin: string; acct: string; buy: string; sell: string; qty: number; proceeds: number; cost: number; gain: number; term: 'st' | 'lt'; type: Type; est: boolean }

const shiftMonths = (d: string, n: number, extraDays: number) => {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  const t = y * 12 + m - 1 + n, ny = Math.floor(t / 12), nm = (t % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return new Date(Date.UTC(ny, nm - 1, Math.min(day, last) + extraDays)).toISOString().slice(0, 10);
};
// "Held for more than n months": long-term from the day after n months.
const plusMonths = (d: string, n: number) => shiftMonths(d, n, 1);
const typeOf = (isin: string, buy: string): Type => {
  const s = sec.get(isin); const t = (s?.taxType ?? 'equity') as Type;
  return t === 'slab' && buy < R.debtCutoff ? 'other_lt' : t;
};
const ltMonths = (t: Type, listed: boolean) => (t === 'equity' || t === 'check' ? 12 : t === 'other_lt' ? (listed ? 12 : 24) : null);
const termOf = (isin: string, buy: string, sell: string): 'st' | 'lt' => {
  const n = ltMonths(typeOf(isin, buy), sec.get(isin)?.listed ?? true);
  return n != null && sell >= plusMonths(buy, n) ? 'lt' : 'st';
};
// s.55(2)(ac): listed equity bought on or before 31 Jan 2018 → cost = max(cost, min(FMV, sale value)).
const costFor = (isin: string, buy: string, cost: number, qty: number, value: number) => {
  const s = sec.get(isin);
  if (!s?.fmv2018 || s.taxType !== 'equity' || buy > R.fmvDate) return cost;
  return Math.max(cost, Math.min(Math.round((s.fmv2018 * qty) / SCALE), value));
};
const share = (total: number, part: number, whole: number) => (whole === 0 ? 0 : Math.round((total * part) / whole));

const inFY0 = (d: string) => d >= FY.start && d <= FY.end;
// Same input txns the engine replays (holdings-first repairs are input, not tax math).
const eff = effectiveTxnsWithNotes(st.txns, st.positions ?? [], ASOF, securities).txns;
// Intraday: same member, account, security and day with both a buy and a sell → matched units are speculative.
const groups = new Map<string, Txn[]>();
const delivery: Txn[] = [];
const intraday = new Map<string, number>();
for (const t of eff) {
  if (t.left) { delivery.push(t); continue; }
  const k = `${t.memberId}|${norm(t.account)}|${t.isin}|${t.date}`;
  groups.set(k, [...(groups.get(k) ?? []), t]);
}
for (const g of groups.values()) {
  const b = g.filter((t) => t.side === 'buy'), s = g.filter((t) => t.side === 'sell');
  const bq = b.reduce((a, t) => a + t.qty, 0), sq = s.reduce((a, t) => a + t.qty, 0), mq = Math.min(bq, sq);
  if (!mq || b.some((t) => t.estimated)) { delivery.push(...g); continue; }
  const m = g[0]!.memberId;
  if (inFY0(g[0]!.date)) intraday.set(m, (intraday.get(m) ?? 0) + share(s.reduce((a, t) => a + t.amount, 0), mq, sq) - share(b.reduce((a, t) => a + t.amount, 0), mq, bq));
  for (const [side, q] of [[b, bq], [s, sq]] as const) for (const t of side) {
    const keep = Math.round((t.qty * (q - mq)) / q);
    if (keep > 0) delivery.push({ ...t, qty: keep, amount: share(t.amount, keep, t.qty) });
  }
}
const rank = (t: Txn) => (t.left ? 2 : t.side === 'sell' ? 0 : 1);
delivery.sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b));
const queues = new Map<string, Lot[]>();
const realised: Row[] = [];
let oversold = 0;
for (const t of delivery) {
  const acct = norm(t.account), key = `${t.memberId}|${t.isin}|${acct}`;
  const q = queues.get(key) ?? []; queues.set(key, q);
  if (t.side === 'buy') { q.push({ date: t.date, qty: t.qty, cost: t.amount, est: !!t.estimated, approx: !!t.approx }); continue; }
  let left = t.qty, money = t.amount;
  while (left > 0 && q.length) {
    const lot = q[0]!, take = Math.min(lot.qty, left);
    const c = take === lot.qty ? lot.cost : share(lot.cost, take, lot.qty);
    if (!t.left) {
      const p = take === left ? money : share(t.amount, take, t.qty);
      const cost = costFor(t.isin, lot.date, c, take, p);
      const gain = p - cost;
      // A guessed lot's term is unknown: a gain counts long-term (uses room), a loss short-term — the cautious way.
      const term = lot.est ? (gain >= 0 ? 'lt' : 'st') : termOf(t.isin, lot.date, t.date);
      realised.push({ m: t.memberId, isin: t.isin, acct, buy: lot.date, sell: t.date, qty: take, proceeds: p, cost, gain, term, type: typeOf(t.isin, lot.date), est: lot.est });
      money -= p;
    }
    lot.qty -= take; lot.cost -= c; left -= take;
    if (!lot.qty) q.shift();
  }
  if (left > 0 && !t.left) oversold++;
}
const inFY = (d: string) => d >= FY.start && d <= FY.end;
const isEq = (isin: string) => sec.get(isin)?.listed ?? true;

// A fund correction is equity only when every fund sold there this year is an equity fund; else slab (cautious).
const fundsSoldAllEquity = (m: string, acct: string) => realised.filter((r) => r.m === m && r.acct === acct && inFY(r.sell) && !isEq(r.isin)).every((r) => r.type === 'equity');
// Broker totals win where history is incomplete: own correction per Tax P&L that covers this year.
const adj: Row[] = [];
for (const b of countingSummaries(st.brokerSummaries)) {
  const from = b.summary.from ?? FY.start, to = b.summary.to ?? FY.end;
  if (from > FY.end || to < FY.start) continue;
  const cats: Array<[number | null, 'st' | 'lt', boolean]> = [[b.summary.equityShortTerm, 'st', true], [b.summary.equityLongTerm, 'lt', true], [b.summary.mfShortTerm, 'st', false], [b.summary.mfLongTerm, 'lt', false]];
  for (const [broker, term, eq] of cats) {
    if (broker == null) continue;
    const mine = realised.filter((r) => r.m === b.memberId && r.acct === norm(b.account) && r.sell >= from && r.sell <= to && r.term === term && isEq(r.isin) === eq).reduce((a, r) => a + r.gain, 0);
    const diff = broker - mine;
    if (Math.abs(diff) > Math.max(100, Math.abs(broker) * 0.0005)) adj.push({ m: b.memberId, isin: 'ADJ', acct: norm(b.account), buy: FY.start, sell: to, qty: 0, proceeds: 0, cost: 0, gain: diff, term, type: eq || fundsSoldAllEquity(b.memberId, norm(b.account)) ? 'equity' : 'slab', est: false });
  }
}

// Tax: new regime, resident individual under 60 (as the replay's members).
type B = { eqSt: number; eqLt: number; otherLt: number; slab: number };
const slabTaxNew = (inc: number) => {
  const br: Array<[number, number]> = [[4, 0], [8, 0.05], [12, 0.1], [16, 0.15], [20, 0.2], [24, 0.25], [Infinity, 0.3]];
  let t = 0, lo = 0;
  for (const [hi, r] of br) { const top = Math.min(inc, hi * L); if (top > lo) t += (top - lo) * r; if (inc <= hi * L) break; lo = hi * L; }
  return t;
};
function totalTax(normal: number, g: B) {
  const slabInc = normal + g.slab, total = slabInc + g.eqSt + g.eqLt + g.otherLt;
  let st = g.eqSt, lt = Math.max(0, g.eqLt - R.exemption), oth = g.otherLt;
  let gap = Math.max(0, R.basic - slabInc);
  const use = (x: number) => { const u = Math.min(x, gap); gap -= u; return x - u; };
  st = use(st); lt = use(lt); oth = use(oth);
  let slab = slabTaxNew(slabInc);
  if (total <= R.line) slab -= Math.min(slab, R.rebateMax);
  const special = st * R.stRate + (lt + oth) * R.ltRate;
  const relief = total > R.line ? Math.min(slab, Math.max(0, slab + special - (total - R.line))) : 0;
  const t = (slab + special - relief) * (1 + R.cess);
  return EXACT ? t : Math.round(t / 100) * 100;
}
let EXACT = false; // unrounded tax, so room is not overstated by the rupee rounding
const bucket = (r: Row): keyof B => (r.type === 'equity' ? (r.term === 'lt' ? 'eqLt' : 'eqSt') : r.type === 'other_lt' && r.term === 'lt' ? 'otherLt' : 'slab');
// s.70–74: ST losses against any gain, LT losses only against LT gains; carried losses none here. Lowest-tax order.
let BIZ = { spec: 0, ns: 0 }; // this member's intraday (own) and F&O (broker report) for the year
function cgTax(rows: Row[], normal0: number) {
  let spec = BIZ.spec, ns = BIZ.ns;
  if (ns < 0 && spec > 0) { const u = Math.min(-ns, spec); ns += u; spec -= u; }
  const normal = normal0 + Math.max(0, spec) + Math.max(0, ns); // intraday loss stays out (s.73)
  const gains: B = { eqSt: 0, eqLt: 0, otherLt: 0, slab: 0 };
  let stL = 0, ltL = 0;
  for (const r of rows) {
    if (r.type === 'exempt') continue;
    const k = bucket(r);
    if (r.gain >= 0) gains[k] += r.gain; else if (k === 'eqLt' || k === 'otherLt') ltL -= r.gain; else stL -= r.gain;
  }
  const keys: Array<keyof B> = ['slab', 'eqSt', 'otherLt', 'eqLt'];
  const perms = (xs: Array<keyof B>): Array<Array<keyof B>> => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])));
  let best = Infinity, bestNet = gains;
  for (const ltOrder of [['otherLt', 'eqLt'], ['eqLt', 'otherLt']] as Array<Array<keyof B>>) for (const stOrder of perms(keys)) {
    const n = { ...gains }; let a = ltL, b = stL;
    for (const k of ltOrder) { const u = Math.min(a, n[k]); n[k] -= u; a -= u; }
    for (const k of stOrder) { const u = Math.min(b, n[k]); n[k] -= u; b -= u; }
    let f = Math.max(0, -ns); // F&O loss against capital gains in the same year (s.71), in the same lowest-tax order
    for (const k of stOrder) { const u = Math.min(f, n[k]); n[k] -= u; f -= u; }
    const t = totalTax(normal, n) - totalTax(normal, { eqSt: 0, eqLt: 0, otherLt: 0, slab: 0 });
    if (t < best) { best = t; bestNet = n; }
  }
  return { tax: best, net: bestNet };
}
const normalOf = PROFILE === 'high' ? 20 * L : 0;
// Largest extra LT equity gain that adds no tax, to the rupee (tax never falls as gains rise).
function freeRoom(rows: Row[]) {
  EXACT = true;
  try { return freeRoomExact(rows); } finally { EXACT = false; }
}
function freeRoomExact(rows: Row[]) {
  const base = cgTax(rows, normalOf).tax;
  const extra = (x: number): Row => ({ m: '', isin: 'X', acct: '', buy: FY.start, sell: ASOF, qty: 0, proceeds: 0, cost: 0, gain: x, term: 'lt', type: 'equity', est: false });
  let lo = 0, hi = (R.exemption + R.basic) / 100;
  if (cgTax([...rows, extra(hi * 100)], normalOf).tax - base < 1e-6) return hi * 100;
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (cgTax([...rows, extra(mid * 100)], normalOf).tax - base < 1e-6) lo = mid; else hi = mid - 1; }
  return lo * 100;
}

// Costs from published rates: STT 0.1% each side on delivery, stamp 0.015% on buy, NSE 0.00297% + SEBI 0.0001% per side
// plus 18% GST, DP ₹13.50 + GST per sale; mutual funds: stamp 0.005% on purchase.
const roundTrip = (s: Security, v: number) => (s.listed ? Math.round(v * (0.002 + 0.00015 + 2 * 0.0000307 * 1.18) + 1593) : Math.round(v * 0.00005));
const valueOf = (s: Security, q: number) => Math.round(((s.price ?? 0) * q) / SCALE);
const ltNow = (d: string) => ASOF >= plusMonths(d, 12);
const certain = (l: Lot, s: Security) => !l.est && !(s.taxType === 'equity' && l.date <= R.fmvDate && !s.fmv2018);
// ELSS: three years' lock-in from the allotment date.
const locked = (l: Lot, s: Security) => isElssFund(s) && ASOF < shiftMonths(l.date, 36, 0);

/** Sell `qty` from the front of a queue after skipping `skip` units: rows at today's price. */
function sellFront(m: string, isin: string, acct: string, skip: number, qty: number) {
  const s = sec.get(isin)!, q = queues.get(`${m}|${isin}|${acct}`) ?? [];
  const out: Array<Row & { lot: Lot }> = [];
  let sk = skip, left = qty;
  for (const lot of q) {
    let avail = lot.qty, c = lot.cost;
    if (sk > 0) { const x = Math.min(avail, sk); c -= share(lot.cost, x, lot.qty); avail -= x; sk -= x; if (!avail) continue; }
    if (left <= 0) break;
    const take = Math.min(avail, left), cost0 = take === avail ? c : share(c, take, avail), v = valueOf(s, take);
    const cost = costFor(isin, lot.date, cost0, take, v);
    out.push({ m, isin, acct, buy: lot.date, sell: ASOF, qty: take, proceeds: v, cost, gain: v - cost, term: termOf(isin, lot.date, ASOF), type: typeOf(isin, lot.date), est: lot.est, lot });
    left -= take;
  }
  return { rows: out, short: left };
}

// ---------- compare ----------
const md: string[] = [`# Manual check — profile "${PROFILE}" (${PROFILE === 'high' ? '₹20 L other income' : 'no other income'}), new regime, as of ${ASOF}`, '',
  `Prices: ${process.env.PRICES ? 'live site' : 'repo'} latest.json dated ${prices.date}. ${unreadable} file(s) unreadable or locked. Members are folder order.`, ''];
const issues: string[] = [];
const say = (ok: boolean, what: string, detail: string, member: number, rel?: [number, number]) => {
  const gap = !ok && rel ? ` (hand ${rel[0] > rel[1] ? 'above' : 'below'} app by ${pct(rel[0], rel[1])}${rel[1] === 0 ? ', app is zero' : ''})` : '';
  console.log(`  ${ok ? 'MATCH   ' : 'MISMATCH'} ${what}${gap}`);
  md.push(`- ${ok ? '✅' : '❌'} ${what}: ${detail}`);
  if (!ok) issues.push(`Member ${member}: ${what} — ${detail}`);
};

console.log(`Manual check, profile ${PROFILE}: ${memberDirs.length} members, ${unreadable} unreadable, ${oversold} sales with more units than the history bought (all years)`);
const usedQ = new Map<string, number>();
const gainsBy = new Map<string, Row[]>();
const lossBy = new Map<string, { lossClaim: number; lossRows: Row[]; rows: Row[] }>();
for (const [i] of memberDirs.entries()) {
  const id = `m${i + 1}`, n = i + 1;
  const v = fam.members.find((x) => x.member.id === id)!;
  console.log(`member ${n}:`);
  md.push(`\n## Member ${n} (${memberDirs[i]})`, '');

  // 1. Booked this year, by category, own FIFO vs engine ledger.
  const mineFY = realised.filter((r) => r.m === id && inFY(r.sell));
  const engFY = fam.ledger.realised.filter((r) => r.memberId === id && inFY(r.sellDate));
  for (const [label, term, eq] of [['Shares ST', 'st', true], ['Shares LT', 'lt', true], ['Funds ST', 'st', false], ['Funds LT', 'lt', false]] as const) {
    const a = mineFY.filter((r) => r.term === term && isEq(r.isin) === eq).reduce((x, r) => x + r.gain, 0);
    const b = engFY.filter((r) => r.term === term && isEq(r.isin) === eq).reduce((x, r) => x + r.gain, 0);
    if (a || b) say(near(a, b), `booked ${label} this year (own FIFO vs app)`, `hand ${rs(a)}, app ${rs(b)} (gap ${pct(a, b)})`, n);
  }
  const estRows = mineFY.filter((r) => r.est).length;
  if (estRows) md.push(`- ⚠️ ${estRows} of this year's sales come from lots with a guessed date; their term is assumed (gain → long-term, loss → short-term).`);
  const myAdj = adj.filter((r) => r.m === id).reduce((a, r) => a + r.gain, 0);
  const engAdj = fam.brokerAdjustments.filter((r) => r.memberId === id).reduce((a, r) => a + r.gain, 0);
  if (myAdj || engAdj) say(near(myAdj, engAdj), 'broker Tax P&L correction', `hand ${rs(myAdj)}, app ${rs(engAdj)}`, n);

  // 2. Held units: own FIFO vs engine lots, per security and account.
  let qtyDiff = 0;
  const keys = new Set([...queues.keys(), ...fam.ledger.lots.keys()].filter((k) => k.startsWith(`${id}|`)).map((k) => { const [m, isin, ...a] = k.split('|'); return `${m}|${isin}|${norm(a.join('|'))}`; }));
  for (const k of keys) {
    const mine = (queues.get(k) ?? []).reduce((a, l) => a + l.qty, 0);
    let theirs = 0; for (const [ek, lots] of fam.ledger.lots) { const [m, isin, ...a] = ek.split('|'); if (`${m}|${isin}|${norm(a.join('|'))}` === k) theirs += lots.reduce((x, l) => x + l.qty, 0); }
    if (mine !== theirs) qtyDiff++;
  }
  say(qtyDiff === 0, 'units held per security (own FIFO vs app)', `${qtyDiff} of ${keys.size} differ`, n);

  // 3. Tax so far and free room.
  BIZ = { spec: intraday.get(id) ?? 0, ns: v.business.nonSpeculative };
  if (v.business.nonSpeculative) md.push(`- F&O for the year (broker report, input): ${rs(v.business.nonSpeculative)}`);
  const rows = [...mineFY, ...adj.filter((r) => r.m === id)];
  const myTax = cgTax(rows, normalOf).tax;
  say(near(myTax, v.year.tax), 'tax on gains booked so far', `hand ${rs(myTax)}, app ${rs(v.year.tax)}`, n, [myTax, v.year.tax]);
  if (process.env.DIAG) {
    const eng = fam.booked.filter((r) => r.memberId === id && inFY(r.sellDate)).map((r) => ({ ...r, type: r.taxType as Type, term: r.term } as unknown as Row));
    for (const k of ['eqSt', 'eqLt', 'otherLt', 'slab'] as const) for (const sign of [1, -1]) {
      const sum = (xs: Row[]) => xs.filter((r) => r.type !== 'exempt' && bucket(r) === k && Math.sign(r.gain) === sign).reduce((a, r) => a + r.gain, 0);
      const a = sum(rows), b = sum(eng);
      if (a || b) console.log(`    diag gross ${k} ${sign > 0 ? 'gains' : 'losses'}: ${near(a, b) ? 'same' : `hand ${a > b ? 'above' : 'below'} app by ${pct(a, b)}`}; rows hand ${rows.filter((r) => bucket(r) === k && Math.sign(r.gain) === sign).length}, app ${eng.filter((r) => r.type !== 'exempt' && bucket(r) === k && Math.sign(r.gain) === sign).length}`);
    }
    for (const a of adj.filter((r) => r.m === id)) {
      const sold = realised.filter((r) => r.m === id && r.acct === a.acct && inFY(r.sell) && isEq(r.isin) === (a.type === 'equity'));
      const held = [...queues].filter(([k, q]) => k.startsWith(`${id}|`) && k.endsWith(`|${a.acct}`) && q.length && isEq(k.split('|')[1]!) === (a.type === 'equity')).map(([k]) => sec.get(k.split('|')[1]!)?.taxType);
      console.log(`    diag adjustment ${a.type === 'equity' ? 'shares' : 'funds'} ${a.term} ${a.gain > 0 ? 'adds gain' : 'adds loss'}; fund types sold this year in that account: ${[...new Set(sold.map((r) => r.type))].join(',') || 'none'}; types held there: ${[...new Set(held)].join(',') || 'none'}`);
    }
    console.log(`    diag app tax types this year: ${[...new Set(eng.map((r) => `${r.type}/${r.term}`))].join(', ')}; exempt rows app ${eng.filter((r) => r.type === 'exempt').length}, hand ${rows.filter((r) => r.type === 'exempt').length}; set-off order app ${v.year.setOffOrder.st.join('>')}`);
  }
  const net = cgTax(rows, normalOf).net, ab = v.year.buckets;
  for (const [k, ek] of [['eqSt', 'equitySt'], ['eqLt', 'equityLt'], ['otherLt', 'otherLt'], ['slab', 'slab']] as const)
    if (net[k] || ab[ek]) say(near(net[k], ab[ek]), `net ${k} after set-off`, `hand ${rs(net[k])}, app ${rs(ab[ek])}`, n, [net[k], ab[ek]]);
  const myIntra = intraday.get(id) ?? 0;
  if (myIntra || v.business.intradayDetected) say(near(myIntra, v.business.intradayDetected), 'intraday profit/loss', `hand ${rs(myIntra)}, app ${rs(v.business.intradayDetected)}`, n, [myIntra, v.business.intradayDetected]);
  if (v.year.stLosses || v.year.ltLosses) md.push(`- losses booked this year: ST ${rs(v.year.stLosses)}, LT ${rs(v.year.ltLosses)}; app set-off order ${v.year.setOffOrder.st.join('>')} / ${v.year.setOffOrder.lt.join('>')}`);
  const myRoom = freeRoom(rows);
  const typesFY = new Map<string, number>(); for (const r of mineFY) typesFY.set(`${r.type}/${r.term}`, (typesFY.get(`${r.type}/${r.term}`) ?? 0) + 1);
  console.log(`  sales this year by tax type: ${[...typesFY].map(([k, c]) => `${k} ${c}`).join(', ')}; app 'type not known' gain ${v.year.unchecked ? 'non-zero' : 'zero'}`);
  if (process.env.DIAG) console.log(`    diag room: app exemption used ${pct(v.year.exemptionUsed, Math.min(net.eqLt, R.exemption))} off hand's; app room.free ${near(v.year.room.free, R.exemption - v.year.exemptionUsed) ? '= 1.25 L - used' : 'is capped below 1.25 L - used'}; bonus free ${v.year.bonus.free ? 'non-zero' : 'zero'}; termUnknown rows ${fam.booked.filter((r) => r.memberId === id && inFY(r.sellDate) && r.termUnknown).length}; hand eqLt ${net.eqLt > R.exemption ? 'above' : 'within'} exemption`);
  const appRoom = v.year.room.free + v.year.bonus.free;
  say(near(myRoom, appRoom), 'tax-free room left (exemption + basic)', `hand ${rs(myRoom)}, app ${rs(appRoom)}`, n, [myRoom, appRoom]);

  // 4. Moves: each one's units, gain, cost and saving recomputed from own lots.
  const mv = fam.moves.filter((m) => ('fromId' in m ? m.fromId === id || m.toId === id : m.memberId === id) && m.kind !== 'place_sip' && m.kind !== 'place_holding');
  const gainIn: Row[] = [];
  let lossClaim = 0;
  const lossRows: Row[] = [];
  for (const m of fam.moves.filter((x) => (x.kind === 'harvest_gain' || x.kind === 'gift' || (x.kind === 'switch_direct' && x.taxFreeGain > 0) || x.kind === 'harvest_loss') && ('fromId' in x ? x.fromId : x.memberId) === id)) {
    const s = sec.get(m.isin)!, acct = norm(m.account), k = `${id}|${m.isin}|${acct}`;
    const { rows: r, short } = sellFront(id, m.isin, acct, usedQ.get(k) ?? 0, m.qty);
    const gain = r.reduce((a, x) => a + x.gain, 0);
    const label = `${m.kind} ${m.name}${m.kind === 'gift' ? ` → member ${m.toId.slice(1)}` : ''}`;
    if (m.kind === 'harvest_loss') {
      // Loss shown is the part used; the units sold may book a little more (rounded up to a whole unit).
      const ok = short === 0 && -gain >= m.loss - 100 && r.every((x) => certain(x.lot, s) && !locked(x.lot, s));
      say(ok, `${m.kind} units and loss`, `${label}: ${m.qty / SCALE} units; hand loss ${rs(-gain)}, app ${rs(m.loss)}; lots ${r.map((x) => `${x.buy} ${x.term}`).join(', ')}`, n);
      lossClaim += m.taxAvoided; lossRows.push(...r);
    } else {
      const g = taxFreeGainOf(m);
      const allLt = r.every((x) => ltNow(x.buy) && certain(x.lot, s) && !locked(x.lot, s));
      say(short === 0 && near(gain, g, 100 + m.qty / SCALE) && allLt, `${m.kind} gain from long-term known lots`, `${label}: ${m.qty / SCALE} units, value ${rs(m.value)}; hand gain ${rs(gain)}, app ${rs(g)}; all lots long-term & known: ${allLt}`, n, [gain, g]);
      if (m.kind !== 'switch_direct') {
        const c = m.kind === 'gift' ? roundTrip(s, m.value) + Math.round(m.value * 0.00015 + 2500) : roundTrip(s, m.value);
        say(Math.abs(c - m.costs) <= Math.max(200, c * 0.02), `${m.kind} trading costs`, `${label}: hand ${rs(c)}, app ${rs(m.costs)}`, n);
        say(near(Math.round(g * 0.13), m.taxAvoided), `${m.kind} later tax avoided = gain × 13%`, `${label}: hand ${rs(g * 0.13)}, app ${rs(m.taxAvoided)}`, n);
      }
      const to = 'toId' in m ? m.toId : id;
      gainIn.push({ ...r[0]!, m: to, gain, term: 'lt', type: 'equity' }); // gift: the receiver books the gain (s.49, s.2(42A))
    }
    usedQ.set(k, (usedQ.get(k) ?? 0) + m.qty);
  }
  const heldNoPrice = v.holdings.filter((h) => h.price == null).length;
  const oldPrice = v.holdings.filter((h) => { const p = sec.get(h.isin)?.priceDate; return h.price != null && p && p < plusMonths(ASOF, -1); }).length;
  const ltUncertain = v.holdings.reduce((a, h) => a + h.lots.filter((l) => !l.certain).length, 0);
  console.log(`  holdings ${v.holdings.length}: without a price ${heldNoPrice}; price over a month old ${oldPrice}; lots with guessed date/cost (never used for moves) ${ltUncertain}; oversold sales this year ${realised.length ? fam.ledger.warnings.filter((w) => w.memberId === id && inFY(w.date)).length : 0}`);
  const kinds = new Map<string, number>();
  for (const h of v.holdings.filter((x) => x.price == null)) { const k = h.isin.startsWith('SYM:') ? 'no ISIN (symbol only)' : h.isin.startsWith('INF') ? 'fund ISIN' : h.isin.startsWith('INE') ? 'share/ETF ISIN' : 'other ISIN'; kinds.set(k, (kinds.get(k) ?? 0) + 1); }
  if (kinds.size) console.log(`  unpriced by kind: ${[...kinds].map(([k, c]) => `${k} ${c}`).join(', ')}; of them long-term lots at known cost: ${v.holdings.filter((x) => x.price == null).reduce((a, h) => a + h.lots.filter((l) => l.certain && l.term === 'lt').length, 0)}`);
  md.push(`- Holdings without a price (no moves possible): ${v.holdings.filter((h) => h.price == null).map((h) => h.name).join(', ') || 'none'}`);
  md.push(`- Moves shown for this member: ${mv.map((m) => m.kind).join(', ') || 'none'}`);
  gainsBy.set(id, gainIn);
  lossBy.set(id, { lossClaim, lossRows, rows });
}

// 5. Family-wide: moves never create tax; loss savings as claimed; room filled when gains are there.
console.log('family:');
md.push('\n## Whole family', '');
const allGains = [...gainsBy.values()].flat();
for (const [i] of memberDirs.entries()) {
  const id = `m${i + 1}`, n = i + 1;
  BIZ = { spec: intraday.get(id) ?? 0, ns: fam.members.find((x) => x.member.id === id)!.business.nonSpeculative };
  const { lossClaim, lossRows, rows } = lossBy.get(id)!;
  const inGains = allGains.filter((r) => r.m === id);
  const before = cgTax(rows, normalOf).tax, after = cgTax([...rows, ...inGains], normalOf).tax;
  const g = inGains.reduce((a, r) => a + r.gain, 0);
  // Carry-forward loss before and after the moves (s.70: this year's losses must absorb this year's gains first).
  const cf = (rs0: Row[]) => {
    let stL = 0, ltL = 0; const gains: B = { eqSt: 0, eqLt: 0, otherLt: 0, slab: 0 };
    for (const r of rs0) { if (r.type === 'exempt') continue; const k = bucket(r); if (r.gain >= 0) gains[k] += r.gain; else if (k === 'eqLt' || k === 'otherLt') ltL -= r.gain; else stL -= r.gain; }
    const ltLeft = Math.max(0, ltL - gains.eqLt - gains.otherLt);
    const gLeft = gains.eqSt + gains.slab + Math.max(0, gains.eqLt + gains.otherLt - ltL);
    return { st: Math.max(0, stL - gLeft), lt: ltLeft };
  };
  const cfBefore = cf(rows), cfAfter = cf([...rows, ...inGains]);
  const eaten = cfBefore.st + cfBefore.lt - cfAfter.st - cfAfter.lt;
  say(eaten === 0, `member ${n}: moves leave the loss carried forward untouched`, `carried forward before moves ST ${rs(cfBefore.st)} LT ${rs(cfBefore.lt)}; after ST ${rs(cfAfter.st)} LT ${rs(cfAfter.lt)}; app says ST ${rs(fam.members.find((x) => x.member.id === id)!.year.lossCarriedForward.st)} before`, n, [eaten, 0]);
  if (eaten) {
    const vv = fam.members.find((x) => x.member.id === id)!;
    const bookedM = fam.booked.filter((r) => r.memberId === id);
    const extra = inGains.map((r) => ({ memberId: id, isin: 'X', account: '', buyDate: FY.start, sellDate: ASOF, qty: 0, proceeds: 0, cost: 0, gain: r.gain, term: 'lt' as const, taxType: 'equity' as const }));
    const appAfter = summariseYear(vv.member, [...bookedM, ...extra], FY_2026_27, vv.business).lossCarriedForward;
    const b0 = vv.year.lossCarriedForward;
    console.log(`    app carry-forward before moves: ST ${b0.st ? 'yes' : 'none'}, LT ${b0.lt ? 'yes' : 'none'}; after the moves: ST down ${pct(b0.st - appAfter.st, b0.st)}, LT down ${pct(b0.lt - appAfter.lt, b0.lt)}; hand before ST ${near(cfBefore.st, b0.st) ? 'same' : 'differs'}, LT ${near(cfBefore.lt, b0.lt) ? 'same' : 'differs'}`);
    const r = (x: number) => (x / g).toFixed(3);
    console.log(`    ratios to moves' gain G: app cf LT before ${r(b0.lt)}, after ${r(appAfter.lt)}; hand cf LT before ${r(cfBefore.lt)}, after ${r(cfAfter.lt)}; hand cf ST before ${r(cfBefore.st)} after ${r(cfAfter.st)}; hand room ${r(freeRoom(rows))}; app room ${r(vv.year.room.free)}; app eqLt net ${r(vv.year.buckets.equityLt)}; app ltLosses ${r(vv.year.ltLosses)} ltGains ${r(vv.year.ltGains)}`);
    console.log(`    of the gain the moves book, ${pct(b0.st + b0.lt - appAfter.st - appAfter.lt, g)} is soaked up by the carried loss (app's own figures); the app's room headline counts the whole gain as using the ₹1.25 L exemption`);
  }
  if (eaten) console.log(`    moves use up ${pct(eaten, cfBefore.st + cfBefore.lt)} of the loss that would carry forward; that is ${pct(eaten, g)} of the gain the moves book`);
  say(after === before, `member ${n}: gains moved into room add no tax`, `${rs(g)} booked by moves; tax ${rs(before)} → ${rs(after)}`, n);
  if (lossRows.length) {
    const withLoss = cgTax([...rows, ...inGains, ...lossRows], normalOf).tax;
    if (process.env.DIAG) {
      const vv = fam.members.find((x) => x.member.id === id)!;
      const lm = fam.moves.filter((x) => x.kind === 'harvest_loss' && x.memberId === id) as Array<Extract<Move, { kind: 'harvest_loss' }>>;
      const lossSum = lm.reduce((a, x) => a + x.loss, 0), handLoss = -lossRows.reduce((a, r) => a + r.gain, 0);
      const r2 = (x: number) => (x / lossSum).toFixed(3);
      const netAll = cgTax([...rows, ...inGains, ...lossRows], normalOf).net, net0 = cgTax([...rows, ...inGains], normalOf).net;
      console.log(`    diag loss moves ${lm.length} (terms ${lm.map((x) => x.term).join(',')}); ratios to app loss total: hand loss sold ${r2(handLoss)}, app stTaxable ${r2(vv.plan.stTaxable)}, ltTaxable ${r2(vv.plan.ltTaxable)}, app claim ${r2(lossClaim)}, hand saving ${r2(after - withLoss)}; hand net before eqSt ${r2(net0.eqSt)} eqLt ${r2(net0.eqLt)} slab ${r2(net0.slab)} otherLt ${r2(net0.otherLt)}; after eqSt ${r2(netAll.eqSt)} eqLt ${r2(netAll.eqLt)} slab ${r2(netAll.slab)}; loss rows ST ${lossRows.filter((r) => r.term === 'st').length} LT ${lossRows.filter((r) => r.term === 'lt').length}`);
    }
    say(near(after - withLoss, lossClaim, Math.max(100, lossClaim * 0.01)), `member ${n}: loss moves save what they say`, `hand ${rs(after - withLoss)}, app ${rs(lossClaim)}`, n, [after - withLoss, lossClaim]);
  }
  // Room left unused while own long-term known gains exist (the app needs ≥ ₹1,000 gain and saving per move).
  const room = freeRoom(rows) - g;
  let avail = 0;
  for (const [k, q] of queues) {
    if (!k.startsWith(`${id}|`)) continue;
    const isin = k.split('|')[1]!, s = sec.get(isin);
    if (!s || s.price == null || s.taxType !== 'equity' || isClosedScheme(s)) continue;
    let skip = usedQ.get(k) ?? 0, run = 0, best = 0;
    for (const lot of q) {
      if (skip >= lot.qty) { skip -= lot.qty; continue; }
      const qty = lot.qty - skip; skip = 0;
      if (!ltNow(lot.date) || !certain(lot, s) || locked(lot, s)) break;
      run += valueOf(s, qty) - costFor(isin, lot.date, share(lot.cost, qty, lot.qty), qty, valueOf(s, qty));
      best = Math.max(best, run);
    }
    avail += best;
  }
  say(!(room > 50_000_00 && avail > 50_000_00), `member ${n}: no big room left unused next to harvestable gains`, `room left after moves ${rs(room)}; own long-term known gain still harvestable ${rs(avail)}`, n);
}

md.push('\n## Issues', '', ...(issues.length ? issues.map((x) => `- ${x}`) : ['- none']));
writeFileSync(join(dir, `manual-check-${PROFILE}.md`), md.join('\n') + '\n');
console.log(`\n${issues.length} mismatches. Full report with figures: data/private/manual-check-${PROFILE}.md (private, git-ignored)`);
