import { describe, expect, it } from 'vitest';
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
});
