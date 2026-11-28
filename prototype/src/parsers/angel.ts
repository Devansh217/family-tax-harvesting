import { parseDate, parseNumber, toPaise, toQty, type ParseResult } from './common';

type Sheet = { sheet: string; data: unknown[][] };

const text = (v: unknown) => (v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim());
const num = (v: unknown) => (typeof v === 'number' ? v : parseNumber(text(v)));
const date = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : parseDate(text(v)));
const headerRow = (s: Sheet, need: string[]) => s.data.findIndex((r) => { const t = r.map(text); return need.every((n) => t.includes(n)); });

const TRADE_HEAD = ['Scrip/Contract', 'Buy/Sell', 'Buy Price', 'Sell Price', 'Quantity'];
export const isAngelTrades = (sheets: Sheet[]) => sheets.some((s) => headerRow(s, TRADE_HEAD) >= 0);

/**
 * Angel One "Trades History" workbook: a charges summary, then the trade table. Shares (segment CAPITAL) only; F&O and
 * currency rows are skipped. Companies are named, not identified by ISIN: the import matches names to ISINs
 * (`resolveNames`). The amount is price × quantity, as for other tradebooks; charges are left out.
 */
export function parseAngelTrades(sheets: Sheet[]): ParseResult {
  const txns: ParseResult['txns'] = [];
  let skipped = 0;
  for (const s of sheets) {
    const hi = headerRow(s, TRADE_HEAD);
    if (hi < 0) continue;
    const head = s.data[hi]!.map(text);
    const col = (n: string) => head.indexOf(n);
    for (const r of s.data.slice(hi + 1)) {
      const name = text(r[col('Scrip/Contract')]);
      if (!name) continue;
      const side = text(r[col('Buy/Sell')]).toLowerCase();
      const segment = col('Segment') >= 0 ? text(r[col('Segment')]).toUpperCase() : 'CAPITAL';
      const qty = num(r[col('Quantity')]);
      const price = num(r[col(side === 'sell' ? 'Sell Price' : 'Buy Price')]);
      const d = date(r[col('Date')]);
      if ((side !== 'buy' && side !== 'sell') || segment !== 'CAPITAL' || !qty || qty <= 0 || price == null || price <= 0 || !d) { skipped++; continue; }
      const ref = `SYM:${name.toUpperCase()}`;
      txns.push({ date: d, isin: ref, ref, name, side, qty: toQty(qty), amount: toPaise(price * qty) });
    }
  }
  const dates = txns.map((t) => t.date).sort();
  return {
    format: `Trade history · Angel One${dates.length ? ` · ${dates[0]} to ${dates.at(-1)}` : ''}`, txns, prices: [], skipped,
    warnings: txns.length ? [] : ['No share trades found in this Angel One file.'],
  };
}
