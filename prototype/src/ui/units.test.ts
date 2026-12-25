import { describe, expect, it } from 'vitest';
import type { Txn } from '../engine/types';
import { unitMismatches } from './units';

const q = (n: number) => n * 10_000;
const t = (side: 'buy' | 'sell', date: string, units: number, over: Partial<Txn> = {}): Txn => ({
  id: `${side}${date}${units}`, memberId: 'a', isin: 'X', date, side, qty: q(units), amount: units * 100_00, source: 'Trade history · tb', ...over,
});
const held = (units: number, ltUnits = 0) => [{ isin: 'X', qty: q(units), ltQty: q(ltUnits) }];
const pos = (units: number, asOf?: string, ltUnits?: number) => ({ memberId: 'a', isin: 'X', qty: q(units), asOf, source: 'Demat CAS (NSDL / CDSL)', ...(ltUnits == null ? {} : { ltQty: q(ltUnits) }) });

describe('statement units against the history', () => {
  it('a sale after the statement date is not a mismatch', () => {
    expect(unitMismatches('a', held(0), [t('sell', '2026-11-05', 15)], [pos(15, '2026-10-31')])).toEqual([]);
  });

  it('a purchase after the statement date is not a mismatch', () => {
    expect(unitMismatches('a', held(73), [t('buy', '2026-11-10', 10)], [pos(63, '2026-10-31')])).toEqual([]);
  });

  it('still flags units the history does not explain, with the units held on the statement date', () => {
    expect(unitMismatches('a', held(41), [t('buy', '2026-11-10', 9)], [pos(50, '2026-10-31')])).toMatchObject([{ isin: 'X', statement: q(50), history: q(32) }]);
  });

  it('a statement without a date is compared with today', () => {
    expect(unitMismatches('a', held(40), [], [pos(50)])).toMatchObject([{ statement: q(50), history: q(40) }]);
  });

  it('checks long-term units only when nothing traded since the statement', () => {
    expect(unitMismatches('a', held(50, 20), [], [pos(50, undefined, 50)])).toMatchObject([{ statement: q(50), history: q(50), lt: { statement: q(50), history: q(20) } }]);
    expect(unitMismatches('a', held(60, 20), [t('buy', '2026-11-10', 10)], [pos(50, '2026-10-31', 50)])).toEqual([]);
  });

  it('skips a holding whose later sale the history could not match (its own warning says so)', () => {
    // CAS on 31 Oct: 15 units. A tradebook sells 15 on 5 Nov in another account with no buys: the ledger warns and keeps 15.
    const sell = t('sell', '2026-11-05', 15, { account: 'Zerodha' });
    expect(unitMismatches('a', held(15), [sell], [pos(15, '2026-10-31')], [{ memberId: 'a', isin: 'X', date: '2026-11-05' }])).toEqual([]);
    // A warning from before the statement date does not hide a real gap.
    expect(unitMismatches('a', held(41), [t('buy', '2026-11-10', 9)], [pos(50, '2026-10-31')], [{ memberId: 'a', isin: 'X', date: '2026-06-01' }])).toHaveLength(1);
  });

  it('ignores other members', () => {
    expect(unitMismatches('b', held(0), [], [pos(50)])).toEqual([]);
  });
});

describe('units long-term only from the family\'s date answer (#180)', () => {
  it('are not a long-term mismatch with the holdings file that counted them short-term', () => {
    const lots = [{ account: 'Zerodha', qty: q(150), term: 'lt' as const, answered: true as const }];
    const file = { memberId: 'a', isin: 'X', qty: q(150), ltQty: 0, asOf: '2026-03-31', source: 'Zerodha holdings', account: 'Zerodha' };
    expect(unitMismatches('a', [{ isin: 'X', qty: q(150), ltQty: q(150), lots }], [], [file])).toEqual([]);
  });

  it('gifted units are long-term here and short-term to the broker: no mismatch, but a wrong unit count still shows (#31)', () => {
    const file = { ...pos(100, undefined, 0), account: 'Zerodha', source: 'Zerodha holdings' };
    const gifted = (n: number, giftId?: string) => [{ isin: 'X', qty: q(n), ltQty: q(n), lots: [{ account: 'Zerodha', qty: q(n), term: 'lt' as const, ...(giftId ? { giftId } : {}) }] }];
    expect(unitMismatches('a', gifted(100, 'g'), [], [file])).toEqual([]);
    expect(unitMismatches('a', gifted(100), [], [file])).toHaveLength(1);
    expect(unitMismatches('a', gifted(90, 'g'), [], [file])).toHaveLength(1);
  });
});
