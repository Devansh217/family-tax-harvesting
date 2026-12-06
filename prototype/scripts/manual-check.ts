/**
 * Independent hand-check of the Plan on the real statement files (git-ignored private folder, one subfolder per
 * member). Reads the files with the app's own readers and holdings-first replay (the input), then redoes the tax math
 * with its own code: FIFO lots, grandfathering, terms, set-off, ₹1.25 L exemption, basic-exemption room, slab tax,
 * and each suggested move's gain, cost and saving. Compares with computeFamily.
 *
 * Used by the real-data test suite (`scripts/realdata.test.ts`, `npm run test:realdata`) and as a script:
 *
 *   npx vite-node scripts/manual-check.ts                # members on ₹20 L other income (new regime)
 *   PROFILE=none npx vite-node scripts/manual-check.ts   # members with no other income (basic-exemption room)
 *
 * Privacy (GUARDRAILS §4): console and test output carry check names, match / no match, the direction of a gap and
 * counts only. No amounts, no ratios or percentages (a ratio to a fixed figure such as ₹1.25 L gives the amount back).
 * Everything else goes to the report `manual-check-<profile>.md` in the private folder.
 *
 * Prices: the live site's files (with its nightly shares.json), cached for a day under node_modules/.cache. PRICES=<dir>
 * overrides. The repo's public/prices has no shares.json, so it leaves symbols unresolved and is not used.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import readXlsxFile from 'read-excel-file/node';
import { xlsRows } from '../src/ui/readers';
import { cellText, extractItems, linesOf, parseCSV, parsePdfStatement, readSoldLots, isAngelTrades, parseAngelTrades, readHoldings, resolveNames, isZerodhaHoldings, isZerodhaTaxPnl, parseZerodhaHoldings, parseTablePreview, parseZerodhaTaxPnl, PdfPasswordError, previewRows, previewTable, type PdfJsLike, type ParseResult } from '../src/parsers';
import { addMonths } from '../src/engine/dates';
import { computeFamily, countingSummaries, taxFreeGainOf } from '../src/engine/family';
import { FY_2026_27 } from '../src/engine/rules';
import { effectiveTxnsWithNotes } from '../src/engine/openingLots';
import { withFunds, withPrices } from '../src/engine/market';
import { isClosedScheme, isElssFund } from '../src/engine/categories';
import { applyImport, emptyState, guessAccount, type AppState } from '../src/store';
import { QTY_SCALE, type Security, type Txn } from '../src/engine/types';

export type Profile = 'high' | 'none';
/** One comparison. `what` and `gap` are safe to print; `detail` (figures, names) goes to the private report only. */
export interface Check { member: number | null; what: string; ok: boolean; gap: string; detail: string; known?: string }
export interface CheckRun { profile: Profile; checks: Check[]; counts: string[]; md: string }

