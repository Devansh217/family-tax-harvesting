import { describe, expect, it } from 'vitest';
import { tradebookSalesMissing } from './openingLots';
import { QTY_SCALE, type Txn } from './types';

// #62 part 1: a family saved before Tax P&L and tradebook rows got separate ids, which imported a Tax P&L and then a
// tradebook, has the tradebook's sale merged into the P&L row. The P&L row is dropped beside the tradebook, so the sale
// is in no row the engine uses. It can't be repaired on compute: the tradebook row was never stored. Made-up rows.
const PNL = 'Zerodha Tax P&L (Equity)', TB = 'Trade history (Zerodha)';
const t = (id: string, source: string, date: string, side: 'buy' | 'sell', extra: Partial<Txn> = {}): Txn =>
  ({ id, memberId: 'a', isin: 'INE000EXM001', date, side, qty: 100 * QTY_SCALE, amount: 1_00_000_00, source, account: 'Zerodha', ...extra });

describe('a tax P&L sale the stored trade history lacks (#62 part 1)', () => {
  it('a P&L sale inside the tradebook’s dates with no tradebook sale that day asks for the tradebook again', () => {
    const txns = [t('1', PNL, '2026-06-01', 'sell'), t('2', TB, '2024-01-01', 'buy'), t('3', TB, '2026-09-01', 'buy', { isin: 'INE000EXM002' })];
    expect(tradebookSalesMissing(txns)).toEqual([{ memberId: 'a', account: 'Zerodha' }]);
  });
  it('not when the tradebook holds that sale, in any spacing or case of the account', () => {
    const txns = [t('1', PNL, '2026-06-01', 'sell'), t('2', TB, '2024-01-01', 'buy'), t('3', TB, '2026-06-01', 'sell', { account: ' zerodha ' })];
    expect(tradebookSalesMissing(txns)).toEqual([]);
  });
  it('not for a sale outside the tradebook’s dates, a buyback, or an account with no tradebook', () => {
    expect(tradebookSalesMissing([t('1', PNL, '2026-06-01', 'sell'), t('2', TB, '2026-07-01', 'buy'), t('3', TB, '2026-09-01', 'buy')])).toEqual([]);
    expect(tradebookSalesMissing([t('1', PNL, '2026-06-01', 'sell', { buyback: true }), t('2', TB, '2024-01-01', 'buy'), t('3', TB, '2026-09-01', 'buy')])).toEqual([]);
    expect(tradebookSalesMissing([t('1', PNL, '2026-06-01', 'sell')])).toEqual([]);
  });
  it('not for a sale of a holding the tradebook never trades (a fund in a mixed P&L beside a share tradebook)', () => {
    const txns = [t('1', PNL, '2026-06-01', 'sell', { isin: 'INF000FND001' }), t('2', TB, '2024-01-01', 'buy'), t('3', TB, '2026-09-01', 'buy')];
    expect(tradebookSalesMissing(txns)).toEqual([]);
  });
});
