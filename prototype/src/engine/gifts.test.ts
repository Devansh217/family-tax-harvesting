import { describe, expect, it } from 'vitest';
import type { GiftInput } from './gifts';
import { buildLedger } from './ledger';
import { effectiveTxnsWithNotes, type HeldPosition } from './openingLots';
import { QTY_SCALE, type GiftAnswer, type Member, type PnlExit, type Txn } from './types';

const q = (n: number) => Math.round(n * QTY_SCALE);
const rs = (n: number) => Math.round(n * 100);
const ASOF = '2026-12-03', FILE = '2026-11-20', GIFT = '2026-08-03', X = 'INE000A01011';
const person = (id: string, relation: Member['relation'], over: Partial<Member> = {}): Member => ({ id, name: id.toUpperCase(), relation, age: 45, regime: 'new', type: 'person', ...over });
const FAMILY = [person('a', 'self'), person('b', 'parent', { age: 70 }), person('c', 'sibling')];
let seq = 0;
const trade = (memberId: string, side: 'buy' | 'sell', date: string, units: number, rupees: number, over: Partial<Txn> = {}): Txn =>
  ({ id: `t${++seq}`, memberId, isin: X, date, side, qty: q(units), amount: rs(rupees), source: 'Trade history · x', account: 'Zerodha', ...over });
const file = (memberId: string, units: number, rupees: number, over: Partial<HeldPosition> = {}): HeldPosition =>
  ({ memberId, isin: X, account: 'Zerodha', qty: q(units), ltQty: 0, cost: rs(rupees), asOf: FILE, source: 'Zerodha holdings', importId: `h-${memberId}`, canTrim: true, ...over });
/** A file that lists another share only: the account no longer holds X. */
const without = (memberId: string, over: Partial<HeldPosition> = {}) => file(memberId, 1, 100, { isin: 'INE000B01019', ...over });
const exit = (units: number, cost: number, amount: number, over: Partial<PnlExit> = {}): PnlExit =>
  ({ id: `e${++seq}`, memberId: 'a', account: 'Zerodha', isin: X, buyDate: '2022-05-02', date: GIFT, qty: q(units), cost: rs(cost), amount: rs(amount), ...over });
const answer = (over: Partial<GiftAnswer> = {}): GiftAnswer => ({ fromId: 'a', fromAccount: 'Zerodha', toId: 'b', isin: X, qty: q(100), date: GIFT, gift: true, ...over });
const run = (txns: Txn[], positions: HeldPosition[], over: Partial<GiftInput> = {}, asOf = ASOF) => {
  const r = effectiveTxnsWithNotes(txns, positions, asOf, [], [], { members: FAMILY, answers: [], exits: [], ...over });
  const ledger = buildLedger(r.txns, []);
  const lots = (id: string) => [...ledger.lots].filter(([k]) => k.startsWith(`${id}|${X}|`)).flatMap(([, l]) => l);
  return { ...r, ledger, lots };
};
const bought = () => [trade('a', 'buy', '2022-05-02', 100, 10_000)];
const asked = (r: ReturnType<typeof run>) => r.gifts.open.map((g) => `${g.fromId}>${g.toId} ${g.qty / QTY_SCALE} ${g.date}${g.booked ? ' booked' : ''}`);

