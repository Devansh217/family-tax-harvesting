import type { FamilyView } from '../engine/family';
import { withFunds, withPrices } from '../engine/market';
import type { ISODate, Paise } from '../engine/types';
import type { AppState } from '../store';
import { dateLabel } from './format';
import type { FundsFile, PriceFile } from '../prices/parse';

// Kept here for the screens that already import them from this file.
export { withFunds, withPrices };

export interface Market { latest: PriceFile | null; previous: PriceFile | null; funds: FundsFile | null }

async function getJson(path: string): Promise<PriceFile | null> {
  const j = await fetchJson<PriceFile>(path);
  return j && typeof j.date === 'string' && j.prices ? j : null;
}

async function getFunds(path: string): Promise<FundsFile | null> {
  const f = await fetchJson<FundsFile>(path);
  return f && typeof f.date === 'string' && f.funds && typeof f.funds === 'object' ? f : null;
}

/**
 * How long the screens wait for the price files. It only ends the wait: a file still on its way keeps loading, and
 * when it lands late the app re-prices (loadMarket's `onLate`).
 */
export const PRICE_TIMEOUT_MS = 4000;

/** One file. A network failure is tried once more; a missing file (404) or bad JSON is null. Never throws. */
async function fetchJson<T>(path: string, retry = true): Promise<T | null> {
  try {
    const r = await fetch(path, { cache: 'no-cache' });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch {
    return retry ? fetchJson<T>(path, false) : null;
  }
}

/**
 * Closing prices published with the site by the nightly job. Missing files (local dev, first deploy) are fine. Never
 * throws. Resolves once all three files are in or failed, or after PRICE_TIMEOUT_MS with what has arrived so far
 * (nulls for the rest). A file that lands after that calls `onLate` with the whole market as it then stands, so a slow
 * link re-prices late instead of staying on the import prices for good. `onAllIn` runs once every file has arrived or
 * failed for good, after any `onLate` for the last file: only then are fund categories, and so the moves, final.
 */
export function loadMarket(onLate?: (m: Market) => void, onAllIn?: () => void): Promise<Market> {
  const now: Market = { latest: null, previous: null, funds: null };
  let settled = false;
  const take = <K extends keyof Market>(k: K) => (v: Market[K]) => {
    if (v == null) return;
    now[k] = v;
    // A task, not a microtask: the caller's `.then` on the settled market always runs first, so it can't undo this.
    if (settled) setTimeout(() => onLate?.({ ...now }), 0);
  };
  const all = Promise.all([
    getJson('./prices/latest.json').then(take('latest')),
    getJson('./prices/previous.json').then(take('previous')),
    getFunds('./prices/funds.json').then(take('funds')),
  ]);
  return new Promise((resolve) => {
    const settle = () => { if (settled) return; settled = true; clearTimeout(timer); resolve({ ...now }); };
    const timer = setTimeout(settle, PRICE_TIMEOUT_MS);
    void all.then(() => { settle(); setTimeout(() => onAllIn?.(), 0); });
  });
}

/**
 * The line Plan, a member and Simulate show while a real family has no latest close (#142): its figures then use the
 * prices saved at import. Null when the latest close is in, for the sample, and for a family with no members.
 */
export function oldPricesLine(state: Pick<AppState, 'isSample' | 'members' | 'imports'>, market: Pick<Market, 'latest'>): string | null {
  if (market.latest || state.isSample || state.members.length === 0) return null;
  const last = state.imports.reduce<string | null>((a, i) => (a == null || i.at > a ? i.at : a), null);
  const from = last ? `your last import (${dateLabel(last.slice(0, 10))})` : 'your statements';
  return `Prices are from ${from}; the latest close hasn\u2019t loaded.`;
}

/** Routes that show the old-prices line. Home has its own (SinceClose). */
export const showsOldPrices = (route: string) => route === 'plan' || route === 'simulate' || route.startsWith('member-');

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
