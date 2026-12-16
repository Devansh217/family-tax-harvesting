import { QTY_SCALE, type ISODate, type Member, type Paise, type Qty } from '../engine/types';

const group = (n: number) => {
  const s = String(Math.abs(Math.trunc(n)));
  const last = s.slice(-3), rest = s.slice(0, -3);
  return (rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' : '') + last;
};

/** ₹1,25,000 — whole rupees, Indian grouping. */
export const inr = (p: Paise | null | undefined) => (p == null ? '—' : `${p < 0 ? '−' : ''}₹${group(Math.round(Math.abs(p) / 100))}`);

/** ₹4.95 L / ₹1.2 Cr for summaries; full figure below a lakh. */
export function inrShort(p: Paise): string {
  const r = Math.abs(p) / 100, sign = p < 0 ? '−' : '';
  if (r >= 1e7) return `${sign}₹${(r / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr`;
  if (r >= 1e5) return `${sign}₹${(r / 1e5).toFixed(2).replace(/\.?0+$/, '')} L`;
  return inr(p);
}

export function units(q: Qty): string {
  const n = q / QTY_SCALE;
  return Number.isInteger(n) ? n.toLocaleString('en-IN') : n.toLocaleString('en-IN', { maximumFractionDigits: 3 });
}

/** "share" or "shares" for a listed share, "unit" or "units" for a fund (ISIN starting INF), by the quantity. */
export const unitWord = (isin: string, q: Qty): string => {
  const noun = isin.startsWith('INF') ? 'unit' : 'share';
  return q === QTY_SCALE ? noun : `${noun}s`;
};

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function dateLabel(d: ISODate, withYear = true): string {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  return `${day} ${MON[m - 1]}${withYear ? ` ${y}` : ''}`;
}

export const RELATIONS: Record<Member['relation'], string> = {
  self: 'You', spouse: 'Spouse', parent: 'Parent', grandparent: 'Grandparent', child_adult: 'Adult child', child_minor: 'Minor child',
  sibling: 'Sibling', daughter_in_law: "Son's wife", other: 'Other relative',
};

const TINTS: Array<[string, string]> = [
  ['#E4E8FB', '#3A4FD0'], ['#F6E4EF', '#8E2A63'], ['#FBF2D9', '#7E5F0B'], ['#FBEAE1', '#A8471F'],
  ['#E1EDF6', '#1F5F8B'], ['#EFE8F8', '#6A3FA0'], ['#F3EBE1', '#7A4A1F'], ['#E6F0F0', '#22625F'],
];
export const tint = (index: number) => TINTS[index % TINTS.length]!;

export const possessive = (name: string) => (name.trim().toLowerCase() === 'you' ? 'Your' : `${name}'s`);

/** Unsold long-term gain for the Room by member line; a net loss reads as a loss, not a negative gain. */
export const ltLabel = (lt: Paise) => (lt < 0 ? ` · ${inrShort(-lt)} long-term loss (not yet booked)` : ` · ${inrShort(lt)} long-term gains`);

/** The direct twin's AMFI name, or undefined when it is missing or just repeats the held fund's name (#76). */
export const twinName = (held: string, twin: string | undefined): string | undefined => {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return twin && norm(twin) !== norm(held) ? twin : undefined;
};

/** The guessed lots of each import, grouped once, so a list of files reads each file's own and not every transaction (#231). */
export function guessedByImport<T extends { importId?: string; estimated?: boolean }>(txns: ReadonlyArray<T>): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const t of txns) {
    if (!t.estimated || t.importId == null) continue;
    const g = out.get(t.importId);
    if (g) g.push(t); else out.set(t.importId, [t]);
  }
  return out;
}

/**
 * The counts line under an imported file: real trades as transactions, and lots saved with a guessed buy date (an
 * opening balance) as "fund lots with guessed dates", since they are not trades (fresh-run finding 5, #33).
 */
export function importCounts(i: { id: string; txns: number; prices: number }, txns: ReadonlyArray<{ importId?: string; isin: string; estimated?: boolean }>): string {
  const guessed = txns.filter((t) => t.importId === i.id && t.estimated);
  const real = Math.max(0, i.txns - guessed.length);
  const n = guessed.length;
  const parts: string[] = [];
  if (real > 0 || n === 0) parts.push(`${real} transaction${real === 1 ? '' : 's'}`);
  if (n > 0) {
    const kind = guessed.every((t) => t.isin.startsWith('INF')) ? 'fund lot' : 'lot';
    parts.push(n === 1 ? `1 ${kind} with a guessed date` : `${n} ${kind}s with guessed dates`);
  }
  parts.push(`${i.prices} price${i.prices === 1 ? '' : 's'}`);
  return parts.join(' · ');
}
