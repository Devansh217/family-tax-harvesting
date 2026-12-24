import { describe, expect, it } from 'vitest';
import type { BrokerSummary } from '../parsers';
import { computeFamily, simulateSale, type FamilyState } from './family';
import type { HeldPosition } from './openingLots';
import { FY_2026_27 as R } from './rules';
import { QTY_SCALE, type GiftAnswer, type Member, type PnlExit, type Security, type Txn } from './types';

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

  it('"bought all of these before" covers only the units that weren\u2019t the gift', () => {
    const s: Partial<FamilyState> = {
      txns: [trade('a', 'buy', '2022-05-02', 1000, 1_00_000)],
      positions: [file('a', Y, 1, 100), file('b', X, 1500, 3_30_000, { ltQty: undefined })],
      termAnswers: [{ memberId: 'b', account: 'Zerodha', isin: X, sellDate: ASOF, buyDate: '2025-12-03', held: true }],
    };
    expect(run(s).gifts.open).toHaveLength(1);
    const f = run({ ...s, giftAnswers: [yes(1000)] });
    expect(f.gifts.used).toHaveLength(1);
    const lots = lotsOf(f, 'b');
    expect(lots.filter((l) => l.answered)).toMatchObject([{ qty: q(500) }]);
    expect(lots.filter((l) => l.giftId)).toMatchObject([{ qty: q(1000), cost: rs(1_00_000) }]);
  });

  it('a file average that mixes in the receiver\u2019s own units never cancels part of the true gain', () => {
    // B's own 1,000 at ₹10 and 1,000 of A's ₹100 lots, all sold at ₹260: ₹2,50,000 + ₹1,60,000.
    const summary = { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-30', intraday: null, equityShortTerm: rs(10_000), equityLongTerm: rs(2_50_000), mfShortTerm: null, mfLongTerm: null } as BrokerSummary;
    const f = run({
      txns: [trade('a', 'buy', '2022-05-02', 1000, 1_00_000), trade('b', 'buy', '2023-05-02', 1000, 10_000), trade('b', 'sell', '2026-11-25', 2000, 5_20_000)],
      positions: [file('a', Y, 1, 100), file('b', X, 2000, 2_60_000, { ltQty: q(1000) })], giftAnswers: [yes(1000)], brokerSummaries: [{ memberId: 'b', account: 'Zerodha', summary }],
    });
    expect(f.gifts.used).toHaveLength(1);
    expect(f.brokerAdjustments.every((a) => a.gain >= 0)).toBe(true);
    expect(view(f, 'b').year.ltNet + view(f, 'b').year.stNet).toBeGreaterThanOrEqual(rs(4_10_000));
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

  // Second review: B's position is only ever as good as with no answer when the order of events can't be told.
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

  it('an undated gift stays ahead of the receiver\u2019s own units', () => {
    const f = run({
      txns: [trade('a', 'buy', '2021-05-03', 1000, 50_000), trade('b', 'buy', '2024-05-02', 1000, 2_00_000)],
      positions: [file('a', Y, 1, 100), file('b', X, 2000, 4_50_000, noLt)], giftAnswers: [yes(1000)],
    });
    expect(lotsOf(f, 'b')).toMatchObject([{ qty: q(1000), cost: rs(50_000), certain: false }, { date: '2024-05-02' }]);
    expect(harvests(f)).toEqual([]);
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

  it('unsure lots are booked at the least they can have cost, never as a loss that may not exist', () => {
    const f = run({
      txns: [trade('a', 'buy', '2022-05-02', 1000, 1_00_000), trade('a', 'buy', '2024-05-02', 1000, 5_00_000), trade('a', 'sell', '2026-08-03', 1000, 2_60_000),
        trade('b', 'sell', '2026-11-25', 1000, 2_60_000), trade('b', 'buy', '2023-05-02', 1000, 1_40_000, Y), trade('b', 'sell', '2026-11-25', 1000, 2_60_000, Y)],
      positions: [file('a', F, 1, 100), file('b', F, 1, 100)], giftAnswers: [yes(1000)],
    });
    expect(f.gifts.used).toHaveLength(1);
    expect(view(f, 'b').year).toMatchObject({ ltNet: rs(2_80_000), room: { free: 0 } });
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

  it('a yes never gives more room, or a harvest that costs tax, whenever the undated gift was made', () => {
    // Every made-up family replayed against its true history, with the gift on each possible day.
    let used = 0;
    const days = ['2023-06-01', '2024-06-03', '2025-06-02', '2026-03-02', '2026-08-03'];
    for (const cheapFirst of [true, false]) for (const giverSold of [undefined, '2025-01-06', '2026-06-01']) for (const ownBuy of [undefined, '2022-08-01', '2024-01-02', '2026-04-06'])
      for (const ownSold of ownBuy ? [false, true] : [false]) for (const lt of [true, false]) for (const day of days) for (const relation of ['parent', 'spouse'] as const) {
        const A = [trade('a', 'buy', '2022-05-02', 1000, cheapFirst ? 50_000 : 2_40_000), trade('a', 'buy', '2023-05-02', 1000, cheapFirst ? 2_40_000 : 50_000), ...(giverSold ? [trade('a', 'sell', giverSold, 1000, 2_60_000)] : [])];
        const B = ownBuy ? [trade('b', 'buy', ownBuy, 500, 60_000), ...(ownSold ? [trade('b', 'sell', '2026-04-20', 400, 1_04_000)] : [])] : [];
        // What each holds at the end, first in first out, in the true order.
        const lots = { a: [] as number[][], b: [] as number[][] };
        const take = (l: number[][], n: number) => { const out: number[][] = []; while (n > 0) { const x = l[0]!, t = Math.min(n, x[0]!); out.push([t, x[1]!]); x[0]! -= t; n -= t; if (!x[0]) l.shift(); } return out; };
        for (const e of [...[...A, ...B].map((t) => ({ d: t.date, t })), { d: day, t: undefined }].sort((x, y) => x.d.localeCompare(y.d))) {
          if (!e.t) lots.b.push(...take(lots.a, 1000));
          else if (e.t.side === 'buy') lots[e.t.memberId as 'a' | 'b'].push([e.t.qty / QTY_SCALE, e.t.amount / (e.t.qty / QTY_SCALE)]);
          else take(lots[e.t.memberId as 'a' | 'b'], e.t.qty / QTY_SCALE);
        }
        const units = (ownBuy ? 1500 : 1000) - (ownSold ? 400 : 0), left = giverSold ? 0 : 1000;
        const s: Partial<FamilyState> = {
          members: [person('a', 'self'), person('b', relation)], txns: [...A, ...B],
          positions: [left ? file('a', X, left, 2_00_000, { ltQty: q(left) }) : file('a', Y, 1, 100), file('b', X, units, units * 200, { ltQty: lt ? q(units) : undefined })],
        };
        const f = run({ ...s, giftAnswers: [yes(1000)] });
        if (!f.gifts.used.length) continue;
        used++;
        expect(view(f, 'b').year.room.free).toBeLessThanOrEqual(view(run(s), 'b').year.room.free);
        for (const m of harvests(f)) {
          const gain = take(lots.b.map((x) => [...x]), (m as { qty: number }).qty / QTY_SCALE).reduce((n, [u, c]) => n + u! * (rs(260) - c!), 0);
          expect(gain, JSON.stringify({ cheapFirst, giverSold, ownBuy, ownSold, lt, day })).toBeLessThanOrEqual(rs(1_25_000));
        }
      }
    expect(used).toBeGreaterThan(100);
  });
});
