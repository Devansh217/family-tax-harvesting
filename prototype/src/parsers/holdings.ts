import { isBondLike, isShareIsin } from '../engine/isin';
import { HOLDINGS_FILE_PREFIX } from '../engine/openingLots';
import { datesUnits, findIsin, parseDate, parseNumber, symbolKey, toPaise, toQty, type ParsedPrice, type ParseResult } from './common';
import { brokerIn, type CellSheet } from './soldLots';
import { detectKind, guessMapping, normHeader, type Field, type Mapping, type TablePreview } from './table';

export type HoldingsRead =
  | { confidence: 'high'; result: ParseResult }
  | { confidence: 'medium'; preview: TablePreview }
  | { confidence: 'low' };

interface Table { headerRow: string[]; mapping: Mapping; invested: number; rows: string[][] }

const TOTAL_ROW = /^(sub[\s_-]?total|total|grand[\s_-]?total)\b/i;
/** "Invested Value": the broker's own total cost, kept over average × units (which rounds differently). */
const INVESTED = /^(invested[\s_]?(value|amount)|investment[\s_]?value|total[\s_]?(cost|investment))$/i;
const DATE_LABEL = /^(date[\s_]?of[\s_]?download|download[\s_]?date|as[\s_]?on|as[\s_]?of|holdings?[\s_]?as[\s_]?(on|of)|statement[\s_]?date|report[\s_]?date)$/i;
const AS_ON = /\bas\s+(?:on|of)\s*:?\s*(\S+)/i;
const GOLD_BOND = /\bsgb\b|^sgb[a-z]{3}\d{2}|sovereign\s+gold|gold\s+bond/i;

/** A holdings header: units, a current price and a name or ISIN. A trade or sold-lots header is never one. */
const isHoldingsHeader = (m: Mapping) => detectKind(m) === 'holdings' && m.ltp >= 0 && (m.isin >= 0 || m.symbol >= 0);
/** A header row of some other table: three or more cells name columns. */
const looksLikeHeader = (m: Mapping) => Object.values(m).filter((i) => i >= 0).length >= 3;
const hasNumber = (filled: string[]) => filled.some((c) => parseNumber(c) != null && !parseDate(c));

/** The file's date: a label and value ("Date of Download | 2026-11-22"), a title "as on <date>", or a "NAV as on" header. */
function fileDate(sheets: CellSheet[]): string | null {
  for (const s of sheets) for (const r of s.rows) {
    const cells = r.map((c) => (c ?? '').trim());
    for (let i = 0; i + 1 < cells.length; i++) {
      if (DATE_LABEL.test(normHeader(cells[i]!))) { const d = parseDate(cells[i + 1]); if (d) return d; }
    }
    for (const c of cells) { const m = AS_ON.exec(c); const d = m ? parseDate(m[1]) : null; if (d) return d; }
  }
  return null;
}

/** A broker no line of the file names, known by its columns. */
const layoutBroker = (tables: Table[]) =>
  tables.some((t) => t.headerRow.some((h) => /^avg[\s_]?trading[\s_]?price$/i.test(normHeader(h)))) ? 'Angel One' : null;

function findTables(sheets: CellSheet[]): Table[] {
  const tables: Table[] = [];
  for (const s of sheets) {
    let table: Table | null = null;
    for (const raw of s.rows) {
      const cells = raw.map((c) => (c ?? '').trim());
      const filled = cells.filter(Boolean);
      if (!filled.length) continue;
      const mapping = guessMapping(cells);
      if (isHoldingsHeader(mapping)) {
        table = { headerRow: cells, mapping, invested: cells.findIndex((h) => INVESTED.test(normHeader(h))), rows: [] };
        tables.push(table);
        continue;
      }
      // A title, a note or another table's header ends the table. Total rows are left out.
      if (filled.length === 1 || looksLikeHeader(mapping) || !hasNumber(filled)) { table = null; continue; }
      if (TOTAL_ROW.test(filled[0]!)) continue;
      table?.rows.push(cells);
    }
  }
  return tables;
}

const isOther = isBondLike;

/**
 * Reads a table's rows; a row with figures that doesn't read is counted, never dropped silently. A gold bond or bond
 * the file prices at 0 or not at all (Angel shows illiquid bonds so) is left out and counted in `unpriced`: no price is
 * guessed, and it gets no moves either way. The result counts it as skipped, so the file never trims it away.
 */
