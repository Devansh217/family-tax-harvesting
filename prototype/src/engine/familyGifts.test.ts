import { describe, expect, it } from 'vitest';
import { reconcile } from '../reconcile';
import type { BrokerSummary } from '../parsers';
import { planGaps } from '../ui/plan';
import { computeFamily, type FamilyState } from './family';
import { FY_2026_27 as R } from './rules';
import { QTY_SCALE, type GiftAnswer, type Member, type PnlExit, type Security, type Txn } from './types';

const q = (n: number) => Math.round(n * QTY_SCALE);
const rs = (n: number) => Math.round(n * 100);
const ASOF = '2026-12-03', X = 'INE000A01011';
const person = (id: string, relation: Member['relation']): Member =>
  ({ id, name: id.toUpperCase(), relation, age: 45, regime: 'new', type: 'person', income: [{ kind: 'other', amount: rs(5_00_000), from: 'manual' }] });
const sec: Security = { isin: X, name: 'EXAMPLE', taxType: 'equity', listed: true, price: rs(260) };
const trade = (memberId: string, side: 'buy' | 'sell', date: string, units: number, rupees: number): Txn =>
  ({ id: `${memberId}${side}${date}`, memberId, isin: X, date, side, qty: q(units), amount: rs(rupees), source: 'Trade history · x', account: 'Zerodha' });
const file = (memberId: string, isin: string, units: number, rupees: number) =>
  ({ memberId, isin, account: 'Zerodha', qty: q(units), ltQty: 0, cost: rs(rupees), asOf: '2026-11-20', source: 'Zerodha holdings', importId: `h-${memberId}`, canTrim: true });
const pnl = (memberId: string, over: Partial<BrokerSummary>) => ({ memberId, account: 'Zerodha', summary: {
  broker: 'Zerodha', from: '2026-04-01', to: '2026-11-30', intraday: null, equityShortTerm: 0, equityLongTerm: 0, mfShortTerm: null, mfLongTerm: null, ...over,
} as BrokerSummary });
const exit: PnlExit = { id: 'e', memberId: 'a', account: 'Zerodha', isin: X, buyDate: '2022-05-02', date: '2026-08-03', qty: q(100), cost: rs(10_000), amount: rs(25_000) };
const yes: GiftAnswer = { fromId: 'a', fromAccount: 'Zerodha', toId: 'b', isin: X, qty: q(100), date: '2026-08-03', gift: true };
/** A bought 100 at ₹100 in 2022 and gave them to B on 3 Aug, when they were worth ₹250. The price is now ₹260. */
const family = (over: Partial<FamilyState> = {}): FamilyState => ({
  members: [person('a', 'self'), person('b', 'parent')], securities: [sec],
  txns: [trade('a', 'buy', '2022-05-02', 100, 10_000)],
  positions: [file('a', 'INE000B01019', 1, 100), file('b', X, 100, 25_000)],
  brokerSummaries: [pnl('a', { equityLongTerm: rs(15_000) })], pnlExits: [exit], giftAnswers: [], ...over,
});
const run = (s: FamilyState) => computeFamily(s, ASOF, R);
const view = (f: ReturnType<typeof run>, id: string) => f.members.find((m) => m.member.id === id)!;
const movesOf = (f: ReturnType<typeof run>, id: string) => f.moves.filter((m) => m.kind !== 'wait' && 'isin' in m && m.isin === X && JSON.stringify(m).includes(`"${id}"`));