describe('possible gifts (#31)', () => {
  it('asks about an exit the tradebook has no sale for, when a relative has that many new units', () => {
    const r = run(bought(), [without('a'), file('b', 100, 25_000)], { exits: [exit(100, 10_000, 25_000)] });
    expect(asked(r)).toEqual(['a>b 100 2026-08-03 booked']);
    // Asking changes nothing.
    expect(r.txns).toEqual(effectiveTxnsWithNotes(r.txns.length ? bought().map((t, i) => ({ ...t, id: r.txns[i]!.id })) : [], [without('a'), file('b', 100, 25_000)], ASOF).txns);
  });

  it('asks about units a holdings file shows have left, dated no later than either file', () => {
    expect(asked(run(bought(), [without('a'), file('b', 100, 25_000, { asOf: '2026-11-10' })]))).toEqual(['a>b 100 2026-11-10']);
    expect(asked(run(bought(), [without('a', { asOf: '2026-11-05' }), file('b', 100, 25_000)]))).toEqual(['a>b 100 2026-11-05']);
  });

  it('counts several lots of one exit as one gift, and an exit and the units that left once', () => {
    const r = run(bought(), [without('a'), file('b', 100, 25_000)], { exits: [exit(60, 6_000, 15_000), exit(40, 4_000, 10_000)] });
    expect(asked(r)).toEqual(['a>b 100 2026-08-03 booked']);
  });

  it('asks nothing when a tradebook sale explains the exit, or the other member\u2019s trades explain the units', () => {
    expect(asked(run([...bought(), trade('a', 'sell', GIFT, 100, 25_000)], [without('a'), file('b', 100, 25_000)], { exits: [exit(100, 10_000, 25_000)] }))).toEqual([]);
    expect(asked(run([...bought(), trade('b', 'buy', '2026-09-01', 100, 25_000)], [without('a'), file('b', 100, 25_000)]))).toEqual([]);
  });

  it('asks only between relatives, never from an HUF, never to a non-resident, never within one member', () => {
    const ask = (members: Member[]) => asked(run(bought(), [without('a'), file('b', 100, 25_000)], { members }));
    expect(ask([person('a', 'self'), person('b', 'other')])).toEqual([]);
    expect(ask([person('a', 'other', { type: 'huf', hufMemberIds: ['b'] }), person('b', 'self')])).toEqual([]);
    expect(ask([person('a', 'self'), person('b', 'parent', { resident: false })])).toEqual([]);
    expect(asked(run(bought(), [without('a'), file('a', 100, 25_000, { account: 'Angel One' })]))).toEqual([]);
  });

  it('an ordinary sale, with no tradebook to compare, is asked about only when the units are equal', () => {
    const sale = [trade('a', 'buy', '2022-05-02', 100, 10_000, { source: 'Zerodha Tax P&L' }), trade('a', 'sell', GIFT, 100, 25_000, { source: 'Zerodha Tax P&L' })];
    expect(asked(run(sale, [file('b', 100, 25_000)]))).toEqual(['a>b 100 2026-08-03 booked']);
    expect(asked(run(sale, [file('b', 300, 75_000)]))).toEqual([]);
  });

  it('units the broker calls long-term are not a recent gift', () => {
    expect(asked(run(bought(), [without('a'), file('b', 100, 25_000, { ltQty: q(100) })]))).toEqual([]);
  });

  it('a no is not asked again; further units are', () => {
    const no = [answer({ gift: false, qty: q(40), date: FILE })];
    const left = (held: number) => run(bought(), [file('a', 100 - held, 1_000, { ltQty: q(100 - held) }), file('b', held, held * 250)], { answers: no });
    expect(asked(left(40))).toEqual([]);
    expect(asked(left(60))).toEqual(['a>b 20 2026-11-20']);
  });

  it('once the units are taken by a yes, no other receiver or giver is asked about them', () => {
    const positions = [without('a'), file('b', 100, 25_000), file('c', 100, 25_000)];
    expect(asked(run(bought(), positions))).toEqual(['a>b 100 2026-11-20', 'a>c 100 2026-11-20']);
    expect(asked(run(bought(), positions, { answers: [answer({ date: FILE })] }))).toEqual([]);
  });

  it('drops the "bought before" question for units a gift question is about', () => {
    const asks = (over: Partial<GiftInput> = {}) => run(bought(), [without('a'), file('b', 100, 25_000)], over).undatedShares.filter((u) => u.isin === X).map((u) => u.memberId);
    expect(asks()).toEqual([]);
    expect(asks({ answers: [answer({ gift: false, date: FILE })] })).toEqual(['b']);
  });
});

