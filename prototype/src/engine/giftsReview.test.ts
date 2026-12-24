import { describe, expect, it } from 'vitest';
import type { BrokerSummary } from '../parsers';
import { isLongTerm } from './dates';
import { computeFamily, simulateSale, type FamilyState } from './family';
import type { HeldPosition } from './openingLots';
import { FY_2026_27 as R } from './rules';
import { summariseYear } from './tax';
import { QTY_SCALE, type GiftAnswer, type Member, type PnlExit, type Realised, type Security, type Txn } from './types';

// Made-up families from the guardrail review of the gift matching (#31). A gives, B receives; the price is ₹260.
const q = (n: number) => Math.round(n * QTY_SCALE);
const rs = (n: number) => Math.round(n * 100);
const ASOF = '2026-12-03', X = 'INE000A01011', Y = 'INE000B01019', F = 'INF000A01AB1';
const person = (id: string, relation: Member['relation'], income = 5_00_000): Member =>
  ({ id, name: id.toUpperCase(), relation, age: 45, regime: 'new', type: 'person', income: [{ kind: 'other', amount: rs(income), from: 'manual' }] });
const sec = (isin: string): Security => ({ isin, name: isin, taxType: 'equity', listed: isin !== F, price: rs(260) });
let seq = 0;
const trade = (memberId: string, side: 'buy' | 'sell', date: string, units: number, rupees: number, isin = X): Txn =>
  ({ id: `t${++seq}`, memberId, isin, date, side, qty: q(units), amount: rs(rupees), source: 'Trade history · x', account: 'Zerodha' });
const file = (memberId: string, isin: string, units: number, rupees: number, over: Partial<HeldPosition> = {}): HeldPosition =>
  ({ memberId, isin, account: 'Zerodha', qty: q(units), ltQty: 0, cost: rs(rupees), asOf: '2026-11-20', source: 'Zerodha holdings', importId: `h-${memberId}`, canTrim: true, ...over });
const yes = (units: number, over: Partial<GiftAnswer> = {}): GiftAnswer => ({ fromId: 'a', fromAccount: 'Zerodha', toId: 'b', isin: X, qty: q(units), date: '2026-11-20', gift: true, ...over });
const run = (s: Partial<FamilyState>) => computeFamily({ members: [person('a', 'self'), person('b', 'parent')], securities: [sec(X), sec(Y), sec(F)], txns: [], positions: [], ...s }, ASOF, R);
const view = (f: ReturnType<typeof run>, id: string) => f.members.find((m) => m.member.id === id)!;
const lotsOf = (f: ReturnType<typeof run>, id: string, isin = X) => view(f, id).holdings.find((h) => h.isin === isin)?.lots ?? [];