describe('a gift within the family, in the family view (#31)', () => {
  it('a yes gives the receiver the giver\u2019s cost and dates, and a move they can use', () => {
    const before = run(family()), after = run(family({ giftAnswers: [yes] }));
    expect(before.gifts.open).toMatchObject([{ fromId: 'a', toId: 'b', qty: q(100), booked: true }]);
    expect(movesOf(before, 'b')).toEqual([]);
    expect(after.gifts).toMatchObject({ open: [], used: [{ fromId: 'a', toId: 'b', brokerCost: rs(25_000) }] });
    expect(view(after, 'b').holdings.find((h) => h.isin === X)).toMatchObject({ qty: q(100), cost: rs(10_000), ltGain: rs(16_000), uncertainLots: 0 });
    expect(after.moves.find((m) => m.kind === 'harvest_gain' && m.memberId === 'b')).toMatchObject({ gain: rs(16_000), reasons: expect.arrayContaining([expect.stringContaining("A's cost and buy dates")]) });
  });

  it('the giver\u2019s booked figures stay as the broker shows them', () => {
    const before = run(family()), after = run(family({ giftAnswers: [yes] }));
    expect(after.brokerAdjustments).toEqual(before.brokerAdjustments);
    expect(after.brokerAdjustments).toMatchObject([{ memberId: 'a', gain: rs(15_000), term: 'lt' }]);
    expect(view(after, 'a').year.ltNet).toBe(rs(15_000));
  });

  it('the receiver\u2019s sale books the true gain, though their broker counts from the gift\u2019s day', () => {
    // B sells all 100 at ₹260: ₹16,000 long-term from A's 2022 cost. B's broker shows ₹1,000 short-term.
    const sold = { txns: [trade('a', 'buy', '2022-05-02', 100, 10_000), trade('b', 'sell', '2026-10-05', 100, 26_000)], positions: [file('a', 'INE000B01019', 1, 100), file('b', 'INE000B01019', 1, 100)] };
    const f = run(family({ ...sold, giftAnswers: [yes], brokerSummaries: [pnl('b', { equityShortTerm: rs(1_000) })] }));
    expect(view(f, 'b').year).toMatchObject({ ltNet: rs(16_000), stNet: 0 });
    expect(f.brokerAdjustments).toEqual([]);
    expect(reconcile(f, pnl('b', { equityShortTerm: rs(1_000) })).every((l) => l.ok)).toBe(true);
  });

  it('a gift to a spouse gets no move: the gain would be the giver\u2019s', () => {
    const f = run(family({ members: [person('a', 'self'), person('b', 'spouse')], giftAnswers: [yes] }));
    expect(movesOf(f, 'b')).toEqual([]);
    expect(view(f, 'b').holdings.find((h) => h.isin === X)).toMatchObject({ cost: rs(10_000), uncertainLots: 0, lots: [{ clubbedTo: 'a' }] });
  });

  it('the plan asks about the gift instead of asking for a file, until it is answered', () => {
    const keys = (s: FamilyState) => { const f = run(s); return planGaps(f, f.positions).filter((g) => g.memberId === 'b').map((g) => g.key); };
    expect(keys(family())).toEqual(['gift_question']);
    expect(keys(family({ giftAnswers: [yes] }))).toEqual([]);
    expect(keys(family({ giftAnswers: [{ ...yes, gift: false }] }))).toEqual(['shares_no_dates']);
  });

  it('a no changes no figure', () => {
    const strip = ({ gifts: _g, holdingsNotes: _h, ...f }: ReturnType<typeof run>) => f;
    expect(strip(run(family({ giftAnswers: [{ ...yes, gift: false }] })))).toEqual(strip(run(family())));
  });

  it('a gift that explains a Tax P&L sale quiets "import your trade history again"; a no brings it back', () => {
    const p = (side: 'buy' | 'sell', date: string, rupees: number): Txn => ({ ...trade('a', side, date, 100, rupees), id: `p${side}`, source: 'Zerodha Tax P&L' });
    const s = { pnlExits: [], txns: [trade('a', 'buy', '2022-05-02', 100, 10_000), { ...trade('a', 'buy', '2026-11-02', 1, 100), isin: 'INE000B01019' }, p('buy', '2022-05-02', 10_000), p('sell', '2026-08-03', 25_000)] };
    expect(run(family(s)).tradebookAgain).toEqual([]);
    expect(run(family({ ...s, giftAnswers: [yes] })).tradebookAgain).toEqual([]);
    expect(run(family({ ...s, giftAnswers: [{ ...yes, gift: false }] })).tradebookAgain).toHaveLength(1);
  });
});