describe('a yes hands the lots over (#31)', () => {
  const two = () => [trade('a', 'buy', '2022-05-02', 60, 6_000), trade('a', 'buy', '2024-05-02', 90, 18_000)];

  it('gives the receiver the giver\u2019s oldest lots, with their cost and dates', () => {
    const r = run(two(), [file('a', 50, 10_000, { ltQty: q(50) }), file('b', 100, 25_000)], { answers: [answer()], exits: [exit(60, 6_000, 15_000), exit(40, 8_000, 10_000)] });
    expect(r.lots('b')).toMatchObject([{ date: '2022-05-02', qty: q(60), cost: rs(6_000) }, { date: '2024-05-02', qty: q(40), cost: rs(8_000) }]);
    expect(r.lots('b').some((l) => l.estimated)).toBe(false);
    expect(r.lots('a')).toMatchObject([{ date: '2024-05-02', qty: q(50), cost: rs(10_000) }]);
    expect(r.ledger.realised).toEqual([]);
    expect(r.undatedShares).toEqual([]);
  });

  it('a giver with no tradebook keeps the sale the broker booked', () => {
    const sale = [trade('a', 'buy', '2022-05-02', 100, 10_000, { source: 'Zerodha Tax P&L' }), trade('a', 'sell', GIFT, 100, 25_000, { source: 'Zerodha Tax P&L' })];
    const r = run(sale, [file('b', 100, 25_000)], { answers: [answer()] });
    expect(r.ledger.realised).toMatchObject([{ memberId: 'a', gain: rs(15_000) }]);
    expect(r.lots('b')).toMatchObject([{ date: '2022-05-02', qty: q(100), cost: rs(10_000) }]);
  });

  it('keeps the receiver\u2019s own units apart: only the gifted ones change', () => {
    const r = run(bought(), [without('a'), file('b', 150, 35_000, { ltQty: q(50) })], { answers: [answer({ date: FILE })] });
    const lots = r.lots('b');
    expect(lots.reduce((s, l) => s + l.qty, 0)).toBe(q(150));
    // No file says when the gift came, so it can't be placed among B's other undated units: guessed, at A's cost.
    expect(lots.filter((l) => l.gift)).toMatchObject([{ qty: q(100), cost: rs(10_000), estimated: true }]);
    expect(lots.filter((l) => !l.gift)).toMatchObject([{ qty: q(50), approx: true }]);
  });

  it('units the giver\u2019s history can\u2019t date stay guessed', () => {
    // A's tradebook starts after the units were bought: only the exit shows them.
    const r = run([trade('a', 'buy', '2026-05-04', 1, 100, { isin: 'INE000B01019' })], [without('a'), file('b', 100, 25_000)], { answers: [answer()], exits: [exit(100, 10_000, 25_000)] });
    expect(r.lots('b')).toMatchObject([{ qty: q(100), estimated: true }]);
  });

  it('a trade by the receiver on the gift\u2019s day never squares off with the gift', () => {
    const r = run([...bought(), trade('b', 'buy', '2026-02-02', 30, 6_000), trade('b', 'sell', GIFT, 30, 7_500)], [without('a'), file('b', 100, 25_000)], { answers: [answer()], exits: [exit(100, 10_000, 25_000)] });
    expect(r.ledger.intraday).toEqual([]);
    expect(r.ledger.realised).toMatchObject([{ memberId: 'b', buyDate: '2026-02-02', gain: rs(1_500) }]);
    expect(r.lots('b')).toMatchObject([{ date: '2022-05-02', qty: q(100) }]);
  });

  it('still holds after the receiver sells some or all of the units', () => {
    const exits = [exit(100, 10_000, 25_000)];
    const some = run([...bought(), trade('b', 'sell', '2026-10-05', 40, 10_400)], [without('a'), file('b', 60, 15_000)], { answers: [answer()], exits });
    expect(some.ledger.realised).toMatchObject([{ memberId: 'b', buyDate: '2022-05-02', gain: rs(6_400), term: 'lt' }]);
    expect(some.lots('b')).toMatchObject([{ date: '2022-05-02', qty: q(60), cost: rs(6_000) }]);
    const all = run([...bought(), trade('b', 'sell', '2026-10-05', 100, 26_000)], [without('a'), without('b')], { answers: [answer()], exits });
    expect(all.gifts.used).toHaveLength(1);
    expect(all.ledger.realised).toMatchObject([{ memberId: 'b', buyDate: '2022-05-02', gain: rs(16_000), term: 'lt' }]);
    expect(all.ledger.warnings).toEqual([]);
  });

  it('the same answer holds when a newer holdings file, or the tax P&L, arrives later', () => {
    const answers = [answer({ date: '2026-11-10' })];
    const early = run(bought(), [without('a', { asOf: '2026-11-10' }), file('b', 100, 25_000)], { answers });
    const newer = run(bought(), [without('a', { asOf: '2026-11-30' }), file('b', 100, 25_000, { asOf: '2026-12-01' })], { answers });
    const withPnl = run(bought(), [without('a'), file('b', 100, 25_000)], { answers, exits: [exit(100, 10_000, 25_000)] });
    for (const r of [early, newer, withPnl]) {
      expect(asked(r)).toEqual([]);
      expect(r.lots('b')).toMatchObject([{ date: '2022-05-02', qty: q(100), cost: rs(10_000) }]);
    }
    expect(withPnl.gifts.used).toMatchObject([{ date: GIFT, booked: true }]);
  });

  it('a yes the files no longer support is ignored, as is one naming a member who has gone', () => {
    const plain = run(bought(), [file('a', 100, 10_000, { ltQty: q(100) }), file('b', 100, 25_000)]);
    const stale = run(bought(), [file('a', 100, 10_000, { ltQty: q(100) }), file('b', 100, 25_000)], { answers: [answer(), answer({ toId: 'gone' })] });
    expect(stale.gifts.used).toEqual([]);
    expect(stale.ledger.realised).toEqual(plain.ledger.realised);
    expect(stale.lots('b')).toMatchObject([{ estimated: true, cost: rs(25_000) }]);
  });

  it('marks whose income it is when the gift is clubbed back', () => {
    const members = [person('a', 'self'), person('b', 'spouse')];
    const r = run(bought(), [without('a'), file('b', 100, 25_000)], { members, answers: [answer({ date: FILE })] });
    expect(r.lots('b')).toMatchObject([{ gift: { clubbedTo: 'a' } }]);
  });
});
