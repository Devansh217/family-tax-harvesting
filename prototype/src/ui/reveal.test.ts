import { beforeEach, describe, expect, it } from 'vitest';
import { computeFamily, type Move } from '../engine/family';
import { newShownRecords, statusRecord } from '../engine/records';
import { FY_2026_27 as R } from '../engine/rules';
import { QTY_SCALE } from '../engine/types';
import { emptyState, type AppState } from '../store';
import { importAndDetect } from './importFlow';
import { createReveal, revealGainOf, reveal as appReveal, type Reveal } from './reveal';

// The reveal rule (spec "When the reveal plays", the new-moves rule tied to an import): only moves first shown in the
// compute right after an import on this device reveal. Nothing is stored.

const rs = (n: number) => Math.round(n * 100);
const q = (n: number) => n * QTY_SCALE;
const ASOF = '2027-02-05';
const AT = '2027-02-05T10:00:00Z';

const member = { id: 'a', name: 'Asha', relation: 'self' as const, age: 40, regime: 'new' as const, income: [{ kind: 'other' as const, amount: rs(20_00_000), from: 'manual' as const }] };
const fundA = { isin: 'INF1', name: 'Nifty 50 Index Fund - Direct Plan - Growth', taxType: 'equity' as const, listed: false, price: rs(150) };
const fundB = { isin: 'INF2', name: 'Midcap Index Fund - Direct Plan - Growth', taxType: 'equity' as const, listed: false, price: rs(130) };
const buy = (id: string, isin: string, units: number, cost: number) => ({ id, memberId: 'a', isin, date: '2023-01-02', side: 'buy' as const, qty: q(units), amount: rs(cost), source: 't', importId: 'i0', account: '' });

const start: AppState = { ...emptyState(), members: [member], securities: [fundA, fundB], txns: [buy('b1', 'INF1', 400, 40_000)] };

/** What App.tsx's 'shown' effect does once prices have settled: record new moves, and tell the reveal what it recorded. */
function shown(r: Reveal, s: AppState): AppState {
  const moves = computeFamily(s, ASOF, R).moves;
  const fresh = newShownRecords(moves, s.recommendations, AT);
  r.afterShown(fresh.map((x) => x.move), s.recommendations);
  return fresh.length ? { ...s, recommendations: [...s.recommendations, ...fresh] } : s;
}

/** A fund statement for INF2, bought long ago at a gain: one new harvest move. */
const importFundB = (s: AppState) => importAndDetect(s, {
  memberId: 'a', fileName: 'cas.pdf', seen: computeFamily(s, ASOF, R).moves, rules: R, at: AT, opts: {},
  result: { format: 'CAS', txns: [{ date: '2023-01-02', isin: 'INF2', name: fundB.name, side: 'buy', qty: q(300), amount: rs(30_000) }], prices: [], warnings: [], skipped: 0 },
});

