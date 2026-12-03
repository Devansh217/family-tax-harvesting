import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadMarket, oldPricesLine, PRICE_TIMEOUT_MS, showsOldPrices, waitsForMarket, type Market } from './market';

// #142: a real family's figures wait for the latest prices; the wait has a limit, a late file still re-prices, and
// without a latest close the screens say their prices are old.

const real = { isSample: false, members: [{ id: 'a' }] } as never;
const sample = { isSample: true, members: [{ id: 'a' }] } as never;
const empty = { isSample: false, members: [] } as never;

const latest = { date: '2026-12-02', source: 'NSE', prices: { X: 100 } };
const previous = { date: '2026-12-01', source: 'NSE', prices: { X: 90 } };
const funds = { date: '2026-12-02', funds: {} };
const body: Record<string, unknown> = { 'latest.json': latest, 'previous.json': previous, 'funds.json': funds };
const fileOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

describe('waitsForMarket', () => {
  it('holds every screen with figures for a real family until the prices settle', () => {
    for (const route of ['home', '', 'plan', 'simulate', 'family', 'member-a', 'unknown']) {
      expect(waitsForMarket(route, real, false)).toBe(true);
      expect(waitsForMarket(route, real, true)).toBe(false);
    }
  });

  it('never holds the sample, a family with no members, or screens without figures', () => {
    expect(waitsForMarket('home', sample, false)).toBe(false);
    expect(waitsForMarket('home', empty, false)).toBe(false);
    for (const route of ['setup', 'admin', 'about', 'account', 'import', 'import-a']) expect(waitsForMarket(route, real, false)).toBe(false);
  });
});

describe('loadMarket', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('ends the wait at the time limit, then re-prices when a slow file lands', async () => {
    vi.useFakeTimers();
    let landLatest = () => {};
    vi.stubGlobal('fetch', vi.fn(async (path: string) => {
      const f = fileOf(path);
      if (f === 'latest.json') await new Promise<void>((r) => { landLatest = r; });
      return new Response(JSON.stringify(body[f]));
    }));
    const order: string[] = [];
    const late: Market[] = [];
    let first: Market | null = null;
    void loadMarket((m) => { late.push(m); order.push('late'); }, () => order.push('all in')).then((m) => { first = m; });
    await vi.advanceTimersByTimeAsync(PRICE_TIMEOUT_MS - 1);
    expect(first).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(first).toEqual({ latest: null, previous, funds });
    // The wait is over, but not every file is in: nothing may be recorded yet.
    expect(order).toEqual([]);
    landLatest();
    await vi.advanceTimersByTimeAsync(1);
    expect(late).toEqual([{ latest, previous, funds }]);
    // All in only after the late file has re-priced.
    expect(order).toEqual(['late', 'all in']);
  });

  it('resolves at once when every file is in: onAllIn once, never onLate', async () => {
    vi.stubGlobal('fetch', vi.fn(async (path: string) => new Response(JSON.stringify(body[fileOf(path)]))));
    const onLate = vi.fn();
    const onAllIn = vi.fn();
    expect(await loadMarket(onLate, onAllIn)).toEqual({ latest, previous, funds });
    await new Promise((r) => setTimeout(r, 5));
    expect(onLate).not.toHaveBeenCalled();
    expect(onAllIn).toHaveBeenCalledTimes(1);
  });

  it('tries a failed file once more, and a second failure is null', async () => {
    const calls: Record<string, number> = {};
    vi.stubGlobal('fetch', vi.fn(async (path: string) => {
      const f = fileOf(path);
      calls[f] = (calls[f] ?? 0) + 1;
      if (f === 'latest.json' && calls[f] === 1) throw new TypeError('offline');
      if (f === 'previous.json') throw new TypeError('offline');
      return new Response(JSON.stringify(body[f]));
    }));
    expect(await loadMarket()).toEqual({ latest, previous: null, funds });
    expect(calls).toEqual({ 'latest.json': 2, 'previous.json': 2, 'funds.json': 1 });
  });

  it('does not retry a missing file', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await loadMarket()).toEqual({ latest: null, previous: null, funds: null });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('oldPricesLine', () => {
  const imports = [{ at: '2026-11-20T09:00:00Z' }, { at: '2026-11-28T18:30:00Z' }, { at: '2026-11-02T10:00:00Z' }];

  it('names the newest import while the latest close is missing', () => {
    expect(oldPricesLine({ isSample: false, members: [{}], imports } as never, { latest: null }))
      .toBe('Prices are from your last import (28 Nov 2026); the latest close hasn’t loaded.');
    expect(oldPricesLine({ isSample: false, members: [{}], imports: [] } as never, { latest: null }))
      .toBe('Prices are from your statements; the latest close hasn’t loaded.');
  });

  it('is null once the latest close is in, for the sample and for an empty family', () => {
    expect(oldPricesLine({ isSample: false, members: [{}], imports } as never, { latest })).toBeNull();
    expect(oldPricesLine({ isSample: true, members: [{}], imports } as never, { latest: null })).toBeNull();
    expect(oldPricesLine({ isSample: false, members: [], imports } as never, { latest: null })).toBeNull();
  });

  it('shows on Plan, a member and Simulate; Home has its own line', () => {
    expect(['plan', 'simulate', 'member-a'].map(showsOldPrices)).toEqual([true, true, true]);
    expect(['home', 'family', 'import'].map(showsOldPrices)).toEqual([false, false, false]);
  });
});
