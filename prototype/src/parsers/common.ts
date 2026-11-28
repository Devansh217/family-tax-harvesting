import { isShareIsin } from '../engine/isin';
import { QTY_SCALE, type ISODate, type Paise, type Qty, type Security } from '../engine/types';
import type { BrokerSummary } from './zerodhaTaxPnl';

/** RFC 4180-ish CSV: quoted fields, escaped quotes, CRLF, BOM. Also accepts tab- or semicolon-separated text. */
export function parseCSV(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', '\t', ';'].reduce((best, d) => (firstLine.split(d).length > firstLine.split(best).length ? d : best), ',');
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row.map((x) => x.trim()));
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row.map((x) => x.trim()));
  return rows;
}

/** "1,23,456.78", "₹ 1,000", "(250.00)", "-12" → number. Returns null when it is not a number. */
export function parseNumber(raw: string | undefined): number | null {
  if (raw == null) return null;
  let s = raw.replace(/[₹,\s]|INR|Rs\.?/gi, '');
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s === '' || s === '-' || !/^-?\d*\.?\d+$/.test(s)) return null;
  const n = Number(s);
  return neg ? -n : n;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, '0');

/** Indian statement dates: 2026-04-05, 05-04-2026, 05/04/2026, 05-Apr-2026, 5 Apr 2026, with or without a time. Day first. */
export function parseDate(raw: string | undefined): ISODate | null {
  if (!raw) return null;
  const s = raw.trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2]!)}-${pad(+m[3]!)}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) {
    const y = m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!;
    return `${y}-${pad(+m[2]!)}-${pad(+m[1]!)}`;
  }
  m = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*[-\s/,]+(\d{2,4})/);
  if (m) {
    const mon = MONTHS[m[2]!.toLowerCase()];
    if (!mon) return null;
    const y = m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!;
    return `${y}-${pad(mon)}-${pad(+m[1]!)}`;
  }
  return null;
}

/** Excel cells as text: dates as ISO, numbers as plain strings. */
export function cellText(c: unknown): string {
  if (c == null) return '';
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  return String(c).trim();
}

export const toQty = (units: number): Qty => Math.round(units * QTY_SCALE);
export const toPaise = (rupees: number): Paise => Math.round(rupees * 100);

// A company or fund (INE, INF), or a government security or gold bond (IN0…IN9, ending in its check digit).
const ISIN_RE = /\b(IN[EF][A-Z0-9]{9}|IN\d[A-Z0-9]{8}\d)\b/;
export const findIsin = (s: string) => s.match(ISIN_RE)?.[1] ?? null;

/**
 * Tax type from the ISIN alone. INF… is a mutual fund or ETF: its tax type needs the AMFI category, so it is `check`
 * until the funds file classifies it. Anything else (INE… company securities, symbol-only rows) is a listed share.
 */
export function classifyByIsin(isin: string): Pick<Security, 'taxType' | 'listed' | 'taxTypeSource'> {
  if (isin.startsWith('INF')) return { taxType: 'check', listed: false };
  // Gold bonds, bonds and other non-share securities: held and shown, but no moves until their tax type is known.
  if (!isShareIsin(isin)) return { taxType: 'check', listed: true };
  return { taxType: 'equity', listed: true, taxTypeSource: 'share' };
}

/** A stable key for securities that arrive without an ISIN, matched by symbol. */
/** A company name or symbol for matching: capitals and digits only, so "Ami Organics Ltd." and "AMI ORGANICS LTD" meet. */
export const nameKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Whether a file's long-term count can date this security's units: only for a share with a real ISIN. A name with no
 * ISIN may be a gold bond or bond under its exchange symbol, and a fund's units are a snapshot the CAS folios explain,
 * so neither takes the count: their lots stay estimates, which never get moves.
 */
export const datesUnits = (isin: string) => !isin.startsWith('SYM:') && isShareIsin(isin);

export const symbolKey = (symbol: string) => `SYM:${symbol.trim().toUpperCase().replace(/[-\s]+(EQ|BE|BZ)$/, '')}`;

export interface ParsedTxn {
  date: ISODate;
  isin: string;
  name: string;
  side: 'buy' | 'sell';
  qty: Qty;
  amount: Paise;
  /** Folio or demat account when the statement says, e.g. "Folio 1234567/89". */
  account?: string;
  /** For a share named without its ISIN: the name as written (`SYM:<NAME>`). The transaction id uses it, so the same
   * row keeps one id whether or not the name was matched to an ISIN at import. */
  ref?: string;
  /** A buyback exit booked from a broker Tax P&L (a capital gain from 1 Apr 2026): see `Txn.buyback`. */
  buyback?: true;
}

export interface ParsedPrice {
  isin: string;
  name: string;
  price: Paise;
  priceDate?: ISODate;
  /** From a mutual fund CAS scheme line: direct or regular plan, growth or IDCW option, distributor (ARN) code. */
  plan?: 'direct' | 'regular';
  option?: 'growth' | 'idcw';
  distributor?: string;
  /** Units held per the statement, for reconciling and for opening lots. */
  qty?: Qty;
  /** Average or total cost if the statement shows it. */
  cost?: Paise;
  /** Units the broker counts as long-term, when it says (Zerodha holdings). */
  ltQty?: Qty;
  /** A row of a depository (NSDL / CDSL) statement: one line of the PAN's whole demat holdings, across brokers. */
  demat?: boolean;
}

export interface ParseResult {
  format: string;
  txns: ParsedTxn[];
  prices: ParsedPrice[];
  warnings: string[];
  /** Rows the parser could not read, for the review screen. */
  skipped: number;
  /** The broker's own totals, when the file is a tax P&L report. */
  brokerSummary?: BrokerSummary;
  /** 31 Jan 2018 value per whole unit, keyed by ISIN, when the file states it. */
  fmv2018?: Record<string, Paise>;
  /** A fund statement's period: every transaction in its folios from `statementFrom` to `statementTo` is in the file. */
  statementFrom?: string;
  statementTo?: string;
  /** The folios a fund statement lists, with or without transactions; set with the period. */
  statementAccounts?: string[];
}
