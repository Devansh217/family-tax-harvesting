import { describe, expect, it } from 'vitest';
import { guessedByImport, importCounts, ltLabel, unitWord } from './format';

describe('ltLabel', () => {
  it('a net loss reads as a loss', () => {
    expect(ltLabel(-168800)).toBe(` · ₹1,688 long-term loss (not yet booked)`);
  });
  it('a gain reads as a gain', () => {
    expect(ltLabel(500000)).toBe(` · ₹5,000 long-term gains`);
  });
});

describe('unitWord', () => {
  it('says shares for a listed share and units for a fund, singular for one', () => {
    expect(unitWord('INE154A01025', 300 * 10_000)).toBe('shares');
    expect(unitWord('INE154A01025', 10_000)).toBe('share');
    expect(unitWord('INF0SAMPLE01', 1_811.111 * 10_000)).toBe('units');
    expect(unitWord('INF0SAMPLE01', 10_000)).toBe('unit');
  });
});

describe('importCounts (#33)', () => {
  const rec = { id: 'imp1', txns: 11, prices: 11 };
  const lot = (isin: string, estimated?: true) => ({ importId: 'imp1', isin, ...(estimated ? { estimated } : {}) });
  it('names guessed fund lots apart from transactions', () => {
    const txns = Array.from({ length: 11 }, (_, k) => lot(`INF00000000${k}`, true));
    expect(importCounts(rec, txns)).toBe('11 fund lots with guessed dates · 11 prices');
  });
  it('counts real trades as transactions, singular when one', () => {
    expect(importCounts({ id: 'imp1', txns: 2, prices: 1 }, [lot('INE1'), lot('INF1', true), { importId: 'other', isin: 'X', estimated: true }]))
      .toBe('1 transaction · 1 fund lot with a guessed date · 1 price');
  });
  it('says lots, not fund lots, when a guessed lot is a share', () => {
    expect(importCounts({ id: 'imp1', txns: 2, prices: 0 }, [lot('INE1', true), lot('INF1', true)])).toBe('2 lots with guessed dates · 0 prices');
  });
  it('a file with no trades says 0 transactions, as before', () => {
    expect(importCounts({ id: 'imp1', txns: 0, prices: 4 }, [])).toBe('0 transactions · 4 prices');
  });
});

describe('guessedByImport (#231)', () => {
  it('groups the guessed lots by import once, so each file row reads only its own and counts the same', () => {
    const txns = [
      { importId: 'imp1', isin: 'INF1', estimated: true }, { importId: 'imp1', isin: 'INE1' },
      { importId: 'imp2', isin: 'INE2', estimated: true }, { isin: 'INE3', estimated: true },
    ];
    const g = guessedByImport(txns);
    expect([...g.keys()]).toEqual(['imp1', 'imp2']);
    expect(g.get('imp1')).toEqual([txns[0]]);
    for (const rec of [{ id: 'imp1', txns: 2, prices: 0 }, { id: 'imp2', txns: 1, prices: 3 }, { id: 'imp3', txns: 4, prices: 0 }])
      expect(importCounts(rec, g.get(rec.id) ?? [])).toBe(importCounts(rec, txns));
  });
});