describe('the reveal rule (C-1)', () => {
  let r: Reveal;
  beforeEach(() => { r = createReveal(); });

  it('a newly imported countable move plays once, from the figure before it to the figure after', () => {
    let s = shown(r, start); // the family as it was: its move is recorded, nothing plays
    expect(r.peek(false)).toBeNull();
    const since = s.recommendations.length;
    s = importFundB(s);
    r.noteImport(since); // what importAndDetect does on the app-wide reveal
    s = shown(r, s);
    const added = computeFamily(s, ASOF, R).moves.filter((m) => m.isin === 'INF2');
    expect(added).toHaveLength(1);
    // ₹130 × 300 − ₹30,000 = ₹9,000 of gain made tax-free by the new move.
    expect(r.peek(false)).toBe(rs(9_000));
    r.clear();
    // A revisit doesn't replay.
    expect(r.peek(false)).toBeNull();
    shown(r, s);
    expect(r.peek(false)).toBeNull();
  });

  it('importAndDetect sets the marker on the app-wide reveal', () => {
    // Earlier tests' imports left a marker on the app-wide reveal: use it up first.
    appReveal.afterShown([], []);
    appReveal.clear();
    let s = shown(appReveal, start);
    s = importFundB(s);
    shown(appReveal, s);
    expect(appReveal.peek(false)).toBe(rs(9_000));
    appReveal.clear();
  });

  it('a price-only change sets nothing, even when it creates a new move', () => {
    const s = shown(r, start);
    // The price of fund B rises and a lot it already held now shows a gain: a new move, but no import.
    const withB: AppState = { ...s, txns: [...s.txns, buy('b2', 'INF2', 300, 30_000)], securities: [fundA, { ...fundB, price: rs(100) }] };
    const before = shown(r, withB);
    expect(computeFamily(before, ASOF, R).moves.some((m) => m.isin === 'INF2')).toBe(false);
    const after = shown(r, { ...before, securities: [fundA, fundB] });
    expect(after.recommendations.some((x) => x.move.isin === 'INF2')).toBe(true);
    expect(r.peek(false)).toBeNull();
  });

  it('saving and then deleting a planned sale does not replay', () => {
    let s = shown(r, start);
    s = shown(r, { ...s, plannedSales: [{ id: 'p1', memberId: 'a', isin: 'INF1', qty: q(400) }] });
    s = shown(r, { ...s, plannedSales: [] });
    expect(r.peek(false)).toBeNull();
  });

  it('an import that adds no countable move plays nothing, and the marker is used up', () => {
    let s = shown(r, start);
    r.noteImport(s.recommendations.length);
    s = shown(r, s); // the compute after the import: nothing new
    expect(r.peek(false)).toBeNull();
    // A move that turns up later, without an import, still plays nothing.
    shown(r, { ...s, txns: [...s.txns, buy('b2', 'INF2', 300, 30_000)] });
    expect(r.peek(false)).toBeNull();
  });

  it('a newly imported flagged, no-room, loss or placement move does not play', () => {
    const base = { isin: 'INF9', name: 'X', account: '', qty: q(1), value: rs(100), taxAvoided: 0, costs: 0, saving: 0, reasons: [] };
    const flagged: Move = { ...base, id: 'f', kind: 'harvest_gain', memberId: 'a', gain: rs(5_000), oldData: '2026-09-01' };
    const roomSmaller: Move = { ...base, id: 'g', kind: 'harvest_gain', memberId: 'a', gain: rs(5_000), roomMayBeSmaller: '2026-09-01' };
    const noRoom: Move = { ...base, id: 'n', kind: 'harvest_gain', memberId: 'a', gain: 0, noRoom: true };
    const loss: Move = { ...base, id: 'l', kind: 'harvest_loss', memberId: 'a', loss: rs(5_000), term: 'lt' };
    expect(revealGainOf([flagged, roomSmaller, noRoom, loss])).toBeNull();
    r.noteImport(0);
    r.afterShown([flagged, loss], []);
    expect(r.peek(false)).toBeNull();
  });

  it('detected-done grains come only from the records an import appended (C-2); a synced done plays none', () => {
    let s = shown(r, start);
    const move = computeFamily(s, ASOF, R).moves[0]!;
    // A done that arrives by cloud sync: a record appears with no import on this device.
    shown(r, { ...s, recommendations: [...s.recommendations, { ...statusRecord(move, 'detected_done', AT) }] });
    expect(r.takeGrains()).toEqual([]);
    // An import whose statement shows the sale.
    const since = s.recommendations.length;
    s = importAndDetect(s, {
      memberId: 'a', fileName: 'cas.pdf', seen: computeFamily(s, ASOF, R).moves, rules: R, at: AT, opts: {},
      result: { format: 'CAS', txns: [{ date: '2027-02-04', isin: 'INF1', name: fundA.name, side: 'sell', qty: move.qty, amount: rs(60_000) }], prices: [], warnings: [], skipped: 0 },
    });
    expect(s.recommendations.slice(since).map((x) => x.event)).toContain('detected_done');
    r.noteImport(since);
    shown(r, s);
    expect(r.takeGrains()).toEqual([move.id]);
    expect(r.takeGrains()).toEqual([]); // once
  });

  it('the sample family plays once per load, from nothing', () => {
    expect(r.peek(true)).toBe('sample');
    r.clear(true);
    expect(r.peek(true)).toBeNull();
  });
});