// The private folder of the main checkout, also from a worktree.
const repoRoot = resolve(execFileSync('git', ['-C', import.meta.dirname, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim(), '..');
export const PRIVATE_DIR = join(repoRoot, 'data', 'private');
const memberDirsOf = () => readdirSync(PRIVATE_DIR).filter((f) => !f.startsWith('.') && statSync(join(PRIVATE_DIR, f)).isDirectory()).sort();
export const hasPrivateData = () => existsSync(PRIVATE_DIR) && memberDirsOf().length > 0;

const LIVE = 'https://devansh217.github.io/family-tax-harvesting/prices/';
const PRICE_FILES = ['shares.json', 'latest.json', 'funds.json'];
async function pricesDir(): Promise<string> {
  if (process.env.PRICES) return process.env.PRICES;
  const dir = resolve(import.meta.dirname, '../node_modules/.cache/realdata-prices');
  const fresh = PRICE_FILES.every((f) => existsSync(join(dir, f)) && Date.now() - statSync(join(dir, f)).mtimeMs < 20 * 3600_000);
  if (fresh) return dir;
  mkdirSync(dir, { recursive: true });
  for (const f of PRICE_FILES) {
    const res = await fetch(LIVE + f, { cache: 'no-store' });
    if (!res.ok) throw new Error(`Could not fetch the live ${f} (${res.status}); set PRICES=<folder> to use local copies`);
    writeFileSync(join(dir, f), await res.text());
  }
  return dir;
}

const FY = { start: FY_2026_27.start, end: FY_2026_27.end };
const today = new Date().toISOString().slice(0, 10);
const ASOF = today > FY.end ? FY.end : today;
const SCALE = QTY_SCALE;
const L = 1_00_000_00;
const rs = (p: number) => `₹${Math.round(p / 100).toLocaleString('en-IN')}`;
const pct = (a: number, b: number) => (b === 0 ? (a === 0 ? '0%' : '100%') : `${((Math.abs(a - b) / Math.abs(b)) * 100).toFixed(2)}%`);
const near = (a: number, b: number, tol = 100) => Math.abs(a - b) <= tol; // ₹1 by default
const norm = (a?: string) => (a ?? '').trim().toLowerCase();
const extOf = (f: string) => (f.includes('.') ? f.slice(f.lastIndexOf('.')).toLowerCase() : '(none)');

// ---------- input: the app's readers and replay (the same as check-private) ----------
const readBook = async (path: string) => (path.toLowerCase().endsWith('.xls') ? xlsRows(new Uint8Array(readFileSync(path)))
  : (await readXlsxFile(path)).map((s) => ({ sheet: s.sheet, data: s.data as unknown[][] })));
async function readStatement(path: string, shares: unknown): Promise<ParseResult | null> {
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
      if (isAngelTrades(sheets)) return resolveNames(parseAngelTrades(sheets), shares as never);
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

interface Loaded { st: AppState; memberDirs: string[]; unreadable: string[]; px: string }
let loading: Promise<Loaded> | null = null;
/** Reads every member's files once (both profiles reuse it). */
function loadFamily(): Promise<Loaded> {
  loading ??= (async () => {
    const px = await pricesDir();
    const shares = JSON.parse(readFileSync(join(px, 'shares.json'), 'utf8'));
    const memberDirs = memberDirsOf();
    let st: AppState = emptyState();
    const unreadable: string[] = [];
    for (const [i, d] of memberDirs.entries()) {
      const id = `m${i + 1}`;
      st = { ...st, members: [...st.members, { id, name: `Member ${i + 1}`, relation: 'self', age: 40, regime: 'new', income: [] }] };
      for (const f of readdirSync(join(PRIVATE_DIR, d)).filter((x) => !x.startsWith('.') && statSync(join(PRIVATE_DIR, d, x)).isFile()).sort()) {
        if (/^manual-check-/.test(f)) continue;
        // An unexpected reader error could carry the file path (a member's folder name): count it, never print it.
        const r = await readStatement(join(PRIVATE_DIR, d, f), shares).catch(() => null);
        if (!r) { unreadable.push(`member ${i + 1}: 1 file unreadable or locked (${extOf(f)})`); continue; }
        st = applyImport(st, id, f, r, { account: guessAccount(f, r.format) || undefined, openingDate: addMonths(ASOF, -13) });
      }
    }
    return { st, memberDirs, unreadable, px };
  })();
  return loading;
}

/** Runs every check for one income profile. Pure apart from reading the files and prices. */
export async function runCheck(profile: Profile): Promise<CheckRun> {
  const { st: base, memberDirs, unreadable, px } = await loadFamily();
  const income = profile === 'high' ? [{ kind: 'other' as const, amount: 20 * L, from: 'manual' as const }] : [];
  const st: AppState = { ...base, members: base.members.map((m) => ({ ...m, income })) };
  const prices = JSON.parse(readFileSync(join(px, 'latest.json'), 'utf8'));
  const funds = JSON.parse(readFileSync(join(px, 'funds.json'), 'utf8'));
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
    const t = (sec.get(isin)?.taxType ?? 'equity') as Type;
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
  const inFY = (d: string) => d >= FY.start && d <= FY.end;
  const isEq = (isin: string) => sec.get(isin)?.listed ?? true;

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
    if (inFY(g[0]!.date)) intraday.set(m, (intraday.get(m) ?? 0) + share(s.reduce((a, t) => a + t.amount, 0), mq, sq) - share(b.reduce((a, t) => a + t.amount, 0), mq, bq));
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

  // A correction is equity only when at least one sale of its kind (listed or fund) was made there this year and every one was equity (#190, #196), or when
  // it lowers gains; else of unknown type (#190), read every way in cgTax and freeRoom.
  const soldAllEquity = (m: string, acct: string, eq: boolean) => {
    const f = realised.filter((r) => r.m === m && r.acct === acct && inFY(r.sell) && isEq(r.isin) === eq);
    // Shares lines: only a listed sale that is not equity makes it unknown (#196); fund lines need a known equity sale (#190).
    return f.every((r) => r.type === 'equity') && (eq || f.length > 0);
  };
  // Broker totals win where history is incomplete: own correction per Tax P&L that covers this year.
  const adj: Row[] = [];
  const pnls = countingSummaries(st.brokerSummaries).filter((b) => (b.summary.from ?? FY.start) <= FY.end && (b.summary.to ?? FY.end) >= FY.start);
  const catsOf = (s: (typeof pnls)[number]['summary']): Array<[string, number | null, 'st' | 'lt', boolean]> => [
    ['Shares, short-term', s.equityShortTerm, 'st', true], ['Shares, long-term', s.equityLongTerm, 'lt', true],
    ['Mutual funds, short-term', s.mfShortTerm, 'st', false], ['Mutual funds, long-term', s.mfLongTerm, 'lt', false]];
  for (const b of pnls) {
    const from = b.summary.from ?? FY.start, to = b.summary.to ?? FY.end;
    for (const [, broker, term, eq] of catsOf(b.summary)) {
      if (broker == null) continue;
      const mine = realised.filter((r) => r.m === b.memberId && r.acct === norm(b.account) && r.sell >= from && r.sell <= to && r.term === term && isEq(r.isin) === eq).reduce((a, r) => a + r.gain, 0);
      const diff = broker - mine;
      if (Math.abs(diff) > Math.max(100, Math.abs(broker) * 0.0005)) adj.push({ m: b.memberId, isin: 'ADJ', acct: norm(b.account), buy: FY.start, sell: to, qty: 0, proceeds: 0, cost: 0, gain: diff, term, ...(diff < 0 || soldAllEquity(b.memberId, norm(b.account), eq) ? { type: 'equity' } : { type: 'check' }), est: false });
    }
  }

  // Tax: new regime, resident individual under 60 (as the replay's members).
  type B = { eqSt: number; eqLt: number; otherLt: number; slab: number };
  const ZERO: B = { eqSt: 0, eqLt: 0, otherLt: 0, slab: 0 };
  const slabTaxNew = (inc: number) => {
    const br: Array<[number, number]> = [[4, 0], [8, 0.05], [12, 0.1], [16, 0.15], [20, 0.2], [24, 0.25], [Infinity, 0.3]];
    let t = 0, lo = 0;
    for (const [hi, r] of br) { const top = Math.min(inc, hi * L); if (top > lo) t += (top - lo) * r; if (inc <= hi * L) break; lo = hi * L; }
    return t;
  };
  let exact = false; // unrounded tax, so room is not overstated by the rupee rounding
  function totalTax(normal: number, g: B) {
    const slabInc = normal + g.slab, total = slabInc + g.eqSt + g.eqLt + g.otherLt;
    let gap = Math.max(0, R.basic - slabInc);
    const use = (x: number) => { const u = Math.min(x, gap); gap -= u; return x - u; };
    const st = use(g.eqSt), lt = use(Math.max(0, g.eqLt - R.exemption)), oth = use(g.otherLt);
    let slab = slabTaxNew(slabInc);
    if (total <= R.line) slab -= Math.min(slab, R.rebateMax);
    const special = st * R.stRate + (lt + oth) * R.ltRate;
    const relief = total > R.line ? Math.min(slab, Math.max(0, slab + special - (total - R.line))) : 0;
    const t = (slab + special - relief) * (1 + R.cess);
    return exact ? t : Math.round(t / 100) * 100;
  }
  const bucket = (r: Row): keyof B => (r.type === 'equity' ? (r.term === 'lt' ? 'eqLt' : 'eqSt') : r.type === 'other_lt' && r.term === 'lt' ? 'otherLt' : 'slab');
  let biz = { spec: 0, ns: 0 }; // this member's intraday (own) and F&O (broker report) for the year
  const normalOf = profile === 'high' ? 20 * L : 0;
  const perms = (xs: Array<keyof B>): Array<Array<keyof B>> => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])));
  const ST_ORDERS = perms(['slab', 'eqSt', 'otherLt', 'eqLt']);
  // s.70–74: ST losses against any gain, LT losses only against LT gains; F&O loss against gains too (s.71). Lowest tax.
  // A sale of unknown fund type (#190) is read as each type it could be, as the engine does: the highest tax, the least room.
  const readings = (rows: Row[]) => (['slab', 'equity'] as const).flatMap((st) => (['slab', 'equity', 'other_lt'] as const)
    .map((lt) => rows.map((r): Row => (r.type === 'check' ? { ...r, type: r.term === 'st' ? st : lt } : r))));
  function cgTax(rows: Row[]): { tax: number; net: B } {
    if (rows.some((r) => r.type === 'check')) return readings(rows).map(cgTax).reduce((a, x) => (x.tax > a.tax ? x : a));
    let spec = biz.spec, ns = biz.ns;
    if (ns < 0 && spec > 0) { const u = Math.min(-ns, spec); ns += u; spec -= u; }
    const normal = normalOf + Math.max(0, spec) + Math.max(0, ns); // an intraday loss stays out (s.73)
    const gains: B = { ...ZERO };
    let stL = 0, ltL = 0;
    for (const r of rows) {
      if (r.type === 'exempt') continue;
      const k = bucket(r);
      if (r.gain >= 0) gains[k] += r.gain; else if (k === 'eqLt' || k === 'otherLt') ltL -= r.gain; else stL -= r.gain;
    }
    let best = Infinity, bestNet = gains;
    for (const ltOrder of [['otherLt', 'eqLt'], ['eqLt', 'otherLt']] as Array<Array<keyof B>>) for (const stOrder of ST_ORDERS) {
      const n = { ...gains }; let a = ltL, b = stL, f = Math.max(0, -ns);
      for (const k of ltOrder) { const u = Math.min(a, n[k]); n[k] -= u; a -= u; }
      for (const k of stOrder) { const u = Math.min(b, n[k]); n[k] -= u; b -= u; }
      for (const k of stOrder) { const u = Math.min(f, n[k]); n[k] -= u; f -= u; }
      const t = totalTax(normal, n) - totalTax(normal, ZERO);
      if (t < best) { best = t; bestNet = n; }
    }
    return { tax: best, net: bestNet };
  }
  // Largest extra LT equity gain that adds no tax, to the rupee (tax never falls as gains rise).
  function freeRoom(rows: Row[]): number {
    if (rows.some((r) => r.type === 'check')) return Math.min(...readings(rows).map(freeRoom));
    exact = true;
    try {
      const base = cgTax(rows).tax;
      const extra = (x: number): Row => ({ m: '', isin: 'X', acct: '', buy: FY.start, sell: ASOF, qty: 0, proceeds: 0, cost: 0, gain: x, term: 'lt', type: 'equity', est: false });
      const free = (rupees: number) => cgTax([...rows, extra(rupees * 100)]).tax - base < 1e-6;
      let lo = 0, hi = (R.exemption + R.basic) / 100;
      while (free(hi) && hi < 1e10) hi *= 2; // a carried loss can make room bigger than exemption + basic
      while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (free(mid)) lo = mid; else hi = mid - 1; }
      return lo * 100;
    } finally { exact = false; }
  }
  // Losses left to carry forward (s.70: this year's losses absorb this year's gains first).
  const carried = (rows: Row[]) => {
    let stL = 0, ltL = 0; const g: B = { ...ZERO };
    for (const r of rows) { if (r.type === 'exempt') continue; const k = bucket(r); if (r.gain >= 0) g[k] += r.gain; else if (k === 'eqLt' || k === 'otherLt') ltL -= r.gain; else stL -= r.gain; }
    const lt = Math.max(0, ltL - g.eqLt - g.otherLt);
    return { st: Math.max(0, stL - (g.eqSt + g.slab + Math.max(0, g.eqLt + g.otherLt - ltL))), lt };
  };

  // Costs from published rates: STT 0.1% each side on delivery, stamp 0.015% on buy, NSE 0.00297% + SEBI 0.0001% per side
  // plus 18% GST, DP ₹13.50 + GST per sale; mutual funds: stamp 0.005% on purchase.
  const roundTrip = (s: Security, v: number) => (s.listed ? Math.round(v * (0.002 + 0.00015 + 2 * 0.0000307 * 1.18) + 1593) : Math.round(v * 0.00005));
  const valueOf = (s: Security, q: number) => Math.round(((s.price ?? 0) * q) / SCALE);
  const ltNow = (d: string) => ASOF >= plusMonths(d, 12);
  const certain = (l: Lot, s: Security) => !l.est && !(s.taxType === 'equity' && l.date <= R.fmvDate && !s.fmv2018);
  const locked = (l: Lot, s: Security) => isElssFund(s) && ASOF < shiftMonths(l.date, 36, 0); // ELSS: three-year lock-in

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
  const checks: Check[] = [];
  const counts: string[] = [...unreadable];
  const md: string[] = [`# Manual check — profile "${profile}" (${profile === 'high' ? '₹20 L other income' : 'no other income'}), new regime, as of ${ASOF}`, '',
    `Prices dated ${prices.date}. ${unreadable.length} file(s) unreadable or locked. Members are folder order.`, ''];
  const dir = (a: number, b: number) => (a > b ? 'hand above app' : 'hand below app');
  const say = (member: number | null, ok: boolean, what: string, detail: string, rel?: [number, number], known?: string) => {
    checks.push({ member, what, ok, gap: !ok && rel ? dir(rel[0], rel[1]) : '', detail, ...(known ? { known } : {}) });
    md.push(`- ${ok ? '✅' : known ? '⚠️' : '❌'} ${what}: ${detail}${!ok && rel ? ` (gap ${pct(rel[0], rel[1])})` : ''}${!ok && known ? ` — known issue ${known}` : ''}`);
  };
  counts.push(`${memberDirs.length} members; ${oversold} sales with more units than the history bought (all years)`);

  const usedQ = new Map<string, number>();
  const gainsBy = new Map<string, Row[]>();
  const lossBy = new Map<string, { lossClaim: number; lossRows: Row[]; rows: Row[] }>();
  for (const [i] of memberDirs.entries()) {
    const id = `m${i + 1}`, n = i + 1;
    const v = fam.members.find((x) => x.member.id === id)!;
    md.push(`\n## Member ${n} (${memberDirs[i]})`, '');

    // 1. Booked this year, by category, own FIFO vs engine ledger.
    const mineFY = realised.filter((r) => r.m === id && inFY(r.sell));
    const engFY = fam.ledger.realised.filter((r) => r.memberId === id && inFY(r.sellDate));
    for (const [label, term, eq] of [['shares short-term', 'st', true], ['shares long-term', 'lt', true], ['funds short-term', 'st', false], ['funds long-term', 'lt', false]] as const) {
      const a = mineFY.filter((r) => r.term === term && isEq(r.isin) === eq).reduce((x, r) => x + r.gain, 0);
      const b = engFY.filter((r) => r.term === term && isEq(r.isin) === eq).reduce((x, r) => x + r.gain, 0);
      if (a || b) say(n, near(a, b), `booked ${label} gains this year match own FIFO`, `hand ${rs(a)}, app ${rs(b)}`, [a, b]);
    }
    const estRows = mineFY.filter((r) => r.est).length;
    if (estRows) md.push(`- ⚠️ ${estRows} of this year's sales come from lots with a guessed date; their term is assumed (gain → long-term, loss → short-term).`);

    // Broker totals win (GUARDRAILS §1): after the correction, booked gains equal each Tax P&L covering this year.
    const myAdj = adj.filter((r) => r.m === id).reduce((a, r) => a + r.gain, 0);
    const engAdj = fam.brokerAdjustments.filter((r) => r.memberId === id).reduce((a, r) => a + r.gain, 0);
    if (myAdj || engAdj) say(n, near(myAdj, engAdj), 'broker Tax P&L correction matches', `hand ${rs(myAdj)}, app ${rs(engAdj)}`, [myAdj, engAdj]);
    for (const b of pnls.filter((x) => x.memberId === id)) {
      const from = b.summary.from ?? FY.start, to = b.summary.to ?? FY.end;
      for (const [label, broker, term, eq] of catsOf(b.summary)) {
        if (broker == null) continue;
        const ours = fam.ledger.realised.filter((r) => r.memberId === id && norm(r.account) === norm(b.account) && r.sellDate >= from && r.sellDate <= to && r.term === term && isEq(r.isin) === eq).reduce((a, r) => a + r.gain, 0)
          + fam.brokerAdjustments.filter((a) => a.memberId === id && norm(a.account) === norm(b.account) && a.label === label).reduce((a, x) => a + x.gain, 0);
        say(n, Math.abs(ours - broker) <= Math.max(100, Math.abs(broker) * 0.0005), `booked ${label.toLowerCase()} equals the broker's Tax P&L`, `app ${rs(ours)}, broker ${rs(broker)}`, [ours, broker]);
      }
    }

    // 2. Held units: own FIFO vs engine lots, per security and account.
    let qtyDiff = 0;
    const keyOf = (k: string) => { const [m, isin, ...a] = k.split('|'); return `${m}|${isin}|${norm(a.join('|'))}`; };
    const keys = new Set([...queues.keys(), ...fam.ledger.lots.keys()].filter((k) => k.startsWith(`${id}|`)).map(keyOf));
    for (const k of keys) {
      const mine = (queues.get(k) ?? []).reduce((a, l) => a + l.qty, 0);
      let theirs = 0; for (const [ek, lots] of fam.ledger.lots) if (keyOf(ek) === k) theirs += lots.reduce((x, l) => x + l.qty, 0);
      if (mine !== theirs) qtyDiff++;
    }
    say(n, qtyDiff === 0, 'units held per security match own FIFO', `${qtyDiff} of ${keys.size} differ`);

    // 3. Tax so far, net gains per bucket, intraday and free room.
    biz = { spec: intraday.get(id) ?? 0, ns: v.business.nonSpeculative };
    if (v.business.nonSpeculative) md.push(`- F&O for the year (broker report, input): ${rs(v.business.nonSpeculative)}`);
    const rows = [...mineFY, ...adj.filter((r) => r.m === id)];
    const { tax: myTax, net } = cgTax(rows);
    say(n, near(myTax, v.year.tax), 'tax on gains booked so far', `hand ${rs(myTax)}, app ${rs(v.year.tax)}`, [myTax, v.year.tax]);
    const ab = v.year.buckets;
    for (const [k, ek, label] of [['eqSt', 'equitySt', 'equity short-term'], ['eqLt', 'equityLt', 'equity long-term'], ['otherLt', 'otherLt', 'other long-term'], ['slab', 'slab', 'slab-taxed']] as const)
      if (net[k] || ab[ek]) say(n, near(net[k], ab[ek]), `net ${label} gain after set-off`, `hand ${rs(net[k])}, app ${rs(ab[ek])}`, [net[k], ab[ek]]);
    const myIntra = intraday.get(id) ?? 0;
    if (myIntra || v.business.intradayDetected) say(n, near(myIntra, v.business.intradayDetected), 'intraday profit or loss', `hand ${rs(myIntra)}, app ${rs(v.business.intradayDetected)}`, [myIntra, v.business.intradayDetected]);
    const typesFY = new Map<string, number>(); for (const r of mineFY) typesFY.set(`${r.type}/${r.term}`, (typesFY.get(`${r.type}/${r.term}`) ?? 0) + 1);
    md.push(`- Sales this year by tax type: ${[...typesFY].map(([k, c]) => `${k} ${c}`).join(', ') || 'none'}; losses booked ST ${rs(v.year.stLosses)}, LT ${rs(v.year.ltLosses)}; app set-off order ${v.year.setOffOrder.st.join('>')} / ${v.year.setOffOrder.lt.join('>')}`);
    const myRoom = freeRoom(rows);
    const appRoom = v.year.room.free + v.year.bonus.free;
    const cf0 = carried(rows);
    // Safety: the app never shows more room than really adds no tax. Exact match, except where a carried loss can
    // absorb gains too (the app leaves that out, #188).
    say(n, appRoom <= myRoom + 100, 'room shown never exceeds the room that really adds no tax', `hand ${rs(myRoom)}, app ${rs(appRoom)}`, [myRoom, appRoom]);
    say(n, near(myRoom, appRoom), 'tax-free room left (exemption + basic) matches', `hand ${rs(myRoom)}, app ${rs(appRoom)}; loss to carry forward ST ${rs(cf0.st)} LT ${rs(cf0.lt)}`, [myRoom, appRoom], cf0.st + cf0.lt > 0 ? '#188' : undefined);

    // 4. Moves: each one's units, gain, cost and saving recomputed from own lots.
    const gainIn: Row[] = [];
    let lossClaim = 0;
    const lossRows: Row[] = [];
    const mine = fam.moves.filter((x) => (x.kind === 'harvest_gain' || x.kind === 'gift' || (x.kind === 'switch_direct' && x.taxFreeGain > 0) || x.kind === 'harvest_loss') && ('fromId' in x ? x.fromId : x.memberId) === id);
    for (const [j, m] of mine.entries()) {
      const s = sec.get(m.isin)!, acct = norm(m.account), k = `${id}|${m.isin}|${acct}`;
      const { rows: r, short } = sellFront(id, m.isin, acct, usedQ.get(k) ?? 0, m.qty);
      const gain = r.reduce((a, x) => a + x.gain, 0);
      const tag = `move ${j + 1} (${m.kind.replace('_', ' ')})`;
      const label = `${m.name}${m.kind === 'gift' ? ` → member ${m.toId.slice(1)}` : ''}, ${m.qty / SCALE} units, value ${rs(m.value)}`;
      if (m.kind === 'harvest_loss') {
        // The loss shown is the part used; the units sold may book a little more (rounded up to a whole unit).
        const ok = short === 0 && -gain >= m.loss - 100 && r.every((x) => certain(x.lot, s) && !locked(x.lot, s));
        say(n, ok, `${tag}: units held, loss at least as shown, known unlocked lots`, `${label}; hand loss ${rs(-gain)}, app ${rs(m.loss)}; lots ${r.map((x) => `${x.buy} ${x.term}`).join(', ')}`, [-gain, m.loss]);
        lossClaim += m.taxAvoided; lossRows.push(...r);
      } else {
        const g = taxFreeGainOf(m);
        const allLt = r.every((x) => ltNow(x.buy) && certain(x.lot, s) && !locked(x.lot, s));
        say(n, short === 0 && allLt, `${tag}: only long-term lots with known date and cost`, `${label}; lots ${r.map((x) => `${x.buy} ${x.term}${x.est ? ' guessed' : ''}`).join(', ')}`);
        say(n, near(gain, g, 100 + m.qty / SCALE), `${tag}: gain matches own FIFO`, `${label}; hand gain ${rs(gain)}, app ${rs(g)}`, [gain, g]);
        if (m.kind !== 'switch_direct') {
          const c = m.kind === 'gift' ? roundTrip(s, m.value) + Math.round(m.value * 0.00015 + 2500) : roundTrip(s, m.value);
          say(n, Math.abs(c - m.costs) <= Math.max(200, c * 0.02), `${tag}: trading costs`, `hand ${rs(c)}, app ${rs(m.costs)}`, [c, m.costs]);
          say(n, near(Math.round(g * 0.13), m.taxAvoided), `${tag}: later tax avoided = gain × 13%`, `hand ${rs(g * 0.13)}, app ${rs(m.taxAvoided)}`, [Math.round(g * 0.13), m.taxAvoided]);
        }
        const to = 'toId' in m ? m.toId : id;
        gainIn.push({ ...r[0]!, m: to, gain, term: 'lt', type: 'equity' }); // gift: the receiver books the gain (s.49, s.2(42A))
      }
      usedQ.set(k, (usedQ.get(k) ?? 0) + m.qty);
    }
    const unpriced = v.holdings.filter((h) => h.price == null);
    counts.push(`member ${n}: holdings ${v.holdings.length}, without a price ${unpriced.length} (long-term known lots in them ${unpriced.reduce((a, h) => a + h.lots.filter((l) => l.certain && l.term === 'lt').length, 0)}); lots with a guessed date or cost ${v.holdings.reduce((a, h) => a + h.lots.filter((l) => !l.certain).length, 0)}; sales this year with more units than bought ${fam.ledger.warnings.filter((w) => w.memberId === id && inFY(w.date)).length}; moves ${mine.length}`);
    md.push(`- Holdings without a price (no moves possible): ${unpriced.map((h) => h.name).join(', ') || 'none'}`);
    gainsBy.set(id, gainIn);
    lossBy.set(id, { lossClaim, lossRows, rows });
  }

  // 5. Family-wide: moves never create tax; loss savings as claimed; room filled when gains are there.
  md.push('\n## Whole family', '');
  const allGains = [...gainsBy.values()].flat();
  for (const [i] of memberDirs.entries()) {
    const id = `m${i + 1}`, n = i + 1;
    biz = { spec: intraday.get(id) ?? 0, ns: fam.members.find((x) => x.member.id === id)!.business.nonSpeculative };
    const { lossClaim, lossRows, rows } = lossBy.get(id)!;
    const inGains = allGains.filter((r) => r.m === id);
    const before = cgTax(rows).tax, after = cgTax([...rows, ...inGains]).tax;
    const g = inGains.reduce((a, r) => a + r.gain, 0);
    say(n, after === before, 'the moves add no tax (GUARDRAILS §1)', `${rs(g)} booked by moves; tax ${rs(before)} → ${rs(after)}`, [after, before]);
    const cfB = carried(rows), cfA = carried([...rows, ...inGains]);
    const eaten = cfB.st + cfB.lt - cfA.st - cfA.lt;
    say(n, eaten === 0, 'the moves leave the loss carried forward untouched', `carried forward before ST ${rs(cfB.st)} LT ${rs(cfB.lt)}; after ST ${rs(cfA.st)} LT ${rs(cfA.lt)}; moves' gain ${rs(g)}`, [eaten, 0], '#188');
    if (lossRows.length) {
      const saved = after - cgTax([...rows, ...inGains, ...lossRows]).tax;
      say(n, lossClaim <= saved + Math.max(100, saved * 0.01), 'loss moves never claim more than they save', `hand ${rs(saved)}, app ${rs(lossClaim)}`, [saved, lossClaim]);
      say(n, near(saved, lossClaim, Math.max(100, lossClaim * 0.01)), 'loss moves save what they say', `hand ${rs(saved)}, app ${rs(lossClaim)}`, [saved, lossClaim], saved > lossClaim ? '#189' : undefined);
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
    say(n, !(room > 50_000_00 && avail > 50_000_00), 'no big room left unused next to harvestable gains', `room left after moves ${rs(room)}; own long-term known gain still harvestable ${rs(avail)}`);
  }

  const bad = checks.filter((c) => !c.ok);
  md.push('\n## Mismatches', '', ...(bad.length ? bad.map((c) => `- Member ${c.member}: ${c.what}${c.known ? ` (known issue ${c.known})` : ''} — ${c.detail}`) : ['- none']));
  return { profile, checks, counts, md: md.join('\n') + '\n' };
}

/** Writes the full report (figures and names) into the private folder only. */
export function writeReport(run: CheckRun): string {
  const name = `manual-check-${run.profile}.md`;
  writeFileSync(join(PRIVATE_DIR, name), run.md);
  return name;
}

// Run as a script (vite-node drops the file from argv); when the test suite imports it, Vitest sets VITEST.
if (!process.env.VITEST) {
  const run = await runCheck(process.env.PROFILE === 'none' ? 'none' : 'high');
  for (const c of run.counts) console.log(c);
  for (const c of run.checks) console.log(`  ${c.ok ? 'MATCH   ' : c.known ? 'KNOWN   ' : 'MISMATCH'} ${c.member ? `member ${c.member}: ` : ''}${c.what}${c.gap ? ` (${c.gap})` : ''}${!c.ok && c.known ? ` [${c.known}]` : ''}`);
  const bad = run.checks.filter((c) => !c.ok);
  console.log(`\n${run.checks.length} checks, ${bad.filter((c) => !c.known).length} mismatches, ${bad.filter((c) => c.known).length} known issues. Full report: ${writeReport(run)} in the private folder.`);
}
