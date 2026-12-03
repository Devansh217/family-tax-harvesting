import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadMarket, PRICE_TIMEOUT_MS, waitsForMarket } from './market';

// #142: a real family's figures wait for today's prices, and the price files can never hold the screens.

const real = { isSample: false, members: [{ id: 'a' }] } as never;
const sample = { isSample: true, members: [{ id: 'a' }] } as never;
const empty = { isSample: false, members: [] } as never;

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

  it('settles with nulls when the files never answer, after the time limit', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_: string, init: RequestInit) => new Promise((_res, rej) => {
      init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
    })));
    let done = false;
    const p = loadMarket().then((m) => { done = true; return m; });
    await vi.advanceTimersByTimeAsync(PRICE_TIMEOUT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toEqual({ latest: null, previous: null, funds: null });
  });

  it('settles with nulls when the network fails, and keeps good files', async () => {
    const latest = { date: '2026-12-02', prices: { X: 100 } };
    vi.stubGlobal('fetch', vi.fn(async (path: string) => {
      if (path.endsWith('latest.json')) return new Response(JSON.stringify(latest));
      throw new TypeError('offline');
    }));
    expect(await loadMarket()).toEqual({ latest, previous: null, funds: null });
  });
});