function readRows(t: Table, priceDate: string | null): { prices: ParsedPrice[]; skipped: number; unpriced: number } {
  const m = t.mapping;
  const cell = (r: string[], f: Field) => (m[f] >= 0 ? r[m[f]] ?? '' : '');
  const prices: ParsedPrice[] = [];
  let skipped = 0;
  let unpriced = 0;
  for (const r of t.rows) {
    const name = cell(r, 'symbol');
    const isin = findIsin(cell(r, 'isin')) ?? findIsin(name) ?? (name ? symbolKey(name) : null);
    const qty = parseNumber(cell(r, 'qty'));
    const ltp = parseNumber(cell(r, 'ltp'));
    if (isin && isin.startsWith('IN') && isOther(isin) && qty != null && qty > 0 && (ltp == null || ltp === 0)) { unpriced++; continue; }
    if (!isin || qty == null || qty <= 0 || ltp == null || ltp <= 0) { skipped++; continue; }
    const invested = t.invested >= 0 ? parseNumber(r[t.invested] ?? '') : null;
    const avg = parseNumber(cell(r, 'avgCost'));
    const cost = invested != null && invested > 0 ? toPaise(invested) : avg != null ? toPaise(avg * qty) : undefined;
    const lt = m.ltQty >= 0 && datesUnits(isin) ? parseNumber(cell(r, 'ltQty')) : null;
    prices.push({
      isin, name: name || isin, price: toPaise(ltp), ...(priceDate ? { priceDate } : {}), qty: toQty(qty),
      ...(cost != null ? { cost } : {}), ...(lt != null && lt >= 0 ? { ltQty: toQty(Math.min(lt, qty)) } : {}),
    });
  }
  return { prices, skipped, unpriced };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function counts(prices: ParsedPrice[]): string {
  const funds = prices.filter((p) => p.isin.startsWith('INF')).length;
  const shares = prices.filter((p) => isShareIsin(p.isin) && !p.isin.startsWith('INF')).length;
  const others = prices.filter((p) => isOther(p.isin));
  const gold = others.filter((p) => GOLD_BOND.test(p.name)).length;
  const parts = [shares ? plural(shares, 'share') : '', gold ? plural(gold, 'gold bond') : '', funds ? plural(funds, 'fund') : '', others.length - gold ? plural(others.length - gold, 'bond') : ''].filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? 'Nothing';
}

/**
 * Any broker's holdings export, from Excel or CSV rows: every holdings table found by its header, in any sheet. High
 * confidence (read on its own) needs every row read and a date for the file; medium gives the biggest table to the
 * column screen; low means no holdings table.
 */
export function readHoldings(sheets: CellSheet[]): HoldingsRead {
  const tables = findTables(sheets);
  if (!tables.length) return { confidence: 'low' };
  const date = fileDate(sheets);
  const prices: ParsedPrice[] = [];
  let skipped = 0;
  let unpriced = 0;
  for (const t of tables) { const r = readRows(t, date); prices.push(...r.prices); skipped += r.skipped; unpriced += r.unpriced; }
  if (!prices.length || skipped || !date) {
    const biggest = tables.reduce((a, b) => (b.rows.length > a.rows.length ? b : a));
    const rows = [biggest.headerRow, ...biggest.rows];
    return { confidence: 'medium', preview: { rows, headerIdx: 0, header: biggest.headerRow, mapping: biggest.mapping, kind: detectKind(biggest.mapping), partial: tables.length > 1 } };
  }
  const named = sheets.flatMap((s) => s.rows.slice(0, 10)).map((r) => brokerIn(r.join(' '))).find(Boolean);
  const broker = named ?? layoutBroker(tables) ?? 'Broker';
  const warnings = [`${counts(prices)} read, as on ${date}.`];
  if (unpriced) warnings.push(`${unpriced === 1 ? '1 bond has' : `${unpriced} bonds have`} no current price in this file, so ${unpriced === 1 ? "it's" : "they're"} left out.`);
  if (prices.some((p) => isOther(p.isin))) {
    warnings.push("Gold bonds and bonds are shown as held, but get no moves: their tax isn't worked out yet.");
  }
  if (prices.some((p) => datesUnits(p.isin) && p.ltQty == null)) {
    warnings.push('This file gives no long-term units for its shares. Import the tradebooks to date them.');
  }
  if (prices.some((p) => p.isin.startsWith('SYM:') && isShareIsin(p.isin))) {
    warnings.push('Some shares have no ISIN in this file, so their units are not dated from it. Import the tradebooks to date them.');
  }
  return { confidence: 'high', result: { format: `${HOLDINGS_FILE_PREFIX}${broker}`, txns: [], prices, warnings, skipped: unpriced } };
}
