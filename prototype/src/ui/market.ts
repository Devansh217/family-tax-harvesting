import type { FamilyView } from '../engine/family';
import { withFunds, withPrices } from '../engine/market';
import type { ISODate, Paise } from '../engine/types';
import type { AppState } from '../store';
import type { FundsFile, PriceFile } from '../prices/parse';

// Kept here for the screens that already import them from this file.
export { withFunds, withPrices };

export interface Market { latest: PriceFile | null; previous: PriceFile | null; funds: FundsFile | null }

async function getJson(path: string): Promise<PriceFile | null> {
  const j = await fetchJson<PriceFile>(path);
  return j && typeof j.date === 'string' && j.prices ? j : null;
}

/** How long one price file may take. After this it counts as missing, so a slow network never holds the screens. */
export const PRICE_TIMEOUT_MS = 4000;

async function fetchJson<T>(path: string): Promise<T | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), PRICE_TIMEOUT_MS);
  try {
    const r = await fetch(path, { cache: 'no-cache', signal: ctl.signal });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Closing prices published with the site by the nightly job. Missing files (local dev, first deploy) are fine. Never
 * throws: a file that fails or takes longer than PRICE_TIMEOUT_MS gives null. The three files load side by side.
 */
export async function loadMarket(): Promise<Market> {
  const [latest, previous, f] = await Promise.all([
    getJson('./prices/latest.json'),
    getJson('./prices/previous.json'),
    fetchJson<FundsFile>('./prices/funds.json'),
  ]);
  const funds = f && typeof f.date === 'string' && f.funds && typeof f.funds === 'object' ? f : null;
  return { latest, previous, funds };
}

/** Screens with no figures worked out from the prices; every other route (Home, Plan, a member, Simulate, Family) has them. */
const UNPRICED = new Set(['setup', 'admin', 'about', 'account', 'import']);

/**
 * True while a screen should wait for the price files (#142). Until they settle, a real family's figures use the
 * prices saved at import and no fund categories, so they and the moves would be wrong for a moment, then jump. The
 * sample keeps its own prices and never waits; a family with no members has no figures to wait for.
 */
export function waitsForMarket(route: string, state: Pick<AppState, 'isSample' | 'members'>, settled: boolean): boolean {
  if (settled || state.isSample || state.members.length === 0) return false;
  return !UNPRICED.has(route) && !route.startsWith('import-');
}

/** One row of the daily history kept in the browser. */
export interface Snapshot {
  date: ISODate;
  value: Paise;
  ltGain: Paise;
  stGain: Paise;
  freeRoom: Paise;
  taxFreePossible: Paise;
}

export function snapshotOf(fam: FamilyView, date: ISODate): Snapshot {
  const hs = fam.members.flatMap((v) => v.holdings);
  return {
    date,
    value: hs.reduce((a, h) => a + (h.value ?? 0), 0),
    ltGain: hs.reduce((a, h) => a + h.ltGain, 0),
    stGain: hs.reduce((a, h) => a + h.stGain, 0),
    freeRoom: fam.totals.freeRoom,
    taxFreePossible: fam.totals.taxFreeGains,
  };
}

/** Keeps one snapshot per closing date, newest last, at most 120. */
export function addSnapshot(history: Snapshot[], s: Snapshot): Snapshot[] {
  const rest = history.filter((h) => h.date !== s.date);
  return [...rest, s].sort((a, b) => a.date.localeCompare(b.date)).slice(-120);
}
