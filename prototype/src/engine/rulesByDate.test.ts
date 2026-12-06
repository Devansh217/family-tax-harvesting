import { describe, expect, it } from 'vitest';
import { applyImport, emptyState, normalizeState } from '../store';
import { computeFamily, type FamilyState } from './family';
import { rulesFor } from './rules';
import { holidaysFor, NSE_HOLIDAYS_2027 } from './season';
import { QTY_SCALE, type Member, type Security } from './types';

// #182: the tax year follows the date. Made-up member and share.
const rs = (n: number) => Math.round(n * 100);
const me: Member = { id: 'a', name: 'A', relation: 'self', age: 40, regime: 'new', type: 'person', income: [{ kind: 'salary', amount: rs(20_00_000), from: 'manual' }] };
const share: Security = { isin: 'INE000SHR001', name: 'Example Share', taxType: 'equity', listed: true, price: rs(200) };
const t = (id: string, date: string, side: 'buy' | 'sell', units: number, amount: number) =>
  ({ id, memberId: 'a', isin: share.isin, date, side, qty: units * QTY_SCALE, amount: rs(amount), source: 't', account: 'Z' });

describe('#182 the rules follow the date', () => {
  it('on 2 Apr 2027 a sale on 1 Apr 2027 uses the new year room, and a FY 2026-27 sale uses none', () => {
    const txns = [t('b', '2024-01-01', 'buy', 2000, 2_00_000), t('s1', '2026-06-01', 'sell', 1000, 1_50_000), t('s2', '2027-04-01', 'sell', 500, 70_000)];
    const rules = rulesFor('2027-04-02');
    expect(rules).toMatchObject({ label: 'FY 2027-28', start: '2027-04-01', end: '2028-03-31' });
    const y = computeFamily({ members: [me], securities: [share], txns, positions: [] } as unknown as FamilyState, '2027-04-02', rules).members[0]!.year;
    // Only the 1 Apr 2027 sale (₹70,000 − ₹50,000) is this year's; the ₹50,000 gain of June 2026 is last year's.
    expect(y.ltGains).toBe(rs(20_000));
    expect(y.room.free).toBe(rs(1_05_000));
  });

  it('the NSE holiday list is the one for the year the tax year ends in, and none is assumed for a year not published', () => {
    expect(holidaysFor(rulesFor('2026-12-06'))).toBe(NSE_HOLIDAYS_2027);
    expect(holidaysFor(rulesFor('2027-04-02'))).toBeUndefined();
  });

  // Reviewer's made-up case: on 2 Apr 2027, a 1 Apr 2027 sale gains ₹2,50,000 long-term; last year's carried loss or F&O loss must not offset it.
  const yearOf = (m: Member) => {
    const txns = [t('b', '2024-01-01', 'buy', 1000, 1_00_000), t('s', '2027-04-01', 'sell', 1000, 3_50_000)];
    return computeFamily({ members: [m], securities: [share], txns, positions: [] } as unknown as FamilyState, '2027-04-02', rulesFor('2027-04-02'));
  };
  it.each([
    ['a carried loss', { carriedLoss: { st: 0, lt: rs(3_00_000), year: 'FY 2026-27' } }],
    ['an F&O loss', { business: { fno: -rs(5_00_000), year: 'FY 2026-27' } }],
  ])('%s entered for FY 2026-27 is not used in FY 2027-28', (_, extra) => {
    const f = yearOf({ ...me, ...extra }), v = f.members[0]!;
    // (₹2,50,000 − ₹1,25,000) × 12.5% × 1.04 = ₹16,250, and no room or harvest from an old loss.
    expect(v.year.tax).toBe(rs(16_250));
    expect(v.year.room.free).toBe(0);
    expect(f.moves).toEqual([]);
  });

  it('the same carried loss stamped FY 2027-28 is used', () => {
    expect(yearOf({ ...me, carriedLoss: { st: 0, lt: rs(3_00_000), year: 'FY 2027-28' } }).members[0]!.year.tax).toBe(0);
  });

  it('a saved carried loss or trading figure without a year was entered for FY 2026-27', () => {
    const s = normalizeState({ version: 1, members: [{ ...me, carriedLoss: { st: 1, lt: 2 }, business: { fno: 3, year: 7 } }] } as never)!;
    expect(s.members[0]!.carriedLoss?.year).toBe('FY 2026-27');
    expect(s.members[0]!.business?.year).toBe('FY 2026-27');
  });

  it('a carried loss with no year (an unmigrated copy, as the alerts function reads) is FY 2026-27 and not used in FY 2027-28', () => {
    expect(yearOf({ ...me, carriedLoss: { st: 0, lt: rs(3_00_000) } }).members[0]!.year.tax).toBe(rs(16_250));
  });

  it("a FY 2025-26 Tax P&L's F&O figure is stamped FY 2025-26, so it never counts as this year's", () => {
    const pnl = (from: string, to: string, fno: number) => ({ format: 'Zerodha Tax P&L', txns: [], prices: [], skipped: 0, warnings: [],
      brokerSummary: { broker: 'Zerodha', from, to, intraday: null, equityShortTerm: 0, equityLongTerm: 0, mfShortTerm: null, mfLongTerm: null, fno: rs(fno), fnoTurnover: null } });
    let s = { ...emptyState(), members: [me] };
    s = applyImport(s, 'a', 'old-pnl', pnl('2025-04-01', '2026-03-31', -5_00_000));
    expect(s.members[0]!.business).toMatchObject({ fno: -rs(5_00_000), year: 'FY 2025-26' });
    s = applyImport(s, 'a', 'now-pnl', pnl('2026-04-01', '2026-11-30', -1_000));
    expect(s.members[0]!.business).toMatchObject({ fno: -rs(1_000), year: 'FY 2026-27' });
    // An older year's P&L imported after never replaces this year's figure.
    s = applyImport(s, 'a', 'old-pnl-2', pnl('2025-04-01', '2026-03-31', -5_00_000));
    expect(s.members[0]!.business).toMatchObject({ fno: -rs(1_000), year: 'FY 2026-27' });
  });
});