describe('gifts: cases from the guardrail review (#31)', () => {
  it('a clubbed loss is never the holder\u2019s, and counts for no one', () => {
    // A bought 1,000 at ₹500; the spouse sold them at ₹260: a ₹2,40,000 loss, A's. The spouse's own ₹1,20,000 gain stands.
    const s = (relation: Member['relation']): Partial<FamilyState> => ({
      members: [person('a', 'self'), person('b', relation)],
      txns: [trade('a', 'buy', '2024-05-02', 1000, 5_00_000), trade('b', 'sell', '2026-10-05', 1000, 2_60_000), trade('b', 'buy', '2023-05-02', 1000, 1_40_000, Y), trade('b', 'sell', '2026-10-05', 1000, 2_60_000, Y)],
      positions: [file('a', F, 1, 100), file('b', F, 1, 100)], giftAnswers: [yes(1000)],
    });
    const spouse = run(s('spouse'));
    expect(spouse.gifts.used).toHaveLength(1);
    expect(view(spouse, 'b').year).toMatchObject({ ltNet: rs(1_20_000), room: { free: rs(5_000) } });
    expect(view(spouse, 'a').year.lossCarriedForward.lt).toBe(0);
    // The app can't tell a son's wife (clubbed) from a son-in-law (not): the loss frees no one's room.
    const members = [person('a', 'self'), person('c', 'child_adult'), { ...person('b', 'other'), spouseId: 'c' }];
    const inLaw = run({ ...s('spouse'), members: [members[0]!, { ...members[1]!, parentIds: ['a'] }, members[2]!] });
    expect(inLaw.gifts.used).toMatchObject([{ clubbedMaybe: true }]);
    expect(view(inLaw, 'b').year.room.free).toBe(rs(5_000));
    expect(view(inLaw, 'a').year.lossCarriedForward.lt).toBe(0);
  });

  it('an undated gift keeps the day it was asked about when newer files come in', () => {
    // 2,000 at ₹100 (2022) and 2,000 at ₹200 (2024). 2,000 had left by 10 Aug; A sold 2,000 on 5 Oct.
    const txns = [trade('a', 'buy', '2022-05-02', 2000, 2_00_000), trade('a', 'buy', '2024-05-02', 2000, 4_00_000), trade('a', 'sell', '2026-10-05', 2000, 5_20_000)];
    const f = run({ txns, positions: [file('a', Y, 1, 100), file('b', X, 2000, 5_00_000)], giftAnswers: [yes(2000, { date: '2026-08-10' })] });
    expect(lotsOf(f, 'b')).toMatchObject([{ date: '2022-05-02', qty: q(2000), cost: rs(2_00_000), certain: true }]);
  });

  it('when the giver also sold in the time the gift could have been made, its lots stay guessed', () => {
    const txns = [trade('a', 'buy', '2022-05-02', 2000, 2_00_000), trade('a', 'buy', '2024-05-02', 2000, 4_00_000), trade('a', 'sell', '2026-10-05', 2000, 5_20_000)];
    const f = run({ txns, positions: [file('a', Y, 1, 100), file('b', X, 2000, 5_00_000)], giftAnswers: [yes(2000)] });
    expect(f.gifts.used).toHaveLength(1);
    expect(lotsOf(f, 'b').every((l) => !l.certain)).toBe(true);
    expect(f.moves.filter((m) => m.kind === 'harvest_gain')).toEqual([]);
  });

  /** What a yes the files can't prove must leave as it was: everything but the moves and which lots a move may use. */
  const figures = (f: ReturnType<typeof run>) => ({
    booked: f.booked, adj: f.brokerAdjustments, years: f.members.map((m) => [m.year, m.plan, m.planned]),
    lots: f.members.map((m) => m.holdings.map((h) => [h.isin, h.qty, h.cost, h.ltGain, h.stGain, h.lots.map(({ certain: _c, ...l }) => l)])),
  });
  const changesNothing = (s: Partial<FamilyState>, answers: GiftAnswer[]) => {
    const f = run({ ...s, giftAnswers: answers }), none = run(s);
    expect(f.gifts.used).toMatchObject(answers.map(() => ({ unproven: true })));
    expect(figures(f)).toEqual(figures(none));
    expect(lotsOf(f, 'b').some((l) => l.certain)).toBe(false);
    return f;
  };

  it('a yes beside units answered "bought all of these before" changes no figure and stops the moves', () => {
    const s: Partial<FamilyState> = {
      txns: [trade('a', 'buy', '2022-05-02', 1000, 1_00_000)],
      positions: [file('a', Y, 1, 100), file('b', X, 1500, 3_30_000, { ltQty: undefined })],
      termAnswers: [{ memberId: 'b', account: 'Zerodha', isin: X, sellDate: ASOF, buyDate: '2025-12-03', held: true }],
    };
    expect(run(s).gifts.open).toHaveLength(1);
    changesNothing(s, [yes(1000)]);
  });

  it('an undated gift beside the receiver\u2019s own units keeps the broker\u2019s figures', () => {
    const summary = { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-30', intraday: null, equityShortTerm: rs(10_000), equityLongTerm: rs(2_50_000), mfShortTerm: null, mfLongTerm: null } as BrokerSummary;
    changesNothing({
      txns: [trade('a', 'buy', '2022-05-02', 1000, 1_00_000), trade('b', 'buy', '2023-05-02', 1000, 10_000), trade('b', 'sell', '2026-11-25', 1500, 3_90_000)],
      positions: [file('a', Y, 1, 100), file('b', X, 2000, 2_60_000, { ltQty: q(1000) })], brokerSummaries: [{ memberId: 'b', account: 'Zerodha', summary }],
    }, [yes(1000)]);
  });

  it('Simulate and planned sales tax clubbed units as the giver\u2019s income', () => {
    const s: Partial<FamilyState> = {
      members: [person('a', 'self', 30_00_000), person('b', 'spouse')],
      txns: [trade('a', 'buy', '2022-05-02', 2000, 2_00_000), trade('a', 'buy', '2023-05-02', 1000, 10_000, Y), trade('a', 'sell', '2026-06-02', 1000, 2_60_000, Y)],
      positions: [file('a', X, 1000, 1_00_000, { ltQty: q(1000) }), file('b', X, 1000, 2_50_000)], giftAnswers: [yes(1000)],
    };
    const f = run(s);
    const [a, b] = ['a', 'b'].map((id) => simulateSale(f, id, X, q(1000), ASOF, R));
    expect(b).toMatchObject({ gain: rs(1_60_000), extraTax: a!.extraTax, roomUsed: a!.roomUsed, taxedInIds: ['a'] });
    expect(a!.extraTax).toBe(rs(20_800));
    const planned = run({ ...s, plannedSales: [{ id: 'p', memberId: 'b', isin: X, qty: q(1000) }] });
    expect(view(planned, 'b').planned).toMatchObject({ gain: 0, tax: 0 });
    expect(view(planned, 'a').planned).toMatchObject({ gain: rs(1_60_000), tax: rs(20_800) });
  });

  it('an answer about undated units goes to them, not to an equal exit on an earlier day', () => {
    const exit: PnlExit = { id: 'e', memberId: 'a', account: 'Zerodha', isin: X, buyDate: '2022-05-02', date: '2026-06-01', qty: q(100), cost: rs(10_000), amount: rs(25_000) };
    const s: Partial<FamilyState> = {
      txns: [trade('a', 'buy', '2022-05-02', 100, 10_000), trade('a', 'buy', '2023-05-02', 100, 12_000)], pnlExits: [exit],
      positions: [file('a', Y, 1, 100), file('b', X, 200, 50_000)],
    };
    const undated = run(s).gifts.open.find((g) => !g.booked)!;
    for (const gift of [true, false]) {
      const f = run({ ...s, giftAnswers: [yes(100, { date: undated.date, gift })] });
      expect(f.gifts.open.some((g) => !g.booked)).toBe(false);
    }
  });

  it('a gifted fund is not counted again from an older fund statement', () => {
    const guess: Txn = { ...trade('b', 'buy', '2025-10-20', 100, 25_000, F), id: `b|${F}|opening|h-b`, account: 'Angel One', source: 'Opening balance (estimated date)', estimated: true };
    const f = run({
      txns: [trade('a', 'buy', '2022-05-02', 100, 10_000, F), guess],
      positions: [file('a', Y, 1, 100), file('b', F, 100, 25_000, { account: 'Angel One', source: 'Angel One fund holdings', ltQty: undefined, canTrim: undefined })], giftAnswers: [yes(100, { isin: F })],
    });
    expect(f.gifts.used).toHaveLength(1);
    expect(lotsOf(f, 'b', F).reduce((n, l) => n + l.qty, 0)).toBe(q(100));
  });

  // Second review: when the order of events can't be told, a yes must not do better than no answer.
  const harvests = (f: ReturnType<typeof run>, id = 'b') => f.moves.filter((m) => m.kind === 'harvest_gain' && 'memberId' in m && m.memberId === id);
  const noLt = { ltQty: undefined };

  it('a clubbed loss is not added to the loss the giver\u2019s Tax P&L books on the gift', () => {
    const f = run({
      members: [person('a', 'self'), person('b', 'spouse')],
      txns: [
        { ...trade('a', 'buy', '2024-05-02', 1000, 5_00_000), source: 'Tax P&L · x' }, { ...trade('a', 'sell', '2026-06-01', 1000, 2_50_000), source: 'Tax P&L · x' },
        { ...trade('a', 'buy', '2023-05-02', 1000, 1_00_000, Y), source: 'Tax P&L · x' }, { ...trade('a', 'sell', '2026-06-02', 1000, 6_00_000, Y), source: 'Tax P&L · x' },
        trade('b', 'sell', '2026-10-05', 1000, 2_60_000),
      ],
      giftAnswers: [yes(1000, { date: '2026-06-01' })],
    });
    expect(f.gifts.used).toHaveLength(1);
    expect(view(f, 'a').year).toMatchObject({ ltNet: rs(2_50_000), room: { free: 0 } });
  });

  it('an undated gift beside units bought some day before gives no move on either', () => {
    const f = run({
      txns: [trade('a', 'buy', '2022-05-02', 1000, 1_00_000)], positions: [file('a', Y, 1, 100), file('b', X, 1500, 3_30_000, noLt)], giftAnswers: [yes(1000)],
      termAnswers: [{ memberId: 'b', account: 'Zerodha', isin: X, sellDate: ASOF, buyDate: '2025-12-03', held: true }],
    });
    expect(f.gifts.used).toHaveLength(1);
    expect(harvests(f)).toEqual([]);
  });

  it('an undated gift beside the receiver\u2019s own units stops the moves on both', () => {
    const s = {
      txns: [trade('a', 'buy', '2021-05-03', 1000, 50_000), trade('b', 'buy', '2024-05-02', 1000, 2_00_000)],
      positions: [file('a', Y, 1, 100), file('b', X, 2000, 4_50_000, noLt)],
    };
    expect(harvests(changesNothing(s, [yes(1000)]))).toEqual([]);
  });

  it('a file that later calls the units long-term doesn\u2019t make unsure lots known', () => {
    const early = [trade('a', 'buy', '2021-05-03', 2000, 2_00_000), trade('a', 'buy', '2023-05-02', 2000, 4_00_000), trade('a', 'sell', '2025-06-02', 2000, 5_20_000)];
    const one = run({ txns: early, positions: [file('a', Y, 1, 100), file('b', X, 2000, 5_00_000, { ltQty: q(2000) })], giftAnswers: [yes(2000, { date: '2025-08-10' })] });
    expect(one.gifts.used).toHaveLength(1);
    expect(harvests(one)).toEqual([]);
    const own = [trade('a', 'buy', '2021-05-03', 1000, 50_000), trade('b', 'buy', '2022-05-02', 1000, 1_50_000), trade('b', 'sell', '2024-02-02', 1000, 2_00_000), trade('b', 'buy', '2024-05-02', 1000, 2_00_000)];
    const two = run({ txns: own, positions: [file('a', Y, 1, 100), file('b', X, 2000, 3_20_000, { ltQty: q(2000) })], giftAnswers: [yes(1000)] });
    expect(two.gifts.used).toHaveLength(1);
    expect(harvests(two)).toEqual([]);
  });

  it('an undated gift the giver\u2019s sales make unsure frees no room', () => {
    const s = {
      txns: [trade('a', 'buy', '2022-05-02', 1000, 1_00_000), trade('a', 'buy', '2024-05-02', 1000, 5_00_000), trade('a', 'sell', '2026-08-03', 1000, 2_60_000),
        trade('b', 'sell', '2026-11-25', 1000, 2_60_000), trade('b', 'buy', '2023-05-02', 1000, 1_40_000, Y), trade('b', 'sell', '2026-11-25', 1000, 2_60_000, Y)],
      positions: [file('a', F, 1, 100), file('b', F, 1, 100)],
    };
    const f = run({ ...s, giftAnswers: [yes(1000)] });
    expect(f.gifts.used).toMatchObject([{ unproven: true }]);
    expect(figures(f)).toEqual(figures(run(s)));
  });

  it('a yes still holds when a newer file calls the units long-term', () => {
    const f = run({
      txns: [trade('a', 'buy', '2022-05-02', 2000, 2_00_000)],
      positions: [file('a', Y, 1, 100), file('b', X, 2000, 4_00_000, { ltQty: q(2000) })], giftAnswers: [yes(2000, { date: '2026-08-10' })],
    });
    expect(f.gifts.used).toHaveLength(1);
    expect(lotsOf(f, 'b')).toMatchObject([{ date: '2022-05-02', cost: rs(2_00_000), certain: true }]);
  });

  it('a child\u2019s sale before their 18th birthday stays the parent\u2019s after it', () => {
    const members = [person('a', 'self'), { ...person('b', 'child_adult', 0), dob: '2008-11-01', parentIds: ['a'] }];
    const f = run({
      members, txns: [trade('a', 'buy', '2022-05-02', 1000, 1_00_000), trade('b', 'sell', '2026-10-05', 1000, 2_60_000)],
      positions: [file('a', F, 1, 100), file('b', F, 1, 100)], giftAnswers: [yes(1000)],
    });
    expect(f.gifts.used).toHaveLength(1);
    expect(view(f, 'a').year.ltNet).toBe(rs(1_60_000));
    expect(view(f, 'b').year.ltNet).toBe(0);
  });

  // Third review: a dated gift needs its lots proven too.
  const gone = (units: number, cost: number, buyDate: string): PnlExit => ({ id: `x${++seq}`, memberId: 'a', account: 'Zerodha', isin: X, buyDate, date: '2026-06-01', qty: q(units), cost: rs(cost), amount: rs(units * 250) });
  it.each<[string, Partial<FamilyState>]>([
    ['the exit lists other lots than first in, first out gives', {
      txns: [trade('a', 'buy', '2021-05-03', 1000, 2_00_000), trade('a', 'buy', '2023-05-02', 1000, 50_000)], pnlExits: [gone(1000, 50_000, '2023-05-02')], positions: [file('a', Y, 1, 100), file('b', X, 1000, 2_50_000)],
    }],
    ['the giver\u2019s trades start after the units were bought', {
      txns: [trade('a', 'buy', '2026-05-04', 1, 100, Y)], pnlExits: [gone(1000, 1_00_000, '2021-05-03')], positions: [file('a', X, 500, 2_00_000, { ltQty: q(500) }), file('b', X, 1000, 2_50_000)],
    }],
    ['some of the exit\u2019s units are missing from the giver\u2019s trades', {
      txns: [trade('a', 'buy', '2024-05-02', 1000, 2_35_000)], pnlExits: [gone(1000, 50_000, '2021-05-03'), gone(1000, 2_35_000, '2024-05-02')], positions: [file('a', Y, 1, 100), file('b', X, 2000, 5_00_000)],
    }],
  ])('a dated yes changes nothing when %s', (_name, s) => {
    changesNothing(s, [yes(s.pnlExits!.reduce((n, x) => n + x.qty, 0) / QTY_SCALE, { date: '2026-06-01' })]);
  });

  // Fourth review: families that looked proven and weren't, and moves that touched unproven units.
  const left = (memberId: string, date: string, units: number, cost: number, buyDate: string): PnlExit =>
    ({ id: `y${++seq}`, memberId, account: 'Zerodha', isin: X, buyDate, date, qty: q(units), cost: rs(cost), amount: rs(units * 250) });
  const AUG = '2026-08-03';
  it.each<[string, Partial<FamilyState>, GiftAnswer[]]>([
    ['the giver\u2019s file holds units their trades don\u2019t explain once the gift is out', {
      txns: [trade('a', 'buy', '2021-05-03', 1000, 2_35_000), trade('a', 'buy', '2022-05-03', 1000, 50_000), trade('a', 'sell', '2023-05-03', 1000, 2_60_000)],
      pnlExits: [left('a', AUG, 1000, 50_000, '2022-05-03')], positions: [file('a', X, 1000, 1_00_000), file('b', X, 1000, 2_50_000, { ltQty: undefined })],
    }, [yes(1000, { date: AUG })]],
    ['another account of the receiver has units nobody can explain', {
      txns: [trade('a', 'buy', '2024-10-01', 1000, 2_35_000)], pnlExits: [left('a', AUG, 1000, 2_35_000, '2024-10-01')],
      positions: [file('a', Y, 1, 100), file('b', X, 1000, 50_000, { ltQty: undefined }), file('b', X, 1000, 2_50_000, { account: 'Angel One', importId: 'h2', ltQty: undefined })],
    }, [yes(1000, { date: AUG })]],
    ['units also left the receiver', {
      txns: [trade('a', 'buy', '2024-10-01', 1000, 50_000), trade('b', 'buy', '2024-06-03', 1000, 2_35_000)],
      pnlExits: [left('a', AUG, 1000, 50_000, '2024-10-01'), left('b', '2026-11-25', 1000, 2_35_000, '2024-06-03')], positions: [file('a', Y, 1, 100), file('b', X, 2000, 4_85_000, { ltQty: undefined })],
    }, [yes(1000, { date: AUG })]],
    ['a second gift in the account has no known day', {
      members: [person('a', 'self'), person('b', 'parent'), person('c', 'sibling')],
      txns: [trade('a', 'buy', '2021-05-03', 1000, 50_000), trade('c', 'buy', '2023-05-03', 1000, 2_35_000)],
      pnlExits: [left('c', '2026-05-06', 1000, 2_35_000, '2023-05-03')], positions: [file('a', Y, 1, 100), file('c', Y, 1, 100), file('b', X, 2000, 5_00_000, { ltQty: undefined })],
    }, [yes(1000), yes(1000, { fromId: 'c', date: '2026-05-06' })]],
    ['a fund was both sold and still held beyond the gift', {
      txns: [trade('a', 'buy', '2022-05-03', 2000, 4_70_000, F), trade('a', 'buy', '2023-05-03', 1000, 50_000, F), { ...trade('b', 'sell', '2026-11-09', 1000, 2_60_000, F), account: 'Angel One' },
        { ...trade('b', 'buy', '2025-10-20', 2000, 5_00_000, F), id: `b|${F}|opening|h-b`, account: 'Angel One', source: 'Opening balance (estimated date)', estimated: true }],
      pnlExits: [{ ...left('a', AUG, 2000, 4_70_000, '2022-05-03'), isin: F }, { ...left('a', '2026-09-03', 1000, 50_000, '2023-05-03'), isin: F }],
      positions: [file('a', Y, 1, 100), file('b', F, 2000, 5_00_000, { account: 'Angel One', source: 'Angel One fund holdings', ltQty: undefined, canTrim: undefined })],
    }, [yes(2000, { isin: F, date: AUG })]],
  ])('not proven when %s', (_name, s, answers) => {
    const f = run({ ...s, giftAnswers: answers });
    expect(f.gifts.used.length).toBeGreaterThan(0);
    expect(f.gifts.used.every((g) => g.unproven)).toBe(true);
    expect(figures(f)).toEqual(figures(run(s)));
    expect(harvests(f)).toEqual([]);
  });

  it('no gift of the same share is suggested into units a yes left unsure', () => {
    const s: Partial<FamilyState> = {
      txns: [trade('a', 'buy', '2020-05-13', 1500, 75_000), trade('a', 'buy', '2022-03-23', 3000, 6_00_000), trade('b', 'buy', '2023-04-17', 500, 25_000), trade('b', 'sell', '2023-09-01', 500, 1_00_000),
        trade('a', 'buy', '2023-05-02', 1000, 10_000, Y), trade('a', 'sell', '2026-06-02', 1000, 2_60_000, Y)],
      positions: [file('a', X, 4000, 6_50_000, { ltQty: q(4000) }), file('b', X, 500, 1_25_000)],
    };
    const into = (f: ReturnType<typeof run>) => f.moves.filter((m) => m.kind === 'gift' && m.toId === 'b' && m.isin === X);
    const f = run({ ...s, giftAnswers: [yes(500)] });
    expect(f.gifts.used).toMatchObject([{ unproven: true }]);
    expect(into(f)).toEqual([]);
  });

  it('a gift with no known day matches the broker\u2019s total whichever term the broker gave it', () => {
    const totals = (st: number, lt: number) => [{ memberId: 'b', account: 'Zerodha', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-12-02', intraday: null, equityShortTerm: rs(st), equityLongTerm: rs(lt), mfShortTerm: null, mfLongTerm: null } as BrokerSummary }];
    const s: Partial<FamilyState> = {
      txns: [trade('a', 'buy', '2021-05-03', 1000, 50_000), trade('b', 'sell', '2026-12-01', 1000, 2_60_000), trade('b', 'buy', '2026-05-04', 1000, 1_00_000, Y), trade('b', 'sell', '2026-11-30', 1000, 2_60_000, Y)],
      positions: [file('a', F, 1, 100), file('b', X, 1000, 1_00_000, { ltQty: undefined })], giftAnswers: [yes(1000)],
    };
    for (const [st, lt] of [[1_60_000, 1_60_000], [3_20_000, 0]] as const) {
      const f = run({ ...s, brokerSummaries: totals(st, lt) });
      expect(f.gifts.used[0]?.unproven).toBeUndefined();
      expect(f.brokerAdjustments).toEqual([]);
      expect(view(f, 'b').year).toMatchObject({ ltNet: rs(2_10_000), stNet: rs(1_60_000) });
    }
    // Neither term explains it: whatever is missing is added, never taken off.
    expect(run({ ...s, brokerSummaries: totals(1_90_000, 1_60_000) }).brokerAdjustments.every((x) => x.gain > 0)).toBe(true);
  });

  it('the receiver\u2019s file says what their broker holds gifted units at', () => {
    const summary = { broker: 'Zerodha', from: '2026-04-01', to: '2026-12-02', intraday: null, equityShortTerm: rs(-40_000), equityLongTerm: 0, mfShortTerm: null, mfLongTerm: null } as BrokerSummary;
    const f = run({
      txns: [trade('a', 'buy', '2022-05-02', 1000, 1_00_000), trade('b', 'sell', '2026-12-01', 1000, 2_60_000)], pnlExits: [left('a', AUG, 1000, 1_00_000, '2022-05-02')],
      positions: [file('a', Y, 1, 100), file('b', X, 1000, 3_00_000)], giftAnswers: [yes(1000, { date: AUG })], brokerSummaries: [{ memberId: 'b', account: 'Zerodha', summary }],
    });
    expect(f.gifts.used).toMatchObject([{ brokerCost: rs(3_00_000) }]);
    expect(f.brokerAdjustments).toEqual([]);
  });

  // Fifth review: the file's cost is the gifted units' only when it lists them and nothing of the receiver's own.
  it.each<[string, Partial<FamilyState>, number, number, number, number, string]>([
    ['bought more after selling the gift', {
      txns: [trade('a', 'buy', '2021-09-02', 1000, 1_00_000), trade('b', 'sell', '2026-06-10', 1000, 2_50_000), trade('b', 'buy', '2026-07-10', 1000, 50_000)],
      pnlExits: [{ ...left('a', '2026-05-30', 1000, 1_00_000, '2021-09-02') }], positions: [file('a', Y, 1, 100), file('b', X, 1000, 50_000)],
    }, 1000, 0, 0, 1_50_000, '2026-05-30'],
    ['has only a file older than the gift', {
      txns: [trade('a', 'buy', '2021-09-02', 500, 1_25_000), trade('b', 'buy', '2021-04-13', 500, 50_000), trade('b', 'sell', '2026-06-10', 1000, 3_50_000)],
      pnlExits: [{ ...left('a', '2026-05-29', 500, 1_25_000, '2021-09-02') }], positions: [file('a', Y, 1, 100), file('b', X, 500, 50_000, { asOf: '2026-04-29' })],
    }, 500, 50_000, 1_25_000, 1_75_000, '2026-05-29'],
  ])('the broker\u2019s cost is the exit\u2019s value when the receiver %s', (_name, s, units, st, lt, trueLt, date) => {
    const summary = { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-30', intraday: null, equityShortTerm: rs(st), equityLongTerm: rs(lt), mfShortTerm: null, mfLongTerm: null } as BrokerSummary;
    const f = run({ ...s, giftAnswers: [yes(units, { date })], brokerSummaries: [{ memberId: 'b', account: 'Zerodha', summary }] });
    expect(f.gifts.used[0]).toMatchObject({ brokerCost: rs(units * 250) });
    expect(f.brokerAdjustments).toEqual([]);
    expect(view(f, 'b').year).toMatchObject({ ltNet: rs(trueLt), stNet: 0 });
  });

  it('a later exit nobody can explain stops the giver\u2019s moves on that share, and the receiver keeps the proven lots', () => {
    const f = run({
      txns: [trade('a', 'buy', '2022-07-08', 500, 25_000), trade('a', 'buy', '2024-07-10', 1500, 3_00_000), trade('a', 'buy', '2025-10-16', 1500, 75_000)],
      pnlExits: [left('a', '2026-05-25', 500, 25_000, '2022-07-08'), left('a', '2026-09-14', 1000, 2_00_000, '2024-07-10')], positions: [file('b', X, 500, 1_25_000)],
      giftAnswers: [yes(500, { date: '2026-05-25' })],
    });
    expect(f.gifts.used[0]).toMatchObject({ giverUnsure: true });
    expect(lotsOf(f, 'b')).toMatchObject([{ date: '2022-07-08', cost: rs(25_000), certain: true }]);
    expect(f.moves.filter((m) => 'isin' in m && m.isin === X && JSON.stringify(m).includes('"a"') && !(m.kind === 'gift' && m.fromId === 'b'))).toEqual([]);
  });

  it('an exit nobody can explain in the giver\u2019s other account stops their moves on the share too', () => {
    const f = run({
      members: [person('a', 'self'), person('b', 'spouse')],
      txns: [trade('a', 'buy', '2021-05-03', 1000, 1_00_000), { ...trade('a', 'buy', '2022-05-03', 500, 1_20_000), account: 'Angel One' }, { ...trade('a', 'buy', '2024-05-03', 1500, 75_000), account: 'Angel One' }],
      pnlExits: [left('a', '2026-08-03', 1000, 1_00_000, '2021-05-03'), { ...left('a', '2026-09-03', 500, 1_20_000, '2022-05-03'), account: 'Angel One' }],
      positions: [file('b', X, 1000, 2_50_000)], giftAnswers: [yes(1000, { date: '2026-08-03' })],
    });
    expect(f.gifts.used[0]).toMatchObject({ giverUnsure: true });
    expect(f.moves.filter((m) => m.isin === X)).toEqual([]);
  });

  // Sixth review: B sold units of their own that no file dates, and B's broker total says so.
  it.each<[string, Partial<FamilyState>, GiftAnswer, number]>([
    ['bought this year, no known day', { txns: [trade('a', 'buy', '2026-04-06', 1000, 4_00_000), trade('b', 'sell', '2026-11-03', 1000, 2_00_000)], positions: [file('a', Y, 1, 100)] }, yes(1000), 1_50_000],
    ['bought in 2021, no known day', { txns: [trade('a', 'buy', '2021-04-06', 1000, 4_00_000), trade('b', 'sell', '2026-11-03', 1000, 2_00_000)], positions: [file('a', Y, 1, 100)] }, yes(1000), 1_50_000],
    ['bought this year, dated', { txns: [trade('a', 'buy', '2026-04-06', 1000, 4_00_000), trade('b', 'sell', '2026-11-03', 1000, 2_00_000)], pnlExits: [left('a', '2026-08-01', 1000, 4_00_000, '2026-04-06')] }, yes(1000, { date: '2026-08-01' }), 1_50_000],
  ])('a yes the receiver\u2019s own broker total contradicts changes no figure: %s', (_name, s, answer, lt) => {
    const summary = { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-30', intraday: null, equityShortTerm: 0, equityLongTerm: rs(lt), mfShortTerm: null, mfLongTerm: null } as BrokerSummary;
    const f = changesNothing({ ...s, brokerSummaries: [{ memberId: 'b', account: 'Zerodha', summary }] }, [answer]);
    expect(view(f, 'b').year.room.free).toBe(0);
  });

  it.each([1_50_000, 2_00_000])('a yes changes no figure when the receiver sold the share and the broker\u2019s cost for the gift is unknown (long-term total %i)', (lt) => {
    // B's own older units, missing from a late tradebook, were sold at a loss or at cost; B's other share made ₹2,00,000.
    const summary = { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-30', intraday: null, equityShortTerm: 0, equityLongTerm: rs(lt), mfShortTerm: null, mfLongTerm: null } as BrokerSummary;
    const f = changesNothing({
      members: [person('a', 'self'), person('b', 'sibling')],
      txns: [trade('a', 'buy', '2021-04-06', 1000, 4_00_000), trade('b', 'sell', '2026-11-03', 1000, 2_60_000), trade('b', 'buy', '2023-05-02', 4000, 6_40_000, Y), trade('b', 'sell', '2026-10-05', 2000, 5_20_000, Y)],
      positions: [file('a', F, 1, 100)], brokerSummaries: [{ memberId: 'b', account: 'Zerodha', summary }],
    }, [yes(1000)]);
    expect(view(f, 'b').year.room.free).toBe(0);
  });

  it('random families: a proven yes gives the true lots and gains, any other yes changes no figure', () => {
    // mulberry32, seeded: the same families every run.
    let state = 31;
    const rnd = () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]!;
    const day = (from: number, to: number) => new Date(Date.UTC(2021, 0, 4) + Math.floor(from + rnd() * (to - from)) * 864e5).toISOString().slice(0, 10);
    const END = 2145, FY = 1916; // Days from 4 Jan 2021 to 19 Nov 2026 and to 4 Apr 2026.
    type TrueLot = { date: string; n: number; cost: number };
    const seen = { proven: 0, dated: 0, sold: 0, unproven: 0 };
    for (let i = 0; i < 3000; i++) {
      const isin = pick([X, X, F]), relation = pick<Member['relation']>(['parent', 'spouse', 'sibling']);
      type Who = 'a' | 'b' | 'c';
      // `ipo`: units no trade shows. `away`: units B gave to someone outside the family.
      type Ev = { d: string; who: Who; side: 'buy' | 'sell' | 'gift' | 'ipo' | 'away'; n: number; price: number };
      const evs: Ev[] = [];
      const add = (who: Who, side: Ev['side'], count: number, from = 0) => { for (let k = 0; k < count; k++) evs.push({ d: day(from, END), who, side, n: 100 * pick([1, 2, 3, 5]), price: pick([20, 100, 200, 240, 400]) }); };
      add('a', 'buy', pick([1, 2, 3])); add('a', 'sell', pick([0, 0, 1, 2])); add('a', 'gift', pick([1, 1, 1, 2]), pick([400, FY]));
      add('b', 'buy', pick([0, 0, 1, 2])); add('b', 'sell', pick([0, 0, 1, 2]), pick([0, FY]));
      add('a', 'ipo', pick([0, 0, 0, 1])); add('b', 'away', pick([0, 0, 0, 0, 1]), 400);
      if (rnd() < 0.2) { add('c', 'buy', 1, 0); add('c', 'gift', 1, 400); }
      evs.sort((x, y) => x.d.localeCompare(y.d));
      if (new Set(evs.map((e) => e.d)).size !== evs.length) continue;
      // The true history: lots move first in first out, and a trade nobody had the units for is dropped.
      const held: Record<Who, TrueLot[]> = { a: [], b: [], c: [] }, broker: Array<{ d: string; n: number; cost: number }> = [];
      const have = (w: Who) => held[w].reduce((n, l) => n + l.n, 0);
      const take = (l: Array<{ n: number; cost: number }>, n: number) => { const out: typeof l = []; while (n > 0) { const x = l[0]!, t = Math.min(n, x.n); out.push({ ...x, n: t }); x.n -= t; n -= t; if (!x.n) l.shift(); } return out; };
      const txns: Txn[] = [], exits: PnlExit[] = [], answers: GiftAnswer[] = [], gains: number[] = [], trueSales: Realised[] = [], total = { st: 0, lt: 0 };
      const reported = rnd() < 0.6;
      let hidden = false;
      for (const e of evs) {
        if (e.side === 'buy') { held[e.who].push({ date: e.d, n: e.n, cost: e.price }); if (e.who === 'b') broker.push({ d: e.d, n: e.n, cost: e.price }); txns.push(trade(e.who, 'buy', e.d, e.n, e.n * e.price, isin)); continue; }
        if (e.side === 'ipo') { held.a.push({ date: e.d, n: e.n, cost: e.price }); continue; }
        if (have(e.who) < e.n) continue;
        const lots = take(held[e.who], e.n) as TrueLot[];
        if (e.side === 'sell') {
          txns.push(trade(e.who, 'sell', e.d, e.n, e.n * 260, isin));
          if (e.who !== 'b') continue;
          const sold = take(broker, e.n) as typeof broker, term = (d: string) => (isLongTerm(d, e.d, 12) ? 'lt' as const : 'st' as const);
          if (e.d < '2026-04-01') continue;
          gains.push(lots.reduce((s, l) => s + l.n * (260 - l.cost), 0));
          for (const l of sold) total[term(l.d)] += rs(l.n * (260 - l.cost));
          for (const l of lots) trueSales.push({ memberId: 'b', isin, buyDate: l.date, sellDate: e.d, qty: q(l.n), proceeds: rs(l.n * 260), cost: rs(l.n * l.cost), gain: rs(l.n * (260 - l.cost)), term: term(l.date), taxType: 'equity' });
          continue;
        }
        if (e.side === 'gift') { held.b.push(...lots.map((l) => ({ ...l }))); broker.push({ d: e.d, n: e.n, cost: 250 }); } else take(broker, e.n);
        const inReport = reported && e.d >= '2026-04-01';
        if (e.side === 'away' && !inReport) hidden = true;
        if (inReport) for (const l of lots) exits.push({ id: `r${++seq}`, memberId: e.who, account: 'Zerodha', isin, buyDate: l.date, date: e.d, qty: q(l.n), cost: rs(l.n * l.cost), amount: rs(l.n * 250) });
        if (e.side === 'gift' && rnd() < 0.85) answers.push(yes(e.n, { fromId: e.who, isin, date: inReport ? e.d : '2026-11-20' }));
      }
      if (!answers.length) continue;
      const from = rnd() < 0.3 ? day(300, 1500) : '';
      // B's broker totals, with B's tradebook sometimes starting late and B's holdings file missing.
      const totals = rnd() < 0.5, fromB = totals && rnd() < 0.5 ? day(300, END) : '', noFileB = !!fromB && rnd() < 0.5;
      const fund = isin === F, src = fund ? { source: 'Angel One fund holdings', canTrim: undefined } : {};
      const fileOf = (w: Who, ls: Array<{ n: number; cost: number; d: string }>) => (have(w)
        ? [file(w, isin, have(w), ls.reduce((s, l) => s + l.n * l.cost, 0), { ltQty: fund ? undefined : q(ls.filter((l) => l.d < '2025-11-20').reduce((s, l) => s + l.n, 0)), ...src }), ...(fund ? [file(w, Y, 1, 100)] : [])] : [file(w, Y, 1, 100)]);
      const s: Partial<FamilyState> = {
        members: [person('a', 'self'), person('b', relation), person('c', 'sibling')], txns: txns.filter((t) => (t.memberId !== 'a' || t.date >= from) && (t.memberId !== 'b' || t.date >= fromB)), pnlExits: exits,
        ...(totals ? { brokerSummaries: [{ memberId: 'b', account: 'Zerodha', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-30', intraday: null,
          equityShortTerm: fund ? null : total.st, equityLongTerm: fund ? null : total.lt, mfShortTerm: fund ? total.st : null, mfLongTerm: fund ? total.lt : null } as BrokerSummary }] } : {}),
        positions: [...fileOf('a', held.a.map((l) => ({ ...l, d: l.date }))), ...(noFileB ? [] : fileOf('b', broker)), ...fileOf('c', held.c.map((l) => ({ ...l, d: l.date }))),
          // A second account of B's with as many units of B's own, which no trade explains.
          ...(!fund && rnd() < 0.1 ? [file('b', isin, answers[0]!.qty / QTY_SCALE, answers[0]!.qty / QTY_SCALE * 20, { account: 'Angel One', importId: 'h2', ltQty: undefined })] : [])],
      };
      const f = run({ ...s, giftAnswers: answers }), where = JSON.stringify({ i, evs, from, reported });
      const proven = f.gifts.used.filter((g) => !g.unproven);
      if (!proven.length) {
        if (f.gifts.used.length) { seen.unproven++; expect(figures(f), where).toEqual(figures(run(s))); expect(lotsOf(f, 'b', isin).some((l) => l.certain), where).toBe(false); }
        continue;
      }
      // Units that left B with no report can cancel out ones that came: then no file shows anything wrong.
      if (hidden) continue;
      if (totals && relation !== 'spouse') {
        const b = view(f, 'b'), truth = summariseYear(b.member, trueSales, R).room.free;
        expect(b.year.room.free, where + JSON.stringify({ fromB, noFileB, total })).toBeLessThanOrEqual(Math.max(truth, view(run(s), 'b').year.room.free) + 100);
      }
      // Without B's file no one can say what B holds now.
      if (fromB) continue;
      seen.proven++; if (proven.some((g) => g.booked)) seen.dated++;
      expect(lotsOf(f, 'b', isin).map((l) => [l.date, l.qty, l.cost]), where).toEqual(held.b.map((l) => [l.date, q(l.n), rs(l.n * l.cost)]));
      for (const w of new Set(proven.map((g) => g.fromId as Who))) expect(lotsOf(f, w, isin).map((l) => [l.date, l.qty, l.cost]), where).toEqual(held[w].map((l) => [l.date, q(l.n), rs(l.n * l.cost)]));
      if (gains.length) { seen.sold++; expect(f.ledger.realised.filter((r) => r.memberId === 'b' && r.sellDate >= '2026-04-01').reduce((n, r) => n + r.gain, 0), where).toBe(rs(gains.reduce((x, y) => x + y, 0))); }
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(30);
    // CI is slower than a laptop.
  }, 30_000);
});
