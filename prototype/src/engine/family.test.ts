import { describe, expect, it } from 'vitest';
import { computeFamily, simulateSale } from './family';
import { NSE_HOLIDAYS_2027, buybackDate } from './season';
import { FY_2026_27 as R, roundTripCost, saleCost } from './rules';
import { QTY_SCALE, type Member, type Security, type Txn } from './types';
import type { HeldPosition } from './openingLots';
import { summariseYear } from './tax';

const q = (n: number) => Math.round(n * QTY_SCALE);
const rs = (n: number) => Math.round(n * 100);
let seq = 0;
const buy = (memberId: string, isin: string, date: string, units: number, priceRs: number): Txn => ({
  id: `b${++seq}`, memberId, isin, date, side: 'buy', qty: q(units), amount: rs(units * priceRs), source: 'test',
});
const person = (id: string, relation: Member['relation'], over: Partial<Member> = {}): Member => ({
  id, name: id, relation, age: 40, regime: 'new', income: [{ kind: 'other' as const, amount: rs(20_00_000), from: 'manual' as const }], ...over,
});
const ASOF = '2026-11-14';

describe('harvest gain moves', () => {
  it('fills the room with whole shares from long-term lots and states the saving', () => {
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [{ isin: 'X', name: 'X Ltd', taxType: 'equity' as const, listed: true, price: rs(2000) }],
      txns: [buy('a', 'X', '2023-01-01', 500, 1000)], // ₹1,000 gain per share
    }, ASOF, R);
    const m = fam.moves.find((x) => x.kind === 'harvest_gain')!;
    expect(m).toMatchObject({ memberId: 'a', isin: 'X', qty: q(125), gain: rs(1_25_000) });
    expect(m.taxAvoided).toBe(rs(16_250));
    expect(m.costs).toBeGreaterThan(rs(500)); // ~0.23% of ₹2.5 L plus a depository charge
    expect(m.costs).toBeLessThan(rs(700));
    expect(m.saving).toBe(m.taxAvoided - m.costs);
  });

  it('a slab answer is income after deductions: deductions are not taken off it again (#165)', () => {
    // Made-up: old regime, age 40, answers "₹2.5–5 L (5%)" (read at ₹5 L) and claims ₹3 L of deductions. The slab is
    // already after deductions, so normal income is ₹5 L: right at the old regime's ₹5 L rebate line. Any gain on top
    // loses the ₹12,500 rebate (₹13,000 with cess), so there is no free room and no harvest. Taking the deductions off
    // again read ₹2 L and suggested a ₹1,75,000 harvest (₹1.25 L exemption + ₹50,000 of basic exemption).
    const fam = computeFamily({
      members: [person('a', 'self', { regime: 'old', deductions: rs(3_00_000), income: [{ kind: 'other', amount: rs(5_00_000), from: 'band', band: '₹2.5–5 L (5%)' }] })],
      securities: [{ isin: 'X', name: 'X Ltd', taxType: 'equity' as const, listed: true, price: rs(2000) }],
      txns: [buy('a', 'X', '2023-01-01', 500, 1000)], // ₹1,000 gain per share
    }, ASOF, R);
    expect(fam.moves.some((x) => x.kind === 'harvest_gain')).toBe(false);
    expect(fam.members[0]!.plan.room.free + fam.members[0]!.plan.bonus.free).toBe(0);
  });

  it('no harvest without a known income; a gift to a parent with room says why (#193)', () => {
    const base = {
      securities: [{ isin: 'X', name: 'X Ltd', taxType: 'equity' as const, listed: true, price: rs(2000) }],
      txns: [buy('a', 'X', '2023-01-01', 500, 1000)], // ₹1,000 gain per share
    };
    const alone = computeFamily({ ...base, members: [person('a', 'self', { income: undefined })] }, ASOF, R);
    expect(alone.moves).toHaveLength(0);
    const topSlab = { kind: 'other' as const, amount: rs(24_00_000), from: 'band' as const, band: 'Above ₹24 L (30%)' };
    expect(computeFamily({ ...base, members: [person('a', 'self', { income: [topSlab] })] }, ASOF, R).moves).toHaveLength(0);
    // The parent's ₹1,25,000 room still takes a gift of 125 shares; the reason doesn't claim the giver's room is used up.
    const withParent = computeFamily({ ...base, members: [person('a', 'self', { income: undefined }), person('p', 'parent')] }, ASOF, R);
    const gift = withParent.moves.find((x) => x.kind === 'gift')!;
    expect(gift).toMatchObject({ fromId: 'a', toId: 'p', qty: q(125), gain: rs(1_25_000) });
    expect(gift.reasons).toContain("No room is worked out for a until the income is added; p has ₹1,25,000 unused");
  });

  it('skips moves too small to beat their trading costs', () => {
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [{ isin: 'X', name: 'X', taxType: 'equity' as const, listed: true, price: rs(1400) }],
      txns: [buy('a', 'X', '2023-01-01', 10, 1000)], // ₹4,000 gain → ₹520 avoided, less ~₹45 costs
    }, ASOF, R);
    expect(fam.moves.filter((x) => x.kind === 'harvest_gain')).toHaveLength(0);
  });

  it('never suggests moves on lots with guessed dates or a missing 31 Jan 2018 value', () => {
    const base = { members: [person('a', 'self')], securities: [{ isin: 'X', name: 'X', taxType: 'equity' as const, listed: true, price: rs(2000) }] };
    const estimated = computeFamily({ ...base, txns: [{ ...buy('a', 'X', '2023-01-01', 100, 1000), estimated: true }] }, ASOF, R);
    expect(estimated.moves).toHaveLength(0);
    expect(estimated.totals.uncertainLots).toBe(1);

    const old = computeFamily({ ...base, txns: [buy('a', 'X', '2015-01-01', 100, 1000)] }, ASOF, R);
    expect(old.moves).toHaveLength(0);
    const withFmv = computeFamily({ ...base, securities: [{ ...base.securities[0]!, fmv2018: rs(1200) }], txns: [buy('a', 'X', '2015-01-01', 100, 1000)] }, ASOF, R);
    expect(withFmv.moves.find((x) => x.kind === 'harvest_gain')).toMatchObject({ gain: rs(80_000) });
  });

  it('harvests from each demat account separately', () => {
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [{ isin: 'X', name: 'X', taxType: 'equity' as const, listed: true, price: rs(2000) }],
      txns: [{ ...buy('a', 'X', '2023-01-01', 40, 1000), account: 'Zerodha' }, { ...buy('a', 'X', '2023-06-01', 40, 1000), account: 'Angel One' }],
    }, ASOF, R);
    const h = fam.moves.filter((x) => x.kind === 'harvest_gain');
    expect(h.map((x) => [x.account, x.gain])).toEqual([['Zerodha', rs(40_000)], ['Angel One', rs(40_000)]]);
  });

  it('never sells into short-term lots', () => {
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [{ isin: 'X', name: 'X', taxType: 'equity' as const, listed: true, price: rs(2000) }],
      txns: [buy('a', 'X', '2023-01-01', 20, 1000), buy('a', 'X', '2026-08-01', 500, 1000)],
    }, ASOF, R);
    const m = fam.moves.find((x) => x.kind === 'harvest_gain')!;
    expect(m.qty).toBe(q(20));
    expect(m.gain).toBe(rs(20_000));
  });

  it('allows fractional mutual fund units to three decimals', () => {
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [{ isin: 'F', name: 'Fund', taxType: 'equity' as const, listed: false, price: rs(300) }],
      txns: [buy('a', 'F', '2023-01-01', 10_000, 100)], // ₹200 gain per unit
    }, ASOF, R);
    const m = fam.moves.find((x) => x.kind === 'harvest_gain')!;
    expect(m.qty).toBe(q(625));
    expect(m.gain).toBe(rs(1_25_000));
  });
});

describe('planned sales and money needed soon', () => {
  const state = {
    members: [person('a', 'self')],
    securities: [{ isin: 'X', name: 'X', taxType: 'equity' as const, listed: true, price: rs(2000) }, { isin: 'Y', name: 'Y', taxType: 'equity' as const, listed: true as const, price: rs(2000) }],
    txns: [buy('a', 'X', '2022-01-01', 100, 1000), buy('a', 'Y', '2022-01-01', 100, 1000)],
  };

  it('a planned sale uses room and its lots before moves are suggested', () => {
    const fam = computeFamily({ ...state, plannedSales: [{ id: 'p', memberId: 'a', isin: 'X', qty: q(100) }] }, ASOF, R);
    const v = fam.members[0]!;
    expect(v.planned.gain).toBe(rs(1_00_000));
    expect(v.planned.roomUsed).toBe(rs(1_00_000));
    expect(v.plan.room.free).toBe(rs(25_000));
    expect(fam.totals.freeRoom).toBe(rs(25_000));
    const h = fam.moves.filter((m) => m.kind === 'harvest_gain');
    expect(h.map((m) => [m.isin, m.gain])).toEqual([['Y', rs(25_000)]]);
  });

  it('tax on a big planned sale prompts loss moves and shows in the simulator baseline', () => {
    const fam = computeFamily({ ...state, plannedSales: [{ id: 'p', memberId: 'a', isin: 'X', qty: q(100) }, { id: 'p2', memberId: 'a', isin: 'Y', qty: q(100) }] }, ASOF, R);
    expect(fam.members[0]!.planned.tax).toBe(rs(9_750)); // 2,00,000 − 1,25,000 at 13%
    expect(fam.moves.filter((m) => m.kind === 'harvest_gain')).toHaveLength(0);
  });

  it('skips sell-and-buy-back on money needed within 12 months', () => {
    const fam = computeFamily({ ...state, needSoon: { 'a|X': true } }, ASOF, R);
    const h = fam.moves.filter((m) => m.kind === 'harvest_gain');
    expect(h.every((m) => m.isin === 'Y')).toBe(true);
  });
});

describe('gift moves', () => {
  const base = {
    securities: [{ isin: 'X', name: 'X', taxType: 'equity' as const, listed: true, price: rs(2000) }],
    txns: [buy('a', 'X', '2020-01-01', 1000, 1000)], // ₹10 L of LT gain with the owner
  };

  it('gifts to a parent with unused room but never to a spouse or minor', () => {
    const fam = computeFamily({
      ...base,
      members: [person('a', 'self'), person('s', 'spouse'), person('p', 'parent', { age: 64 }), person('k', 'child_minor', { age: 12 })],
    }, ASOF, R);
    const gifts = fam.moves.filter((x) => x.kind === 'gift');
    expect(gifts.map((g) => g.kind === 'gift' && g.toId)).toEqual(['p']);
    expect(gifts[0]).toMatchObject({ fromId: 'a', qty: q(125), gain: rs(1_25_000) });
  });

  it('does not gift a listed close-ended scheme: the receiver cannot buy it back (#77)', () => {
    const members = [person('a', 'self'), person('p', 'parent', { age: 64 })];
    const fam = computeFamily({ ...base, members, securities: [{ ...base.securities[0]!, closedEnded: true }] }, ASOF, R);
    expect(fam.moves.some((x) => x.kind === 'gift')).toBe(false);
  });

  it('never gifts from an HUF to its own member until a CA confirms it may (#86)', () => {
    const members = [
      person('a', 'self'),
      { ...person('h', 'other'), type: 'huf' as const, hufMemberIds: ['a', 'p'] },
      person('p', 'parent', { age: 64, income: [] }),
    ];
    const fam = computeFamily({
      members,
      securities: base.securities,
      txns: [buy('h', 'X', '2020-01-01', 1000, 1000)], // ₹10 L of LT gain with the HUF
    }, ASOF, R);
    // The engine sees the HUF's gain (it harvests its own ₹1.25 L room)…
    expect(fam.moves.find((x) => x.kind === 'harvest_gain' && x.memberId === 'h')).toMatchObject({ gain: rs(1_25_000) });
    // …yet gifts none of it on.
    expect(fam.moves.some((x) => x.kind === 'gift')).toBe(false);
    // The same gain with the self does go to the parent's empty room, so the test above can fail.
    const control = computeFamily({ members, securities: base.securities, txns: [buy('a', 'X', '2020-01-01', 1000, 1000)] }, ASOF, R);
    expect(control.moves.some((x) => x.kind === 'gift' && x.fromId === 'a' && x.toId === 'p')).toBe(true);
  });

  it('an HUF gift a family dated before #86 shows as no longer applying, with the reason', () => {
    const members = [person('a', 'self'), { ...person('h', 'other'), type: 'huf' as const, hufMemberIds: ['a', 'p'] }, person('p', 'parent', { age: 64, income: [] })];
    const txns = [buy('h', 'X', '2020-01-01', 1000, 1000)];
    const plain = computeFamily({ members, securities: base.securities, txns }, ASOF, R);
    const moveId = `${R.label}|gift|h>p|X|${plain.members.find((v) => v.member.id === 'h')!.holdings[0]!.accounts[0] ?? ''}`;
    const fam = computeFamily({ members, securities: base.securities, txns, datedMoves: [{ moveId, date: '2026-12-10' }] }, ASOF, R);
    const g = fam.moves.find((x) => x.kind === 'gift');
    expect(g).toMatchObject({ qty: 0, noRoom: true });
    expect(g!.reasons[0]).toMatch(/HUF/);
  });

  it('does not gift mutual fund units', () => {
    const fam = computeFamily({
      members: [person('a', 'self'), person('p', 'parent')],
      securities: [{ isin: 'F', name: 'Fund', taxType: 'equity' as const, listed: false, price: rs(300) }],
      txns: [buy('a', 'F', '2020-01-01', 100_000, 100)],
    }, ASOF, R);
    expect(fam.moves.some((x) => x.kind === 'gift')).toBe(false);
  });
});

describe('wait and loss moves', () => {
  it('suggests waiting when a winner turns long-term within 90 days', () => {
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [{ isin: 'H', name: 'H', taxType: 'equity' as const, listed: true, price: rs(1500) }],
      txns: [buy('a', 'H', '2025-12-06', 100, 1000)],
    }, ASOF, R);
    const w = fam.moves.find((x) => x.kind === 'wait')!;
    expect(w).toMatchObject({ until: '2026-12-07', days: 23, gain: rs(50_000) });
    expect(w.saving).toBe(rs(3_900)); // 50,000 × (20% − 12.5%) × 1.04
  });

  it('suggests booking losses against taxable gains already booked', () => {
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [
        { isin: 'W', name: 'Winner', taxType: 'equity' as const, listed: true, price: rs(100) },
        { isin: 'L', name: 'Loser', taxType: 'equity' as const, listed: true, price: rs(500) },
      ],
      txns: [
        buy('a', 'W', '2026-05-01', 1000, 50),
        { id: 's1', memberId: 'a', isin: 'W', date: '2026-08-01', side: 'sell', qty: q(1000), amount: rs(1_00_000), source: 't' }, // ST +50,000
        buy('a', 'L', '2026-06-01', 100, 1000), // ST −50,000 unrealised
      ],
    }, ASOF, R);
    const l = fam.moves.find((x) => x.kind === 'harvest_loss')!;
    expect(l).toMatchObject({ isin: 'L', loss: rs(50_000), qty: q(100) });
    expect(l.taxAvoided).toBe(rs(10_400));
    expect(l.saving).toBe(l.taxAvoided - l.costs);
  });

  // #189: the saving comes from the one tax function, so a loss set against a slab-taxed gain is priced at the slab rate.
  const goldFof = { isin: 'G', name: 'Example Gold Fund of Funds', taxType: 'slab' as const, listed: false, price: rs(130) };
  const withSlabGain = (equityStGain: boolean) => computeFamily({
    members: [person('a', 'self')], // new regime, ₹20 L other income
    securities: [
      { isin: 'W', name: 'Winner', taxType: 'equity' as const, listed: true, price: rs(100) },
      goldFof,
      { isin: 'L', name: 'Loser', taxType: 'equity' as const, listed: true, price: rs(700) },
    ],
    txns: [
      ...(equityStGain ? [buy('a', 'W', '2026-05-01', 1000, 50), { id: 'sw', memberId: 'a', isin: 'W', date: '2026-08-01', side: 'sell' as const, qty: q(1000), amount: rs(1_00_000), source: 't' }] : []), // equity ST +₹50,000
      buy('a', 'G', '2026-05-01', 1000, 100),
      { id: 'sg', memberId: 'a', isin: 'G', date: '2026-08-01', side: 'sell' as const, qty: q(1000), amount: rs(1_30_000), source: 't' }, // slab +₹30,000
      buy('a', 'L', '2026-05-14', 100, 1000), // held 6 months, ₹30,000 down
    ],
  }, ASOF, R).moves.find((x) => x.kind === 'harvest_loss')!;

  it('a short-term loss saves at the slab rate when it can go against a slab-taxed gain (#189)', () => {
    // ₹20,30,000 slab income sits in the 25% band. Setting the ₹30,000 loss against the gold FoF gain saves
    // 30,000 × 25% × 1.04 = ₹7,800, more than 30,000 × 20% × 1.04 = ₹6,240 against the equity gain.
    const l = withSlabGain(true);
    expect(l).toMatchObject({ isin: 'L', loss: rs(30_000), qty: q(100), term: 'st', taxAvoided: rs(7_800) });
    expect(l.saving).toBe(l.taxAvoided - l.costs);
  });

  it('a loss move is suggested when the only tax due is on a slab-taxed gain (#189)', () => {
    const l = withSlabGain(false);
    expect(l).toMatchObject({ isin: 'L', loss: rs(30_000), qty: q(100), taxAvoided: rs(7_800) });
  });

  it('no loss move claims a saving it only gets if another loss move is done first (#189)', () => {
    // New regime, ₹11 L other income, ₹3 L short-term equity gain: 50,000 slab tax + 60,000 = ₹1,14,400 with cess.
    // A alone (−₹1 L): 50,000 + 40,000, still over ₹12 L with no relief = ₹93,600, so ₹20,800 saved. A and B together
    // bring income to ₹12 L, where the rebate wipes the slab tax: 20,000 × 1.04 = ₹20,800, so B on top of A would save
    // ₹72,800. Done alone B saves only ₹20,800, so each card claims ₹20,800.
    const sec = (isin: string, price: number) => ({ isin, name: isin, taxType: 'equity' as const, listed: true, price: rs(price) });
    const l = computeFamily({
      members: [person('a', 'self', { income: [{ kind: 'other', amount: rs(11_00_000), from: 'manual' }] })],
      securities: [sec('W', 200), sec('A', 500), sec('B', 500)],
      txns: [
        buy('a', 'W', '2026-05-01', 3000, 100), { id: 'sw', memberId: 'a', isin: 'W', date: '2026-08-01', side: 'sell', qty: q(3000), amount: rs(6_00_000), source: 't' },
        buy('a', 'A', '2026-06-01', 200, 1000), buy('a', 'B', '2026-06-01', 200, 1000),
      ],
    }, ASOF, R).moves.filter((x) => x.kind === 'harvest_loss');
    expect(l.map((m) => [m.isin, m.taxAvoided])).toEqual([['A', rs(20_800)], ['B', rs(20_800)]]);
  });

  it('with income not entered, a slab-taxed gain is not priced at the assumed top slab (#189)', () => {
    // The gain could sit under the ₹12 L rebate, so a loss against it may save nothing.
    const fam = computeFamily({
      members: [person('a', 'self', { income: undefined })],
      securities: [goldFof, { isin: 'L', name: 'Loser', taxType: 'equity' as const, listed: true, price: rs(700) }],
      txns: [
        buy('a', 'G', '2026-05-01', 1000, 100),
        { id: 'sg', memberId: 'a', isin: 'G', date: '2026-08-01', side: 'sell' as const, qty: q(1000), amount: rs(1_30_000), source: 't' },
        buy('a', 'L', '2026-05-14', 100, 1000),
      ],
    }, ASOF, R);
    expect(fam.moves.filter((x) => x.kind === 'harvest_loss')).toHaveLength(0);
  });

  it('with income not entered, a loss is priced without the surcharge the assumed income carries (#189)', () => {
    // ₹50,000 short-term equity gain, a holding ₹30,000 down: 30,000 × 20% × 1.04 = ₹6,240, not × 1.15 = ₹7,176.
    const l = computeFamily({
      members: [person('a', 'self', { income: undefined })],
      securities: [
        { isin: 'W', name: 'Winner', taxType: 'equity' as const, listed: true, price: rs(100) },
        { isin: 'L', name: 'Loser', taxType: 'equity' as const, listed: true, price: rs(700) },
      ],
      txns: [
        buy('a', 'W', '2026-05-01', 1000, 50), { id: 'sw', memberId: 'a', isin: 'W', date: '2026-08-01', side: 'sell' as const, qty: q(1000), amount: rs(1_00_000), source: 't' },
        buy('a', 'L', '2026-05-14', 100, 1000),
      ],
    }, ASOF, R).moves.find((x) => x.kind === 'harvest_loss')!;
    expect(l).toMatchObject({ loss: rs(30_000), taxAvoided: rs(6_240) });
  });

  it('with the open top slab, a loss is priced without the surcharge of the assumed income (#205)', () => {
    // As for an income not entered: 30,000 × 20% × 1.04 = ₹6,240, not with the top surcharge.
    const l = computeFamily({
      members: [person('a', 'self', { income: [{ kind: 'other' as const, amount: rs(24_00_000), from: 'band' as const, band: 'Above ₹24 L (30%)' }] })],
      securities: [
        { isin: 'W', name: 'Winner', taxType: 'equity' as const, listed: true, price: rs(100) },
        { isin: 'L', name: 'Loser', taxType: 'equity' as const, listed: true, price: rs(700) },
      ],
      txns: [
        buy('a', 'W', '2026-05-01', 1000, 50), { id: 'sw', memberId: 'a', isin: 'W', date: '2026-08-01', side: 'sell' as const, qty: q(1000), amount: rs(1_00_000), source: 't' },
        buy('a', 'L', '2026-05-14', 100, 1000),
      ],
    }, ASOF, R).moves.find((x) => x.kind === 'harvest_loss')!;
    expect(l).toMatchObject({ loss: rs(30_000), taxAvoided: rs(6_240) });
  });

  it('a loss on a close-ended or interval scheme costs only the sale and has no buy-back day (#80)', () => {
    const run = (loser: Partial<Security>, datedMoves: Array<{ moveId: string; date: string }> = []) => computeFamily({
      members: [person('a', 'self')],
      securities: [
        { isin: 'W', name: 'Winner', taxType: 'equity' as const, listed: true, price: rs(100) },
        { isin: 'L', name: 'Loser', taxType: 'equity' as const, listed: true, price: rs(500), ...loser },
      ],
      txns: [
        buy('a', 'W', '2026-05-01', 1000, 50),
        { id: 's1', memberId: 'a', isin: 'W', date: '2026-08-01', side: 'sell', qty: q(1000), amount: rs(1_00_000), source: 't' },
        buy('a', 'L', '2026-06-01', 100, 1000),
      ],
      datedMoves,
    }, ASOF, R).moves.find((x) => x.kind === 'harvest_loss')!;
    const open = run({});
    const closed = run({ closedEnded: true });
    expect(open.costs).toBe(roundTripCost({ listed: true }, open.value, R));
    expect(closed.costs).toBe(saleCost(closed.value, R));
    expect(closed.costs).toBeLessThan(open.costs);
    expect(closed.saving).toBe(closed.taxAvoided - closed.costs);
    expect(closed).toMatchObject({ closedScheme: true });
    expect(open).not.toHaveProperty('closedScheme');
    // A picked day: the open fund gets a buy-back day, the closed scheme does not.
    expect(run({}, [{ moveId: open.id, date: '2026-12-10' }]).buyOn).toBeDefined();
    const datedClosed = run({ closedEnded: true }, [{ moveId: closed.id, date: '2026-12-10' }]);
    expect(datedClosed.date).toBe('2026-12-10');
    expect(datedClosed.buyOn).toBeUndefined();
    // By name too: an interval fund AMFI no longer lists.
    expect(run({ name: 'Example Interval Fund - Quarterly Plan A', listed: false })).toMatchObject({ closedScheme: true });
  });

  it('a loss on an unlisted fund says to check the exit load; a listed share\'s does not (#115)', () => {
    const run = (loser: Partial<Security>) => computeFamily({
      members: [person('a', 'self')],
      securities: [
        { isin: 'W', name: 'Winner', taxType: 'equity' as const, listed: true, price: rs(100) },
        { isin: 'L', name: 'Loser', taxType: 'equity' as const, listed: true, price: rs(500), ...loser },
      ],
      txns: [
        buy('a', 'W', '2026-05-01', 1000, 50),
        { id: 's1', memberId: 'a', isin: 'W', date: '2026-08-01', side: 'sell', qty: q(1000), amount: rs(1_00_000), source: 't' },
        buy('a', 'L', '2026-06-01', 100, 1000),
      ],
    }, ASOF, R).moves.find((x) => x.kind === 'harvest_loss')!;
    const share = run({});
    expect(share).not.toHaveProperty('exitLoadCheck');
    expect(share.reasons.join(' ')).not.toMatch(/exit load/);
    const fund = run({ listed: false });
    expect(fund).toMatchObject({ exitLoadCheck: true });
    expect(fund.reasons.join(' ')).toMatch(/Check the exit load in your fund statement before selling/);
    // The load is not worked out: the cost is the same as without the line.
    expect(fund.costs).toBe(roundTripCost({ listed: false }, fund.value, R));
    // An interval fund can charge one in its redemption window too.
    expect(run({ listed: false, closedEnded: true })).toMatchObject({ exitLoadCheck: true, closedScheme: true });
  });

  it('saleCost on a ₹50,000 sale is ₹67.74, worked by hand', () => {
    // STT 0.1%: ₹50.00. Exchange fee 0.00307% with 18% GST: ₹1.8113. DP charge: ₹15.93. Total ₹67.7413, rounds to ₹67.74.
    expect(saleCost(rs(50_000), R)).toBe(6_774);
    // The same sale bought back the next day (listed) costs more: the buy side adds STT, exchange fee and stamp duty.
    expect(roundTripCost({ listed: true }, rs(50_000), R)).toBeGreaterThan(6_774);
  });

  it('an unlisted close-ended equity scheme (AMFI heading) is still charged the exchange sale cost, never 0', () => {
    const l = computeFamily({
      members: [person('a', 'self')],
      securities: [
        { isin: 'W', name: 'Winner', taxType: 'equity' as const, listed: true, price: rs(100) },
        { isin: 'L', name: 'Example Equity Scheme Series 3', taxType: 'equity' as const, listed: false, closedEnded: true, price: rs(500) },
      ],
      txns: [
        buy('a', 'W', '2026-05-01', 1000, 50),
        { id: 's1', memberId: 'a', isin: 'W', date: '2026-08-01', side: 'sell', qty: q(1000), amount: rs(1_00_000), source: 't' },
        buy('a', 'L', '2026-06-01', 100, 1000), // 100 units at ₹500 = ₹50,000
      ],
    }, ASOF, R).moves.find((x) => x.kind === 'harvest_loss')!;
    expect(l).toMatchObject({ closedScheme: true, value: rs(50_000), costs: 6_774 });
  });

  it('a holding needed within 12 months is a loss sale only: no buy-back, sale cost only (#146)', () => {
    const state = {
      members: [person('a', 'self')],
      securities: [
        { isin: 'W', name: 'Winner', taxType: 'equity' as const, listed: true, price: rs(100) },
        { isin: 'L', name: 'Loser', taxType: 'equity' as const, listed: true, price: rs(500) },
      ],
      txns: [
        buy('a', 'W', '2026-05-01', 1000, 50),
        { id: 's1', memberId: 'a', isin: 'W', date: '2026-08-01', side: 'sell' as const, qty: q(1000), amount: rs(1_00_000), source: 't' },
        buy('a', 'L', '2026-06-01', 100, 1000), // 100 shares at ₹500 = ₹50,000, a ₹50,000 loss
      ],
    };
    const kept = computeFamily(state, ASOF, R).moves.find((x) => x.kind === 'harvest_loss')!;
    expect(kept).not.toHaveProperty('needSoon');
    expect(kept.costs).toBeGreaterThan(6_774);
    const soon = computeFamily({ ...state, needSoon: { 'a|L': true } }, ASOF, R).moves.find((x) => x.kind === 'harvest_loss')!;
    expect(soon).toMatchObject({ needSoon: true, value: rs(50_000), costs: 6_774 });
    const dated = computeFamily({ ...state, needSoon: { 'a|L': true }, datedMoves: [{ moveId: soon.id, date: '2027-02-15' }] }, ASOF, R)
      .moves.find((x) => x.kind === 'harvest_loss')!;
    expect(dated.date).toBe('2027-02-15');
    expect(dated).not.toHaveProperty('buyOn');
  });
});

describe('family totals and simulator', () => {
  const state = {
    members: [person('a', 'self'), person('p', 'parent', { age: 64 })],
    securities: [{ isin: 'N', name: 'Nifty fund', taxType: 'equity' as const, listed: false as const, price: rs(200) }],
    txns: [buy('a', 'N', '2022-01-01', 3000, 100), buy('p', 'N', '2022-01-01', 3000, 150)],
  };

  it('adds up free room across members', () => {
    const fam = computeFamily(state, ASOF, R);
    expect(fam.totals.freeRoom).toBe(rs(2_50_000));
  });

  it('shows tax on a proposed sale for the member who holds it', () => {
    const fam = computeFamily(state, ASOF, R);
    const a = simulateSale(fam, 'a', 'N', q(2000), ASOF, R); // gain 2,00,000 LT; 75,000 over the room
    expect(a.gain).toBe(rs(2_00_000));
    expect(a.extraTax).toBe(rs(9_750));
    const p = simulateSale(fam, 'p', 'N', q(2000), ASOF, R); // gain 1,00,000 within room
    expect(p.extraTax).toBe(0);
    expect(p.roomUsed).toBe(rs(1_00_000));
  });
});

describe('previews of sales from guessed-date lots', () => {
  // A holdings file alone: 10 shares, none long-term, ₹10,000 at the broker's average; the price is ₹2,000 a share.
  // The fill-in lot is guessed (`estimated`), so a sale's term is unknown. Income ₹20 L (new regime, no rebate, no
  // surcharge). As long-term the ₹10,000 gain sits inside the ₹1,25,000 exemption: no tax. As short-term (what the
  // file says): 20% × ₹10,000 = ₹2,000, plus 4% cess = ₹2,080. The preview shows the higher, ₹2,080; room still
  // counts it long-term, ₹10,000 used.
  const held = {
    members: [person('a', 'self')],
    securities: [{ isin: 'X', name: 'X', taxType: 'equity' as const, listed: true, price: rs(2000) }],
    txns: [],
    positions: [{ memberId: 'a', isin: 'X', account: 'Zerodha', qty: q(10), ltQty: 0, cost: rs(10_000), asOf: '2026-11-20', source: 'Zerodha holdings', importId: 'h', canTrim: true }],
  };
  const DAY = '2026-11-23';

  it('Simulate shows the higher of the long-term and short-term tax, and room used as long-term', () => {
    const fam = computeFamily(held, DAY, R);
    const r = simulateSale(fam, 'a', 'X', q(10), DAY, R);
    expect(r.gain).toBe(rs(10_000));
    expect(r.extraTax).toBe(rs(2_080));
    expect(r.roomUsed).toBe(rs(10_000));
    expect(r.unknownTermGain).toBe(rs(10_000));
  });

  it('a planned sale shows the same higher tax and uses the same room', () => {
    const fam = computeFamily({ ...held, plannedSales: [{ id: 'p', memberId: 'a', isin: 'X', qty: q(10) }] }, DAY, R);
    expect(fam.members[0]!.planned).toMatchObject({ gain: rs(10_000), tax: rs(2_080), roomUsed: rs(10_000) });
    expect(fam.members[0]!.plan.room.free).toBe(rs(1_15_000));
  });

  it('a mixed preview is also tried with the gain short-term and the loss long-term', () => {
    // ₹1,25,000 long-term already booked (125 shares of X bought at ₹1,000 in 2023, sold at ₹2,000). Simulate sells 20
    // of Y at ₹1,000 from two guessed lots: 10 at no cost (₹10,000 gain) and 10 at ₹20,000 (₹10,000 loss).
    // As given (gain long, loss short), all long or all short: net long-term stays ₹1,25,000, inside the exemption, ₹0.
    // Gain short and loss long: the loss only offsets long-term (₹1,15,000, exempt), the ₹10,000 short-term gain is
    // taxed at 20% = ₹2,000, plus 4% cess = ₹2,080.
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [{ isin: 'X', name: 'X', taxType: 'equity' as const, listed: true, price: rs(2000) }, { isin: 'Y', name: 'Y', taxType: 'equity' as const, listed: true, price: rs(1000) }],
      txns: [
        buy('a', 'X', '2023-01-01', 125, 1000),
        { id: 'sx', memberId: 'a', isin: 'X', date: '2026-06-01', side: 'sell' as const, qty: q(125), amount: rs(2_50_000), source: 'test' },
        { ...buy('a', 'Y', '2026-01-01', 10, 0), estimated: true },
        { ...buy('a', 'Y', '2026-02-01', 10, 2000), estimated: true },
      ],
    }, DAY, R);
    expect(fam.members[0]!.year.ltGains).toBe(rs(1_25_000));
    const r = simulateSale(fam, 'a', 'Y', q(20), DAY, R);
    expect(r.gain).toBe(0);
    expect(r.extraTax).toBe(rs(2_080));
  });

  it('a booked sale from a guessed lot keeps the long-term rule', () => {
    const fam = computeFamily({
      ...held, positions: [],
      txns: [
        { id: 'g', memberId: 'a', isin: 'X', date: '2026-06-01', side: 'buy' as const, qty: q(10), amount: rs(10_000), source: 'test', estimated: true },
        { id: 's', memberId: 'a', isin: 'X', date: '2026-11-01', side: 'sell' as const, qty: q(10), amount: rs(20_000), source: 'test' },
      ],
    }, DAY, R);
    expect(fam.members[0]!.year.tax).toBe(0);
    expect(fam.members[0]!.year.exemptionUsed).toBe(rs(10_000));
  });
});

describe('funds to check', () => {
  it('a fund whose tax type is unknown gets no moves until it is set', () => {
    const st = (taxType: 'check' | 'equity') => ({
      members: [person('a', 'self')],
      securities: [{ isin: 'INFBAF', name: 'Balanced advantage', taxType, listed: false, price: rs(200) }],
      txns: [buy('a', 'INFBAF', '2023-01-01', 1000, 100)],
    });
    expect(computeFamily(st('check'), ASOF, R).moves).toHaveLength(0);
    expect(computeFamily(st('equity'), ASOF, R).moves.some((x) => x.kind === 'harvest_gain')).toBe(true);
  });
});


describe('ELSS lock-in and the move floor', () => {
  const elss = { isin: 'INF1', name: 'Tax Saver', taxType: 'equity' as const, listed: false, price: rs(200), category: 'Equity Scheme - ELSS' };
  const asof = '2027-02-10';

  it('elss partly locked: sells only the lot past its 3 years', () => {
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [elss],
      txns: [buy('a', 'INF1', '2023-06-01', 1000, 160), buy('a', 'INF1', '2025-06-01', 1000, 170)], // gains 40,000 and 30,000
    }, asof, R);
    const moves = fam.moves.filter((x) => x.kind === 'harvest_gain');
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ qty: q(1000), gain: rs(40_000) });
  });

  it('elss all locked: no moves and the lot shows when it unlocks', () => {
    const fam = computeFamily({
      members: [person('a', 'self'), person('b', 'spouse')], securities: [{ ...elss, price: rs(100) }],
      txns: [buy('a', 'INF1', '2025-06-01', 1000, 170)], // a loss, would otherwise be harvestable
    }, asof, R);
    expect(fam.moves.filter((x) => 'isin' in x && x.isin === 'INF1')).toHaveLength(0);
    expect(fam.members[0]!.holdings[0]!.lots[0]!.lockedUntil).toBe('2028-06-01');
  });

  it('elss is never gifted, even when listed and a parent has room', () => {
    const fam = computeFamily({
      members: [person('a', 'self', { income: [{ kind: 'other' as const, amount: rs(20_00_000), from: 'manual' as const }] }), person('p', 'parent', { age: 64, income: [] })],
      securities: [{ ...elss, listed: true }],
      txns: [buy('a', 'INF1', '2020-06-01', 10000, 100)],
    }, asof, R);
    expect(fam.moves.filter((x) => x.kind === 'gift')).toHaveLength(0);
  });

  it('floor: a harvest saving ₹800 is not shown', () => {
    // ₹10,000 gain avoids ₹1,250 tax; costs are small, so the saving clears ₹1,000 and the move is shown.
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [{ isin: 'X', name: 'X', taxType: 'equity' as const, listed: true, price: rs(1100) }],
      txns: [buy('a', 'X', '2023-01-01', 100, 1000)],
    }, ASOF, R);
    const m = fam.moves.find((x) => x.kind === 'harvest_gain');
    expect(m).toBeDefined();
    expect(m!.saving).toBeGreaterThanOrEqual(rs(1000));
    const small = computeFamily({
      members: [person('a', 'self')],
      securities: [{ isin: 'X', name: 'X', taxType: 'equity' as const, listed: true, price: rs(1080) }],
      txns: [buy('a', 'X', '2023-01-01', 100, 1000)], // ₹8,000 gain: avoids ₹1,000, saves under ₹1,000
    }, ASOF, R);
    expect(small.moves.filter((x) => x.kind === 'harvest_gain')).toHaveLength(0);
  });
});

describe('switch regular plans to direct', () => {
  const fundsOf = (over: Partial<Security>[]): Security[] => over.map((o, i) => ({ isin: `INF${i}`, name: `F${i}`, taxType: 'equity' as const, listed: false, category: 'Equity Scheme - Large Cap Fund', ...o }));

  it('switch takes room first: the regular fund switches inside the room, the direct fund gets the rest', () => {
    const securities = fundsOf([
      { isin: 'INFREG', name: 'Reg Fund - Regular Plan - Growth', plan: 'regular', option: 'growth', price: rs(180) },
      { isin: 'INFDIR', name: 'Dir Fund - Direct Plan - Growth', plan: 'direct', option: 'growth', price: rs(190) },
    ]);
    const fam = computeFamily({
      members: [person('a', 'self')], securities,
      txns: [buy('a', 'INFREG', '2023-01-01', 1000, 100), buy('a', 'INFDIR', '2023-01-01', 1000, 100)], // ₹80,000 and ₹90,000 gains
    }, ASOF, R);
    const sw = fam.moves.find((x) => x.kind === 'switch_direct')!;
    expect(sw).toMatchObject({ kind: 'switch_direct', memberId: 'a', isin: 'INFREG', when: 'now', gain: rs(80_000), tax: 0 });
    expect(sw.feeSavedPerYear).toBe(Math.round(rs(1000 * 180) * 1.0 / 100));
    const hg = fam.moves.filter((x) => x.kind === 'harvest_gain');
    expect(hg).toHaveLength(1);
    expect(hg[0]).toMatchObject({ isin: 'INFDIR', gain: rs(45_000) });
    expect(fam.moves.some((x) => x.kind === 'harvest_gain' && x.isin === 'INFREG')).toBe(false);
  });

  it('a close-ended or interval scheme a CAS marks regular never gets a switch: its direct plan cannot be bought (#77)', () => {
    const run = (o: Partial<Security>) => computeFamily({
      members: [person('a', 'self')], securities: fundsOf([{ isin: 'INFFMP', plan: 'regular', option: 'growth', price: rs(180), ...o }]),
      txns: [buy('a', 'INFFMP', '2023-01-01', 1000, 100)],
    }, ASOF, R).moves.some((x) => x.kind === 'switch_direct');
    expect(run({ name: 'Example Debt Fund - Regular Plan - Growth' })).toBe(true); // an open-ended regular fund still switches
    expect(run({ name: 'Example Debt Fund - Regular Plan - Growth', closedEnded: true })).toBe(false); // AMFI's heading
    expect(run({ name: 'Example Fixed Maturity Plan Series 12 - Regular Plan - Growth' })).toBe(false); // matured, gone from AMFI's file: by name
    expect(run({ name: 'Example Interval Fund - Quarterly Plan A - Regular Plan' })).toBe(false);
  });

  it('a close-ended or interval scheme never gets a sell-and-buy-back harvest or gift: it cannot be bought back (#77)', () => {
    const kinds = (o: Partial<Security>) => computeFamily({
      members: [person('a', 'self')], securities: fundsOf([{ isin: 'INFFMP', option: 'growth', price: rs(180), ...o }]),
      txns: [buy('a', 'INFFMP', '2023-01-01', 1000, 100)],
    }, ASOF, R).moves.filter((x) => x.isin === 'INFFMP').map((x) => x.kind);
    expect(kinds({ name: 'Example Equity Fund - Growth' })).toContain('harvest_gain'); // an open-ended fund still harvests
    for (const o of [
      { name: 'Example Equity Fund - Regular Plan - Growth', plan: 'regular' as const, closedEnded: true },
      { name: 'Example Fixed Maturity Plan Series 12 - Regular Plan - Growth', plan: 'regular' as const },
      { name: 'Example Equity Fund - Growth', closedEnded: true, listed: true },
    ]) {
      const k = kinds(o);
      expect(k).not.toContain('harvest_gain');
      expect(k).not.toContain('switch_direct');
      expect(k).not.toContain('gift');
    }
  });

  it('a listed fund (an ETF) marked regular never gets a switch: it has no direct plan', () => {
    const securities = fundsOf([{ isin: 'INFETF', name: 'Example Nifty 50 ETF', plan: 'regular', option: 'growth', listed: true, price: rs(180) }]);
    const fam = computeFamily({ members: [person('a', 'self')], securities, txns: [buy('a', 'INFETF', '2023-01-01', 1000, 100)] }, ASOF, R);
    expect(fam.moves.some((x) => x.kind === 'switch_direct')).toBe(false);
    expect(fam.moves.some((x) => x.kind === 'harvest_gain' && x.isin === 'INFETF')).toBe(true);
  });

  it('finds the direct twin from the funds file and says so when there is none', () => {
    const securities = fundsOf([{ isin: 'INFREG', name: 'Reg Fund - Regular Plan - Growth', plan: 'regular', option: 'growth', price: rs(180) }]);
    const state = { members: [person('a', 'self')], securities, txns: [buy('a', 'INFREG', '2023-01-01', 1000, 100)] };
    const without = computeFamily(state, ASOF, R).moves.find((x) => x.kind === 'switch_direct')!;
    expect(without).toMatchObject({ toIsin: undefined });
    expect(without).not.toHaveProperty('toName');
    expect(without.reasons.join(' ')).toMatch(/Find the direct plan of this fund at the fund house/);
    const withTwin = computeFamily({ ...state, funds: { INFDIRX: { n: 'Reg Fund - Direct Plan - Growth', c: 'Equity Scheme - Large Cap Fund' } } }, ASOF, R)
      .moves.find((x) => x.kind === 'switch_direct')!;
    expect(withTwin.toIsin).toBe('INFDIRX');
    expect(withTwin.toName).toBe('Reg Fund - Direct Plan - Growth');
    expect(withTwin.reasons.join(' ')).toMatch(/Check the exit load in your fund statement before selling/);
  });

  it('a paying switch is not shown for a top-slab member: its tax would be worked out at ₹24 L, missing the surcharge (#199)', () => {
    // Made-up: a regular gilt fund (slab-taxed), 3,000 units bought at ₹100 in Jan 2024, now ₹200: ₹3,00,000 of gain.
    // At ₹60 L of income the switch costs ₹3 L × 30% × 1.10 surcharge × 1.04 cess = ₹1,02,960 now. Read at the top
    // slab's ₹24 L, the same sale shows ₹93,600 (no surcharge): too low. So the top-slab member gets no paying switch,
    // and the plan asks for the income as amounts instead (plan.ts, #193).
    const debt: Security = { isin: 'INFDEBT', name: 'Gilt Fund - Regular Plan - Growth', taxType: 'slab', listed: false, category: 'Debt Scheme - Gilt Fund', plan: 'regular', price: rs(200) };
    const run = (income: Member['income']) => computeFamily({
      members: [person('a', 'self', { income })], securities: [debt], txns: [buy('a', 'INFDEBT', '2024-01-01', 3000, 100)],
    }, ASOF, R).moves.filter((m) => m.kind === 'switch_direct');
    const known = run([{ kind: 'other', amount: rs(60_00_000), from: 'manual' }]);
    expect(known).toHaveLength(1);
    // ₹2,400 a year of fees doesn't pay for that tax, so the card says to wait for next year's room, quoting it.
    expect(known[0]).toMatchObject({ when: 'next_year' });
    expect(known[0]!.reasons.join(' ')).toMatch(/paying ₹1,02,960 of tax now/);
    expect(run([{ kind: 'other', amount: rs(24_00_000), from: 'band', band: 'Above ₹24 L (30%)' }])).toEqual([]);
    expect(run([{ kind: 'other', amount: rs(10_00_000), from: 'band', band: 'Above ₹10 L (30%)' }])).toEqual([]);
    expect(run(undefined)).toEqual([]);
  });

  it('nor a switch that pays tax on a net loss (#199, guardrail review round 2)', () => {
    // Made-up: a regular gilt fund at ₹108. 10,000 units bought Jan 2022 at ₹130 (long-term: −₹2,20,000) and 10,000 in
    // Jan 2024 at ₹90 (slab-taxed: +₹1,80,000). Net −₹40,000, but the long-term loss can't offset the slab gain. At
    // ₹60 L: ₹1,80,000 × 30% × 1.10 × 1.04 = ₹61,776. Read at ₹24 L it showed ₹56,160, missing the surcharge.
    const debt: Security = { isin: 'INFDEBT', name: 'Gilt Fund - Regular Plan - Growth', taxType: 'slab', listed: false, category: 'Debt Scheme - Gilt Fund', plan: 'regular', price: rs(108) };
    const run = (income: Member['income']) => computeFamily({
      members: [person('a', 'self', { income })], securities: [debt],
      txns: [buy('a', 'INFDEBT', '2022-01-01', 10_000, 130), buy('a', 'INFDEBT', '2024-01-01', 10_000, 90)],
    }, ASOF, R).moves.filter((m) => m.kind === 'switch_direct');
    const known = run([{ kind: 'other', amount: rs(60_00_000), from: 'manual' }]);
    expect(known[0]!.reasons.join(' ')).toMatch(/paying ₹61,776 of tax now/);
    expect(run([{ kind: 'other', amount: rs(24_00_000), from: 'band', band: 'Above ₹24 L (30%)' }])).toEqual([]);
    expect(run(undefined)).toEqual([]);
  });

  it('nor a switch priced at ₹0 inside the exemption: at ₹49.5 L it still costs tax (#199, guardrail review)', () => {
    // Made-up: a regular large-cap fund, 10,000 units at ₹100 in Jan 2024, now ₹108: ₹80,000 of long-term gain. Read
    // at ₹24 L it is inside the ₹1.25 L exemption, so ₹0. At a real ₹49.5 L the gain crosses ₹50 L and adds ₹31,200
    // of surcharge and cess: the engine with that income cuts the switch to ₹50,000 of gain.
    const fund = fundsOf([{ isin: 'INFREG', name: 'Reg Fund - Regular Plan - Growth', plan: 'regular', option: 'growth', price: rs(108) }]);
    const run = (income: Member['income']) => computeFamily({
      members: [person('a', 'self', { income })], securities: fund, txns: [buy('a', 'INFREG', '2024-01-01', 10_000, 100)],
    }, ASOF, R).moves.filter((m) => m.kind === 'switch_direct');
    expect(run([{ kind: 'other', amount: rs(49_50_000), from: 'manual' }])[0]).toMatchObject({ when: 'now', gain: rs(50_000) });
    expect(run([{ kind: 'other', amount: rs(24_00_000), from: 'band', band: 'Above ₹24 L (30%)' }])).toEqual([]);
    expect(run(undefined)).toEqual([]);
  });

  it('beyond the room: waits for long-term, replacing the generic wait move', () => {
    const securities = fundsOf([{ isin: 'INFREG', name: 'Reg Fund - Regular Plan - Growth', plan: 'regular', option: 'growth', price: rs(180) }]);
    const fam = computeFamily({ members: [person('a', 'self')], securities, txns: [buy('a', 'INFREG', '2025-12-01', 1000, 100)] }, ASOF, R);
    const sw = fam.moves.filter((x) => x.kind === 'switch_direct');
    expect(sw).toHaveLength(1);
    expect(sw[0]).toMatchObject({ when: 'wait', until: '2026-12-02' });
    expect(fam.moves.some((x) => x.kind === 'wait')).toBe(false);
  });

  it('skips a switch worth less than ₹1,000 a year; never switches ELSS', () => {
    const small = fundsOf([{ isin: 'INFREG', name: 'Reg Fund - Regular Plan - Growth', plan: 'regular', price: rs(150) }]);
    expect(computeFamily({ members: [person('a', 'self')], securities: small, txns: [buy('a', 'INFREG', '2023-01-01', 10, 100)] }, ASOF, R)
      .moves.some((x) => x.kind === 'switch_direct')).toBe(false);
    const elss = fundsOf([{ isin: 'INFREG', name: 'E - Regular Plan - Growth', plan: 'regular', category: 'Equity Scheme - ELSS', price: rs(180) }]);
    expect(computeFamily({ members: [person('a', 'self')], securities: elss, txns: [buy('a', 'INFREG', '2023-01-01', 1000, 100)] }, ASOF, R)
      .moves.some((x) => x.kind === 'switch_direct')).toBe(false);
  });

  it('move id is stable across recomputes', () => {
    const securities = fundsOf([{ isin: 'INFREG', name: 'Reg Fund - Regular Plan - Growth', plan: 'regular', price: rs(180) }]);
    const state = { members: [person('a', 'self')], securities, txns: [buy('a', 'INFREG', '2023-01-01', 1000, 100)] };
    const a = computeFamily(state, ASOF, R).moves.find((x) => x.kind === 'switch_direct')!;
    const b = computeFamily({ ...state, securities: securities.map((s) => ({ ...s, price: rs(185) })) }, ASOF, R).moves.find((x) => x.kind === 'switch_direct')!;
    expect(a.id).toBe(b.id);
    expect(a.id).toMatch(/\|switch_direct\|a\|INFREG\|/);
  });
});

describe('switch fix round 1', () => {
  const reg = (over: Partial<Security> = {}): Security => ({ isin: 'INFREG', name: 'Reg Fund - Regular Plan - Growth', taxType: 'equity', listed: false, category: 'Equity Scheme - Large Cap Fund', plan: 'regular', price: rs(180), ...over });

  it('SIP holding with no room: switches only the long-term units, not a rolling wait', () => {
    const txns: Txn[] = [];
    for (let i = 0; i < 36; i++) txns.push(buy('a', 'INFREG', `${2023 + Math.floor((i + 1) / 12)}-${String(((i + 1) % 12) + 1).padStart(2, '0')}-05`, 100, 100));
    const member = person('a', 'self', { income: [{ kind: 'other', amount: rs(60_00_000), from: 'manual' }] });
    const used = { members: [member], securities: [reg()], txns: [...txns, buy('a', 'INFREG', '2020-01-01', 1, 100)] };
    // another member's-style room use: a big realised gain this year leaves no room
    const fam = computeFamily({ ...used, txns: [...used.txns, buy('a', 'FILL', '2020-01-01', 100, 100), { id: 'sFILL', memberId: 'a', isin: 'FILL', date: '2026-05-01', side: 'sell', qty: q(100), amount: rs(100 * 5000), source: 'test' }], securities: [reg(), { isin: 'FILL', name: 'Fill', taxType: 'equity', listed: false }] }, ASOF, R);
    const sw = fam.moves.find((x) => x.kind === 'switch_direct')!;
    expect(sw).toBeDefined();
    expect(sw.when).not.toBe('wait');
    const ltUnits = txns.filter((t) => t.date <= '2025-11-14').reduce((a, t) => a + t.qty, 0) + q(1);
    expect(sw.qty).toBe(ltUnits);
  });

  it('slab fund for a nil-tax member says no tax now, not tax-free room', () => {
    const fund = reg({ taxType: 'slab', category: 'Debt Scheme - Gilt Fund', price: rs(200) });
    const member = person('a', 'self', { income: [] });
    // ₹3 L gain fits the ₹4 L nil band. (₹5 L here was past it: ₹1 L taxed, which the exact tax now shows.)
    const fam = computeFamily({ members: [member], securities: [fund], txns: [buy('a', 'INFREG', '2023-01-01', 3000, 100)] }, ASOF, R);
    const sw = fam.moves.find((x) => x.kind === 'switch_direct')!;
    expect(sw.when).toBe('now');
    expect(sw.reasons.join(' ')).toMatch(/No tax now: a's income is below the taxable limit/);
    expect(sw.reasons.join(' ')).not.toMatch(/tax-free room/);
  });

  describe('a switch at a loss or no gain says so, not room or low income (#207)', () => {
    const rich = person('a', 'self', { income: [{ kind: 'salary', amount: rs(30_00_000), from: 'manual' }] });
    const switchOf = (sec: Security, buyRs: number) => {
      const fam = computeFamily({ members: [rich], securities: [sec], txns: [buy('a', 'INFREG', '2023-01-01', 3000, buyRs)] }, ASOF, R);
      return fam.moves.find((x) => x.kind === 'switch_direct')!;
    };
    it('an equity switch at a loss', () => {
      const sw = switchOf(reg({ price: rs(180) }), 200);
      expect(sw.when).toBe('now');
      expect(sw.reasons).toContain('No tax: these units are at a loss');
      expect(sw.reasons.join(' ')).not.toMatch(/tax-free room|taxable limit/);
    });
    it('an equity switch at no gain', () => {
      const sw = switchOf(reg({ price: rs(180) }), 180);
      expect(sw.when).toBe('now');
      expect(sw.reasons).toContain('No tax: these units have no gain');
      expect(sw.reasons.join(' ')).not.toMatch(/tax-free room|taxable limit/);
    });
    it('a slab-fund switch at a loss for a member well over the taxable limit', () => {
      const sw = switchOf(reg({ taxType: 'slab', category: 'Debt Scheme - Gilt Fund', price: rs(180) }), 200);
      expect(sw.when).toBe('now');
      expect(sw.reasons).toContain('No tax: these units are at a loss');
      expect(sw.reasons.join(' ')).not.toMatch(/tax-free room|taxable limit/);
    });
  });

  it('wait date is plain English', () => {
    const fam = computeFamily({ members: [person('a', 'self')], securities: [reg()], txns: [buy('a', 'INFREG', '2025-12-01', 1000, 100)] }, ASOF, R);
    expect(fam.moves.find((x) => x.kind === 'switch_direct')!.reasons.join(' ')).toMatch(/Waiting until 2 Dec 2026/);
  });
});

describe('dated moves hold their room', () => {
  const idOf = (kind: string, who: string, isin: string) => `${R.label}|${kind}|${who}|${isin}|`;
  const two = [
    { isin: 'X', name: 'X', taxType: 'equity' as const, listed: true, price: rs(2000) },
    { isin: 'Y', name: 'Y', taxType: 'equity' as const, listed: true, price: rs(1300) },
  ];
  const holds = [buy('a', 'X', '2023-01-01', 200, 1000), buy('a', 'Y', '2023-01-01', 200, 1000)]; // X ₹2 L gain, Y ₹60,000 gain

  it('a dated harvest gets its full gain before a bigger undated one', () => {
    const plain = computeFamily({ members: [person('a', 'self')], securities: two, txns: holds }, ASOF, R);
    expect(plain.moves.filter((m) => m.kind === 'harvest_gain').map((m) => m.isin)).toEqual(['X']);
    const dated = computeFamily({ members: [person('a', 'self')], securities: two, txns: holds, datedMoves: [{ moveId: idOf('harvest_gain', 'a', 'Y'), date: '2026-12-04' }] }, ASOF, R);
    const y = dated.moves.find((m) => m.isin === 'Y')!, x = dated.moves.find((m) => m.isin === 'X')!;
    expect(y).toMatchObject({ gain: rs(60_000), date: '2026-12-04' });
    expect(x.kind === 'harvest_gain' && x.gain).toBe(rs(65_000));
  });

  it('a dated gift keeps the receiver room from the receiver\'s own harvests', () => {
    const members = [person('a', 'self'), person('p', 'parent', { age: 64 })];
    const txns = [buy('a', 'X', '2020-01-01', 1000, 1000), { ...buy('p', 'Y', '2023-01-01', 500, 1000), memberId: 'p' }];
    const plain = computeFamily({ members, securities: two, txns }, ASOF, R);
    expect(plain.moves.some((m) => m.kind === 'gift')).toBe(false);
    const dated = computeFamily({ members, securities: two, txns, datedMoves: [{ moveId: `${R.label}|gift|a>p|X|`, date: '2026-12-10' }] }, ASOF, R);
    expect(dated.moves.find((m) => m.kind === 'gift')).toMatchObject({ qty: q(125), gain: rs(1_25_000), date: '2026-12-10' });
    expect(dated.moves.some((m) => m.kind === 'harvest_gain' && m.memberId === 'p')).toBe(false);
  });

  it('re-sizes at today\'s price under the same id, never past the room', () => {
    const mk = (price: number) => computeFamily({
      members: [person('a', 'self')], securities: [{ ...two[0]!, price: rs(price) }], txns: [buy('a', 'X', '2023-01-01', 500, 1000)],
      datedMoves: [{ moveId: idOf('harvest_gain', 'a', 'X'), date: '2026-12-04' }],
    }, ASOF, R).moves.find((m) => m.kind === 'harvest_gain')!;
    const at2000 = mk(2000), at2200 = mk(2200);
    expect(at2200.id).toBe(at2000.id);
    expect(at2200.qty).toBeLessThan(at2000.qty);
    expect(at2200.kind === 'harvest_gain' && at2200.gain).toBeLessThanOrEqual(rs(1_25_000));
  });

  it('keeps a dated move whose room is gone, with no units and no figures', () => {
    const sold: Txn = { id: 's1', memberId: 'a', isin: 'X', date: '2026-06-01', side: 'sell', qty: q(125), amount: rs(125 * 2000), source: 'test' };
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [two[0]!], txns: [buy('a', 'X', '2023-01-01', 500, 1000), sold],
      datedMoves: [{ moveId: idOf('harvest_gain', 'a', 'X'), date: '2026-12-04' }],
    }, ASOF, R);
    const m = fam.moves.find((x) => x.id === idOf('harvest_gain', 'a', 'X'))!;
    expect(m).toMatchObject({ noRoom: true, qty: 0, gain: 0, saving: 0, date: '2026-12-04' });
    expect(m.reasons).toEqual(['No room left for this move']);
    expect(fam.totals.laterSaving).toBe(0);
  });

  it('a dated switch on a close-ended scheme says why it is gone, not that the room ran out (#77)', () => {
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [{ isin: 'INFFMP', name: 'Example Fund - Regular Plan - Growth', taxType: 'equity', listed: false, category: 'Equity Scheme - Large Cap Fund', plan: 'regular', option: 'growth', price: rs(180), closedEnded: true }],
      txns: [buy('a', 'INFFMP', '2023-01-01', 1000, 100)],
      datedMoves: [{ moveId: idOf('switch_direct', 'a', 'INFFMP'), date: '2026-12-04' }],
    }, ASOF, R);
    const m = fam.moves.find((x) => x.id === idOf('switch_direct', 'a', 'INFFMP'))!;
    expect(m).toMatchObject({ noRoom: true, qty: 0 });
    expect(m.reasons).toEqual(['This is a close-ended or interval scheme: it cannot be bought back, so this move no longer applies']);
  });

  it('buyOn is the next trading day after the picked date', () => {
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [two[0]!], txns: [buy('a', 'X', '2023-01-01', 500, 1000)],
      datedMoves: [{ moveId: idOf('harvest_gain', 'a', 'X'), date: '2026-12-04' }],
    }, ASOF, R);
    expect(fam.moves[0]!.buyOn).toBe(buybackDate('2026-12-04', true, NSE_HOLIDAYS_2027.dates));
    expect(fam.moves[0]!.buyOn).toBe('2026-12-07');
  });

  it('drops a dated move that matches no holding', () => {
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [two[0]!], txns: [buy('a', 'X', '2023-01-01', 500, 1000)],
      datedMoves: [{ moveId: idOf('harvest_gain', 'a', 'GONE'), date: '2026-12-04' }, { moveId: 'garbage', date: '2026-12-04' }],
    }, ASOF, R);
    expect(fam.moves.map((m) => m.isin)).toEqual(['X']);
  });

  it('never uses the same units twice: a dated gift and the giver\'s own harvest fit within the holding', () => {
    const members = [person('a', 'self'), person('p', 'parent', { age: 64 })];
    const fam = computeFamily({
      members, securities: [two[0]!], txns: [buy('a', 'X', '2020-01-01', 130, 1000)],
      datedMoves: [{ moveId: `${R.label}|gift|a>p|X|`, date: '2026-12-10' }],
    }, ASOF, R);
    const used = fam.moves.filter((m) => m.isin === 'X' && (m.kind === 'gift' || m.kind === 'harvest_gain')).reduce((a, m) => a + m.qty, 0);
    expect(fam.moves.find((m) => m.kind === 'gift')!.qty).toBe(q(125));
    expect(used).toBeLessThanOrEqual(q(130));
  });

  it('a dated harvest beats an undated in-room switch for the same room', () => {
    const securities = [
      { isin: 'INFR', name: 'Reg Fund', taxType: 'equity' as const, listed: false, price: rs(2000), plan: 'regular' as const, category: 'Flexi Cap' },
      two[1]!,
    ];
    const txns = [buy('a', 'INFR', '2023-01-01', 100, 1000), buy('a', 'Y', '2023-01-01', 200, 1000)]; // switch ₹1 L, Y ₹60,000
    const members = [person('a', 'self')];
    const plain = computeFamily({ members, securities, txns }, ASOF, R);
    expect(plain.moves.find((m) => m.kind === 'switch_direct' && m.when === 'now')).toBeDefined();
    const fam = computeFamily({ members, securities, txns, datedMoves: [{ moveId: idOf('harvest_gain', 'a', 'Y'), date: '2026-12-04' }] }, ASOF, R);
    expect(fam.moves.find((m) => m.kind === 'harvest_gain' && m.isin === 'Y')).toMatchObject({ gain: rs(60_000), date: '2026-12-04' });
  });
});

describe('M1 review fixes', () => {
  const sell = (memberId: string, isin: string, date: string, units: number, priceRs: number): Txn => ({
    id: `s${++seq}`, memberId, isin, date, side: 'sell', qty: q(units), amount: rs(units * priceRs), source: 'test',
  });
  const regEq: Security = { isin: 'INFREG', name: 'Reg Fund - Regular Plan - Growth', taxType: 'equity', listed: false, category: 'Equity Scheme - Large Cap Fund', plan: 'regular', price: rs(2000) };
  const swId = `${R.label}|switch_direct|a|INFREG|`;

  it('C1: a dated in-room switch whose room is gone shows "No room left", never a big taxed switch on that date', () => {
    const fill: Security = { isin: 'FILL', name: 'Fill', taxType: 'equity', listed: true, price: rs(2000) };
    const txns = [buy('a', 'INFREG', '2023-01-01', 2000, 1000), buy('a', 'FILL', '2023-01-01', 125, 1000), sell('a', 'FILL', '2026-06-01', 125, 2000)];
    const fam = computeFamily({ members: [person('a', 'self')], securities: [regEq, fill], txns, datedMoves: [{ moveId: swId, date: '2027-02-20' }] }, ASOF, R);
    const mine = fam.moves.filter((m) => m.id === swId);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ noRoom: true, qty: 0, date: '2027-02-20' });
  });

  it('C2: a slab switch after harvests that used the nil band shows the real tax', () => {
    const shares: Security = { isin: 'X', name: 'X Ltd', taxType: 'equity', listed: true, price: rs(2000) };
    const debt: Security = { isin: 'INFDEBT', name: 'Gilt Fund - Regular Plan - Growth', taxType: 'slab', listed: false, category: 'Debt Scheme - Gilt Fund', plan: 'regular', price: rs(200) };
    const fam = computeFamily({
      members: [person('a', 'self', { income: [] })], securities: [shares, debt],
      txns: [buy('a', 'X', '2023-01-01', 500, 1000), buy('a', 'INFDEBT', '2024-01-01', 3000, 100)], // ₹5 L LT shares, ₹3 L debt
    }, ASOF, R);
    expect(fam.moves.find((m) => m.kind === 'harvest_gain')).toMatchObject({ gain: rs(5_00_000) });
    const sw = fam.moves.find((m) => m.kind === 'switch_direct')!;
    expect(sw.reasons.join(' ')).not.toMatch(/No tax now/);
    expect(sw.reasons.join(' ')).toMatch(/₹35,750/);
  });

  it('C2 cross-check: the tax shown across a member\'s moves equals the tax once they are all done', () => {
    const shares: Security = { isin: 'X', name: 'X Ltd', taxType: 'equity', listed: true, price: rs(2000) };
    const debt: Security = { isin: 'INFDEBT', name: 'Gilt Fund - Regular Plan - Growth', taxType: 'slab', listed: false, category: 'Debt Scheme - Gilt Fund', plan: 'regular', price: rs(200) };
    const base = { members: [person('a', 'self', { income: [] })], securities: [shares, debt], txns: [buy('a', 'X', '2023-01-01', 500, 1000), buy('a', 'INFDEBT', '2024-01-01', 50_000, 194)] };
    const fam = computeFamily(base, ASOF, R);
    const sw = fam.moves.find((m) => m.kind === 'switch_direct')!;
    expect(sw).toMatchObject({ when: 'now' });
    const shown = fam.moves.reduce((a, m) => a + (m.kind === 'switch_direct' ? m.tax : 0), 0);
    expect(shown).toBeGreaterThan(0);
    const doneTxns = fam.moves.filter((m) => m.kind !== 'wait').map((m) => sell('a', m.isin, ASOF, m.qty / QTY_SCALE, (fam.securities.get(m.isin)!.price ?? 0) / 100));
    const after = computeFamily({ ...base, txns: [...base.txns, ...doneTxns] }, ASOF, R);
    expect(after.members[0]!.year.tax - fam.members[0]!.year.tax).toBe(shown);
  });

  it('I4: only detected_done retires a dated move; a manual done keeps its room; undone brings it back', () => {
    const two = [
      { isin: 'X', name: 'X', taxType: 'equity' as const, listed: true, price: rs(2000) },
      { isin: 'Y', name: 'Y', taxType: 'equity' as const, listed: true, price: rs(1300) },
    ];
    const txns = [buy('a', 'X', '2023-01-01', 200, 1000), buy('a', 'Y', '2023-01-01', 200, 1000)];
    const yId = `${R.label}|harvest_gain|a|Y|`;
    const datedMoves = [{ moveId: yId, date: '2026-12-04' }];
    const rec = (event: 'done' | 'undone' | 'detected_done', at: string) => ({ moveId: yId, at, event, move: { id: yId } as never });
    const st = { members: [person('a', 'self')], securities: two, txns, datedMoves };
    const xGain = (f: ReturnType<typeof computeFamily>) => (f.moves.find((m) => m.kind === 'harvest_gain' && m.isin === 'X') as { gain: number }).gain;
    expect(computeFamily(st, ASOF, R).moves.find((m) => m.isin === 'Y')!.date).toBe('2026-12-04');
    // Manual done: the sale may not be in the statements yet, so Y keeps its room and X stays small.
    for (const records of [[rec('done', 't1')], [rec('done', 't1'), rec('undone', 't2'), rec('done', 't3')]]) {
      const fam = computeFamily({ ...st, recommendations: records }, ASOF, R);
      expect(fam.moves.find((m) => m.isin === 'Y')!.date).toBe('2026-12-04');
      expect(xGain(fam)).toBe(rs(65_000));
      const total = fam.moves.filter((m) => m.kind === 'harvest_gain').reduce((a, m) => a + m.gain, 0);
      expect(total).toBeLessThanOrEqual(rs(1_25_000));
    }
    // Detected done: the sale is in the statements, the dated move is retired.
    for (const records of [[rec('detected_done', 't1')], [rec('done', 't1'), rec('undone', 't2'), rec('detected_done', 't3')]]) {
      const fam = computeFamily({ ...st, recommendations: records }, ASOF, R);
      expect(fam.moves.some((m) => m.date)).toBe(false);
      expect(xGain(fam)).toBe(rs(1_25_000));
    }
    const back = computeFamily({ ...st, recommendations: [rec('done', 't1'), rec('undone', 't2')] }, ASOF, R);
    expect(back.moves.find((m) => m.isin === 'Y')!.date).toBe('2026-12-04');
  });

  it('I5: no wait move for ELSS units still locked on their long-term date', () => {
    const elss: Security = { isin: 'INF1', name: 'Tax Saver', taxType: 'equity', listed: false, price: rs(250), category: 'Equity Scheme - ELSS' };
    const fam = computeFamily({ members: [person('a', 'self')], securities: [elss], txns: [buy('a', 'INF1', '2026-03-20', 1000, 100)] }, '2027-02-10', R);
    expect(fam.moves.filter((m) => m.kind === 'wait')).toHaveLength(0);
  });

  it('I6: a fund with no category is treated as ELSS by its name', () => {
    const named: Security = { isin: 'INF1', name: 'Axis ELSS Tax Saver Fund - Regular Plan - Growth', taxType: 'equity', listed: false, price: rs(200), plan: 'regular' };
    const fam = computeFamily({ members: [person('a', 'self')], securities: [named], txns: [buy('a', 'INF1', '2025-06-01', 1000, 100)] }, '2027-02-10', R);
    expect(fam.moves.filter((m) => m.isin === 'INF1')).toHaveLength(0);
    expect(fam.members[0]!.holdings[0]!.lots[0]!.lockedUntil).toBe('2028-06-01');
    const saver: Security = { ...named, name: 'Some Tax Saving Fund - Regular Plan - Growth' };
    expect(computeFamily({ members: [person('a', 'self')], securities: [saver], txns: [buy('a', 'INF1', '2020-06-01', 1000, 100)] }, '2027-02-10', R)
      .moves.some((m) => m.kind === 'switch_direct')).toBe(false); // unlocked by now, but switching would start a new lock
  });

  it('I7: gains moved into the room by in-room switches count as made tax-free', () => {
    const fam = computeFamily({ members: [person('a', 'self')], securities: [{ ...regEq, price: rs(180) }], txns: [buy('a', 'INFREG', '2023-01-01', 1000, 100)] }, ASOF, R);
    const sw = fam.moves.find((m) => m.kind === 'switch_direct')!;
    expect(sw).toMatchObject({ when: 'now', gain: rs(80_000), taxFreeGain: rs(80_000) });
    expect(fam.totals.taxFreeGains).toBe(rs(80_000));
  });

  it('m1: a lot used by a gift is not also sold at a loss', () => {
    const z: Security = { isin: 'Z', name: 'Z', taxType: 'equity', listed: true, price: rs(2000) };
    const s: Security = { isin: 'S', name: 'S', taxType: 'equity', listed: true, price: rs(2000) };
    const fam = computeFamily({
      members: [person('a', 'self'), person('p', 'parent', { age: 64 })], securities: [z, s],
      // a booked ₹2.25 L of long-term gain (₹1 L taxable); Z: a long-term loss lot in front of a long-term gain lot.
      txns: [buy('a', 'Z', '2023-01-01', 50, 3000), buy('a', 'Z', '2023-06-01', 100, 1000), buy('a', 'S', '2023-05-01', 225, 1000), sell('a', 'S', '2026-07-01', 225, 2000)],
    }, ASOF, R);
    expect(fam.moves.some((m) => m.kind === 'gift' && m.isin === 'Z')).toBe(true);
    const used = fam.moves.filter((m) => m.isin === 'Z' && m.kind !== 'wait').reduce((a, m) => a + m.qty, 0);
    expect(used).toBeLessThanOrEqual(q(150));
  });

  it('m5: the wait reason gives a plain date', () => {
    const fam = computeFamily({ members: [person('a', 'self')], securities: [{ isin: 'H', name: 'H', taxType: 'equity', listed: true, price: rs(1500) }], txns: [buy('a', 'H', '2025-12-06', 100, 1000)] }, ASOF, R);
    expect(fam.moves.find((x) => x.kind === 'wait')!.reasons[0]).toMatch(/Turns long-term on 7 Dec 2026/);
  });
});

describe('old data marks', () => {
  const sec = (isin: string, price: number): Security => ({ isin, name: isin, taxType: 'equity', listed: true, price: rs(price) });
  const tb = (memberId: string, isin: string, date: string, units: number, priceRs: number, account: string): Txn =>
    ({ ...buy(memberId, isin, date, units, priceRs), source: 'Trade history (Zerodha)', account });
  const OLD = '2026-03-31';

  it('marks a harvest and a loss in an account whose newest trade is old', () => {
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [sec('X', 2000), sec('L', 1000), sec('W', 100)],
      txns: [
        tb('a', 'X', '2023-01-01', 500, 1000, 'Zerodha'), tb('a', 'L', OLD, 100, 3000, 'Zerodha'),
        buy('a', 'W', '2026-05-01', 1000, 50),
        { id: 'sw', memberId: 'a', isin: 'W', date: '2026-08-01', side: 'sell', qty: q(1000), amount: rs(1_00_000), source: 'test' }, // ST gain booked
      ],
    }, ASOF, R);
    const h = fam.moves.find((x) => x.kind === 'harvest_gain')!;
    expect(h.oldData).toBe(OLD);
    expect(h.roomMayBeSmaller).toBe(OLD);
    const l = fam.moves.find((x) => x.kind === 'harvest_loss')!;
    expect(l.oldData).toBe(OLD);
    expect(l.roomMayBeSmaller).toBeUndefined();
    expect(fam.oldAccounts).toEqual([{ memberId: 'a', account: 'Zerodha', newest: OLD }]);
  });

  it('does not mark when newest data is 29 days old', () => {
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [sec('X', 2000)],
      txns: [tb('a', 'X', '2023-01-01', 500, 1000, 'Zerodha'), tb('a', 'X', '2026-10-16', 1, 1000, 'Zerodha')],
    }, ASOF, R);
    expect(fam.moves.length).toBeGreaterThan(0);
    expect(fam.moves.every((m) => m.oldData === undefined && m.roomMayBeSmaller === undefined)).toBe(true);
    expect(fam.oldAccounts).toEqual([]);
  });

  it('flags room on a fresh account\'s harvest when the same member has an old account', () => {
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [sec('X', 2000), sec('Y', 1000)],
      txns: [tb('a', 'X', '2023-01-01', 500, 1000, 'Zerodha'), tb('a', 'X', '2026-11-10', 1, 1000, 'Zerodha'), tb('a', 'Y', '2024-01-01', 10, 1000, 'Angel One'), tb('a', 'Y', OLD, 10, 1000, 'Angel One')],
    }, ASOF, R);
    const h = fam.moves.find((x) => x.kind === 'harvest_gain' && x.isin === 'X')!;
    expect(h.oldData).toBeUndefined();
    expect(h.roomMayBeSmaller).toBe(OLD);
  });

  it('gift: recipient\'s old account flags room, giver\'s fresh account sets no oldData', () => {
    const fam = computeFamily({
      members: [person('a', 'self'), person('p', 'parent', { age: 64 })],
      securities: [sec('X', 2000), sec('Z', 1000)],
      txns: [tb('a', 'X', '2020-01-01', 1000, 1000, 'Zerodha'), tb('a', 'X', '2026-11-10', 1, 1000, 'Zerodha'), tb('p', 'Z', '2024-01-01', 10, 1000, 'Angel One'), tb('p', 'Z', OLD, 10, 1000, 'Angel One')],
    }, ASOF, R);
    const g = fam.moves.find((x) => x.kind === 'gift')!;
    expect(g.roomMayBeSmaller).toBe(OLD);
    expect(g.oldData).toBeUndefined();
  });

  it('ids and sizes do not change', () => {
    const run = (extra: string) => computeFamily({
      members: [person('a', 'self')], securities: [sec('X', 2000), sec('Y', 1000)],
      txns: [tb('a', 'X', '2023-01-01', 500, 1000, 'Zerodha'), tb('a', 'Y', extra, 1, 1000, 'Zerodha')],
    }, ASOF, R);
    const old = run(OLD).moves.find((x) => x.kind === 'harvest_gain')!;
    const fresh = run('2026-11-10').moves.find((x) => x.kind === 'harvest_gain')!;
    expect(old.oldData).toBe(OLD);
    expect(fresh.oldData).toBeUndefined();
    expect([old.id, old.qty, old.kind === 'harvest_gain' && old.gain]).toEqual([fresh.id, fresh.qty, fresh.kind === 'harvest_gain' && fresh.gain]);
  });

  it('accounts with no dated evidence get no marks', () => {
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [sec('X', 2000)],
      txns: [{ ...buy('a', 'X', '2023-01-01', 500, 1000), account: 'Zerodha' }],
    }, ASOF, R);
    expect(fam.moves.length).toBeGreaterThan(0);
    expect(fam.moves.every((m) => m.oldData === undefined && m.roomMayBeSmaller === undefined)).toBe(true);
    expect(fam.oldAccounts).toEqual([]);
  });

  it('fund-statement trades count: an old fund-CAS-only folio marks its harvest', () => {
    const cas = (date: string): Txn => ({ ...buy('a', 'X', date, 250, 1000), source: 'Mutual fund CAS (CAMS / KFintech)', account: 'Folio 123/45' });
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [sec('X', 2000)],
      txns: [cas('2023-01-01'), cas(OLD)],
    }, ASOF, R);
    const h = fam.moves.find((x) => x.kind === 'harvest_gain' && x.account === 'Folio 123/45')!;
    expect(h).toBeDefined();
    expect(h.oldData).toBe(OLD);
    expect(h.roomMayBeSmaller).toBe(OLD);
    expect(fam.oldAccounts).toEqual([{ memberId: 'a', account: 'Folio 123/45', newest: OLD }]);
  });

  it('a fresh holdings file clears oldData but not roomMayBeSmaller: it dates the units, not gains booked since', () => {
    const pos = (isin: string, units: number): HeldPosition => ({ memberId: 'a', isin, account: 'Zerodha', qty: q(units), asOf: ASOF, source: 'Zerodha holdings', canTrim: true });
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [sec('X', 2000), sec('Y', 1000)],
      txns: [tb('a', 'X', '2023-01-01', 500, 1000, 'Zerodha'), tb('a', 'Y', OLD, 10, 1000, 'Zerodha')],
      positions: [pos('X', 500), pos('Y', 10)],
    }, ASOF, R);
    const h = fam.moves.find((x) => x.kind === 'harvest_gain' && x.isin === 'X')!;
    expect(h).toBeDefined();
    expect(h.oldData).toBeUndefined();
    expect(h.roomMayBeSmaller).toBe(OLD);
    expect(fam.oldAccounts).toEqual([]);
    expect(fam.oldRoom).toEqual([{ memberId: 'a', since: OLD }]);
  });

  it('a switch to direct outside the room on an old account gets oldData, never roomMayBeSmaller', () => {
    const reg: Security = { isin: 'INFREG', name: 'Reg Fund - Regular Plan - Growth', taxType: 'equity', listed: false, category: 'Equity Scheme - Large Cap Fund', plan: 'regular', price: rs(180) };
    const fill: Security = { isin: 'FILL', name: 'Fill', taxType: 'equity', listed: false };
    const cas = (isin: string, date: string, units: number, priceRs: number): Txn => ({ ...buy('a', isin, date, units, priceRs), source: 'Mutual fund CAS (CAMS / KFintech)', account: 'Folio 9' });
    // A big gain booked this year leaves no room, so the switch books none of its gain tax-free.
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [reg, fill],
      txns: [cas('INFREG', '2023-01-01', 1000, 100), cas('FILL', '2020-01-01', 100, 100),
        { id: 'sFILL', memberId: 'a', isin: 'FILL', date: '2026-05-01', side: 'sell', qty: q(100), amount: rs(100 * 5000), source: 'Mutual fund CAS (CAMS / KFintech)', account: 'Folio 9' }],
    }, ASOF, R);
    const sw = fam.moves.find((x) => x.kind === 'switch_direct')!;
    expect(sw).toBeDefined();
    expect(sw.kind === 'switch_direct' && sw.taxFreeGain).toBe(0);
    expect(sw.oldData).toBe('2026-05-01');
    expect(sw.roomMayBeSmaller).toBeUndefined();
    expect(fam.oldRoom).toEqual([]);
  });

  it('a dated move with no room left on an old account gets no marks', () => {
    const sold: Txn = { id: 's1', memberId: 'a', isin: 'X', date: '2026-06-01', side: 'sell', qty: q(125), amount: rs(125 * 2000), source: 'test' };
    const id = `${R.label}|harvest_gain|a|X|Zerodha`;
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [sec('X', 2000)],
      txns: [tb('a', 'X', '2023-01-01', 500, 1000, 'Zerodha'), tb('a', 'X', OLD, 1, 1000, 'Zerodha'), { ...sold, account: 'Zerodha' }],
      datedMoves: [{ moveId: id, date: '2026-12-04' }],
    }, ASOF, R);
    const m = fam.moves.find((x) => x.id === id)!;
    expect(m).toMatchObject({ noRoom: true });
    expect(m.oldData).toBeUndefined();
    expect(m.roomMayBeSmaller).toBeUndefined();
    expect(fam.oldRoom).toEqual([]);
  });

  it('a fresh tradebook of the last month alone still marks the room: a sale earlier this year may be in no file (#48)', () => {
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [sec('X', 2000)],
      // Units from an earlier file of another kind; the only tradebook covers November.
      txns: [{ ...buy('a', 'X', '2023-01-01', 500, 1000), account: 'Zerodha' }, tb('a', 'X', '2026-11-01', 1, 1000, 'Zerodha'), tb('a', 'X', '2026-11-20', 1, 1000, 'Zerodha')],
    }, '2026-11-25', R);
    const h = fam.moves.find((x) => x.kind === 'harvest_gain')!;
    expect(h).toBeDefined();
    expect(h.oldData).toBeUndefined();
    expect(h.roomMayBeSmaller).toBe('2026-03-31');
  });

  it('fresh tradebook account plus old holdings-only account: the room is marked from the holdings date', () => {
    const pos: HeldPosition = { memberId: 'a', isin: 'Y', account: 'Zerodha', qty: q(10), asOf: OLD, source: 'Zerodha holdings', canTrim: true };
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [sec('X', 2000), sec('Y', 1000)],
      txns: [tb('a', 'X', '2023-01-01', 500, 1000, 'Angel One'), tb('a', 'X', '2026-11-20', 1, 1000, 'Angel One')],
      positions: [pos],
    }, '2026-11-25', R);
    const h = fam.moves.find((x) => x.kind === 'harvest_gain' && x.account === 'Angel One')!;
    expect(h).toBeDefined();
    expect(h.oldData).toBeUndefined();
    expect(h.roomMayBeSmaller).toBe(OLD);
    expect(fam.oldRoom).toEqual([{ memberId: 'a', since: OLD }]);
  });
});

describe('small loss moves count together against the cutoff (#147)', () => {
  const sec = (isin: string, price: number): Security => ({ isin, name: isin, taxType: 'equity', listed: true, price: rs(price) });
  const sell = (isin: string, date: string, units: number, priceRs: number): Txn =>
    ({ id: `s${++seq}`, memberId: 'a', isin, date, side: 'sell', qty: q(units), amount: rs(units * priceRs), source: 'test' });
  // ₹`stGain` of short-term gain booked on W this year, and two losers bought at ₹1,000 now at ₹580: −₹420 a share.
  const family = (stGain: number, losers: string[]) => computeFamily({
    members: [person('a', 'self')],
    securities: [sec('W', 100), ...losers.map((l) => sec(l, 580))],
    txns: [
      buy('a', 'W', '2026-05-01', stGain / 50, 50), sell('W', '2026-08-01', stGain / 50, 100),
      ...losers.map((l) => buy('a', l, '2026-06-01', 10, 1000)),
    ],
  }, ASOF, R);
  const losses = (fam: ReturnType<typeof computeFamily>) => fam.moves.filter((m) => m.kind === 'harvest_loss') as Array<Extract<ReturnType<typeof computeFamily>['moves'][number], { kind: 'harvest_loss' }>>;

  it('keeps two losses that each fall under ₹1,000 net but clear it together', () => {
    // ₹40,000 of short-term gain booked. A and B each book −₹4,200. Tax on the gain left, each rounded to the rupee:
    // 40,000 × 20.8% = ₹8,320, 35,800 × 20.8% = ₹7,446, 31,600 × 20.8% = ₹6,573, so A saves ₹874 and B ₹873. Less a
    // round trip on ₹5,800 (about ₹30), about ₹845 net each: under the cutoff alone, about ₹1,690 together.
    const l = losses(family(40_000, ['A', 'B']));
    expect(l.map((m) => m.isin)).toEqual(['A', 'B']);
    for (const [i, m] of l.entries()) {
      const saved = [rs(874), rs(873)][i]!;
      expect(m).toMatchObject({ loss: rs(4_200), qty: q(10), value: rs(5_800), term: 'st', taxAvoided: saved });
      expect(m.costs).toBe(roundTripCost({ listed: true }, rs(5_800), R));
      expect(m.saving).toBe(saved - m.costs);
      expect(m.saving).toBeLessThan(rs(1_000));
    }
    expect(l.reduce((a, m) => a + m.saving, 0)).toBeGreaterThanOrEqual(rs(1_000));
  });

  it('still drops one small loss on its own', () => {
    expect(losses(family(40_000, ['A']))).toHaveLength(0);
  });

  it('never offsets more gain than is booked: the second loss takes only what is left', () => {
    // ₹6,000 booked: ₹1,248 tax. A offsets ₹4,200, leaving 1,800 × 20.8% = ₹374.40, rounded ₹374, so A saves ₹874.
    // B has ₹1,800 left to offset: ceil(10 × 1,800 / 4,200) = 5 shares, saving the last ₹374. Together about ₹1,190 net after costs.
    const l = losses(family(6_000, ['A', 'B']));
    expect(l.map((m) => [m.isin, m.loss, m.qty, m.taxAvoided])).toEqual([['A', rs(4_200), q(10), rs(874)], ['B', rs(1_800), q(5), rs(374)]]);
    expect(l.reduce((a, m) => a + m.loss, 0)).toBe(rs(6_000));
    expect(l.reduce((a, m) => a + m.saving, 0)).toBeGreaterThanOrEqual(rs(1_000));
  });

  it('a loss that saves less than it costs is never carried by the others', () => {
    // ₹9,400 booked. A and B offset ₹4,200 each. C (10 shares bought at ₹10,000, now ₹9,900) offsets the last ₹1,000:
    // ₹208 less tax, but a round trip on ₹99,000 costs about ₹235, so C loses money and is left out. A and B still clear
    // the cutoff together.
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [sec('W', 100), sec('A', 580), sec('B', 580), sec('C', 9_900)],
      txns: [
        buy('a', 'W', '2026-05-01', 188, 50), sell('W', '2026-08-01', 188, 100),
        buy('a', 'A', '2026-06-01', 10, 1000), buy('a', 'B', '2026-06-01', 10, 1000), buy('a', 'C', '2026-06-01', 10, 10_000),
      ],
    }, ASOF, R);
    expect(roundTripCost({ listed: true }, rs(99_000), R)).toBeGreaterThan(rs(208));
    const l = losses(fam);
    expect(l.map((m) => m.isin)).toEqual(['A', 'B']);
    expect(l.every((m) => m.saving > 0)).toBe(true);
  });

  it('a loss that is dropped gives its share of the tax due back to the next one', () => {
    // ₹8,400 booked. C (₹99,000 held, so it comes first) would offset ₹1,000 but loses money and is dropped; its ₹1,000
    // goes back, so A and B still offset ₹4,200 each. Without the give-back B would get only ₹3,200. Tax rounded to the rupee:
    // 8,400 × 20.8% = ₹1,747 (1,747.20), 4,200 × 20.8% = ₹874 (873.60), then nil: A saves ₹873. B saves ₹874 on top of
    // A but ₹873 alone, and claims the lower.
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [sec('W', 100), sec('A', 580), sec('B', 580), sec('C', 9_900)],
      txns: [
        buy('a', 'W', '2026-05-01', 168, 50), sell('W', '2026-08-01', 168, 100),
        buy('a', 'C', '2026-06-01', 10, 10_000), buy('a', 'A', '2026-06-01', 10, 1000), buy('a', 'B', '2026-06-01', 10, 1000),
      ],
    }, ASOF, R);
    expect(losses(fam).map((m) => [m.isin, m.loss, m.taxAvoided])).toEqual([['A', rs(4_200), rs(873)], ['B', rs(4_200), rs(873)]]);
  });

  it('a dated loss still counts toward the cutoff for the undated one', () => {
    // A and B each save about ₹845. Once the family picks a day for A, B must not drop out.
    const ids = losses(family(40_000, ['A', 'B']));
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [sec('W', 100), sec('A', 580), sec('B', 580)],
      txns: [buy('a', 'W', '2026-05-01', 800, 50), sell('W', '2026-08-01', 800, 100), buy('a', 'A', '2026-06-01', 10, 1000), buy('a', 'B', '2026-06-01', 10, 1000)],
      datedMoves: [{ moveId: ids[0]!.id, date: '2026-12-10' }],
    }, ASOF, R);
    expect(losses(fam).map((m) => m.isin)).toEqual(['A', 'B']);
  });

  it('a loss move done this year still counts toward the cutoff for the next one', () => {
    // A was sold this year (₹4,200 loss booked) and recorded as done, saving ₹845. B alone saves about ₹845 too.
    const [a] = losses(family(40_000, ['A', 'B']));
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [sec('W', 100), sec('A', 580), sec('B', 580)],
      txns: [
        buy('a', 'W', '2026-05-01', 800, 50), sell('W', '2026-08-01', 800, 100),
        buy('a', 'A', '2026-06-01', 10, 1000), sell('A', '2026-11-01', 10, 580), buy('a', 'B', '2026-06-01', 10, 1000),
      ],
      recommendations: [{ moveId: a!.id, at: 't1', event: 'detected_done', move: a! }],
    }, ASOF, R);
    expect(losses(fam).map((m) => [m.isin, m.loss])).toEqual([['B', rs(4_200)]]);
  });

  it('a loss marked done but still in the plan is not counted twice', () => {
    // A alone saves about ₹845. Marked done by hand (no sale yet), it stays in the plan and must not count itself again.
    const [a] = losses(family(40_000, ['A', 'B']));
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [sec('W', 100), sec('A', 580)],
      txns: [buy('a', 'W', '2026-05-01', 800, 50), sell('W', '2026-08-01', 800, 100), buy('a', 'A', '2026-06-01', 10, 1000)],
      recommendations: [{ moveId: a!.id, at: 't1', event: 'done', move: a! }],
    }, ASOF, R);
    expect(losses(fam)).toHaveLength(0);
  });
});

describe('wait cards name the room left for the gain (#149)', () => {
  const sec = (isin: string, price: number, over: Partial<Security> = {}): Security => ({ isin, name: isin, taxType: 'equity', listed: true, price: rs(price), ...over });
  const waitOf = (fam: ReturnType<typeof computeFamily>, isin: string) => fam.moves.find((x) => x.kind === 'wait' && x.isin === isin) as Extract<ReturnType<typeof computeFamily>['moves'][number], { kind: 'wait' }>;

  it('a wait that turns long-term before 31 Mar carries the room it could use', () => {
    // No long-term gains to harvest, so the whole ₹1,25,000 room is left; the ₹50,000 gain fits in it.
    const fam = computeFamily({ members: [person('a', 'self')], securities: [sec('H', 1500)], txns: [buy('a', 'H', '2025-12-06', 100, 1000)] }, ASOF, R);
    const w = waitOf(fam, 'H');
    expect(w).toMatchObject({ until: '2026-12-07', gain: rs(50_000), harvestRoom: rs(50_000), harvestQty: q(100) });
    expect(w.reasons).toContain("After 7 Dec 2026 this gain can be made tax-free inside a's room before 31 March, by selling and buying back");
    expect(w.saving).toBe(rs(3_900)); // unchanged: 50,000 × (20% − 12.5%) × 1.04
  });

  it("shares out the room left after the plan's own moves by date, earliest first", () => {
    // X: ₹75,000 long-term gain harvested now, leaving ₹50,000 of room.
    // H1 turns long-term 7 Dec with a ₹40,000 gain: it gets ₹40,000. H2 turns long-term 11 Jan with ₹300 a share of gain:
    // ₹10,000 is left, which is 33 whole shares, so ₹9,900.
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [sec('X', 1750), sec('H2', 1300), sec('H1', 1400)],
      txns: [buy('a', 'X', '2023-01-01', 100, 1000), buy('a', 'H2', '2026-01-10', 100, 1000), buy('a', 'H1', '2025-12-06', 100, 1000)],
    }, ASOF, R);
    expect(fam.moves.find((x) => x.kind === 'harvest_gain')).toMatchObject({ isin: 'X', gain: rs(75_000) });
    expect(fam.members[0]!.roomAfterPlan).toBe(rs(50_000));
    expect(waitOf(fam, 'H1')).toMatchObject({ until: '2026-12-07', gain: rs(40_000), harvestRoom: rs(40_000) });
    expect(waitOf(fam, 'H2')).toMatchObject({ until: '2027-01-11', gain: rs(30_000), harvestRoom: rs(9_900), harvestQty: q(33) });
    expect(waitOf(fam, 'H2').reasons).toContain("After 11 Jan 2027, ₹9,900 of this gain can be made tax-free inside a's room before 31 March, by selling and buying back");
  });

  it('says nothing about room when none is left, the lot turns long-term after 31 Mar, or the money is needed soon', () => {
    const noRoom = computeFamily({
      members: [person('a', 'self')], securities: [sec('X', 2000), sec('H', 1500)],
      txns: [buy('a', 'X', '2023-01-01', 200, 1000), buy('a', 'H', '2025-12-06', 100, 1000)], // 125 of X's shares fill the room
    }, ASOF, R);
    expect(noRoom.members[0]!.roomAfterPlan).toBe(0);
    expect(waitOf(noRoom, 'H')).toBeDefined();
    expect(waitOf(noRoom, 'H')).not.toHaveProperty('harvestRoom');

    const late = computeFamily({ members: [person('a', 'self')], securities: [sec('H', 1500)], txns: [buy('a', 'H', '2026-04-05', 100, 1000)] }, '2027-02-01', R);
    expect(waitOf(late, 'H')).toMatchObject({ until: '2027-04-06' });
    expect(waitOf(late, 'H')).not.toHaveProperty('harvestRoom');

    const soon = computeFamily({ members: [person('a', 'self')], securities: [sec('H', 1500)], txns: [buy('a', 'H', '2025-12-06', 100, 1000)], needSoon: { 'a|H': true } }, ASOF, R);
    expect(waitOf(soon, 'H')).not.toHaveProperty('harvestRoom');
  });

  it('a lot at the broker\'s average cost uses the room with the cushion', () => {
    // ₹60,000 of room left after X's ₹65,000 harvest; H's ₹500-a-share gain counts 1.1 times: 60,000 / 550 = 109 shares, ₹54,500.
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [sec('X', 1650), sec('H', 1500)],
      txns: [buy('a', 'X', '2023-01-01', 100, 1000), { ...buy('a', 'H', '2025-12-06', 200, 1000), approx: true }],
    }, ASOF, R);
    expect(fam.members[0]!.roomAfterPlan).toBe(rs(60_000));
    expect(waitOf(fam, 'H')).toMatchObject({ gain: rs(1_00_000), harvestRoom: rs(54_500) });
  });

  it('a switch to direct that is waiting to turn long-term claims its room first when its date is earlier', () => {
    // The regular fund F turns long-term on 21 Nov with a ₹1,00,000 gain: it then switches inside the room, claiming its
    // gain with the 10% cushion (₹1,10,000), since its lots may be at the broker's average cost. ₹15,000 is left for H
    // (₹500 a share): 30 shares, ₹15,000.
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [sec('F', 200, { listed: false, plan: 'regular', category: 'Equity Scheme - Flexi Cap Fund' }), sec('H', 1500)],
      txns: [buy('a', 'F', '2025-11-20', 1000, 100), buy('a', 'H', '2025-12-06', 200, 1000)],
    }, ASOF, R);
    expect(fam.moves.find((x) => x.kind === 'switch_direct')).toMatchObject({ when: 'wait', until: '2026-11-21', gain: rs(1_00_000) });
    expect(waitOf(fam, 'H')).toMatchObject({ until: '2026-12-07', gain: rs(1_00_000), harvestRoom: rs(15_000), harvestQty: q(30) });
  });

  it('promises no room on old data', () => {
    const fam = computeFamily({
      members: [person('a', 'self')], securities: [sec('H', 1500)],
      txns: [{ ...buy('a', 'H', '2025-12-06', 100, 1000), source: 'Trade history (Zerodha)', account: 'Zerodha' }],
    }, '2026-11-20', R);
    const w = waitOf(fam, 'H');
    expect(w.oldData).toBeDefined();
    expect(w).not.toHaveProperty('harvestRoom');
  });
});

describe('a long-term loss left over this year (#188)', () => {
  // Made-up: long-term gains ₹40,000 and losses ₹60,000 booked this year, so ₹20,000 carries forward. A later long-term
  // gain must absorb it before the ₹1.25 L exemption: ₹1,45,000 can be booked with no tax (founder, 6 Dec 2026).
  const sellOf = (id: string, isin: string, date: string, units: number, priceRs: number): Txn => ({
    id, memberId: 'a', isin, date, side: 'sell', qty: q(units), amount: rs(units * priceRs), source: 'test',
  });
  const secs: Security[] = [
    { isin: 'X', name: 'X Ltd', taxType: 'equity', listed: true, price: rs(2000) },
    { isin: 'G', name: 'G Ltd', taxType: 'equity', listed: true, price: rs(140) },
    { isin: 'L', name: 'L Ltd', taxType: 'equity', listed: true, price: rs(40) },
  ];
  const booked = (extra: Txn[]) => [
    buy('a', 'X', '2023-01-01', 500, 1000), // ₹1,000 gain a share
    buy('a', 'G', '2022-01-01', 1000, 100), sellOf('sg', 'G', '2026-06-01', 1000, 140), // LT +₹40,000
    ...extra,
  ];

  it('counts the leftover long-term loss as room and names it on the card', () => {
    const fam = computeFamily({
      members: [person('a', 'self')], securities: secs,
      txns: booked([buy('a', 'L', '2022-01-01', 1000, 100), sellOf('sl', 'L', '2026-07-01', 1000, 40)]), // LT −₹60,000
    }, ASOF, R);
    expect(fam.members[0]!.plan.lossCarriedForward.lt).toBe(rs(20_000));
    const m = fam.moves.find((x) => x.kind === 'harvest_gain')!;
    expect(m).toMatchObject({ isin: 'X', qty: q(145), gain: rs(1_45_000) });
    expect(m.reasons[0]).toBe("Uses ₹20,000 of a's long-term loss carried forward and ₹1,25,000 of a's ₹1,25,000 tax-free room for this year, which lapses on 31 March");
    // Booked, the move leaves no loss to carry forward and no tax.
    expect(simulateSale(fam, 'a', 'X', q(145), ASOF, R).extraTax).toBe(0);
    const row = { memberId: 'a', isin: 'X', account: '', buyDate: '2023-01-01', sellDate: ASOF, qty: q(145), proceeds: rs(2_90_000), cost: rs(1_45_000), gain: rs(1_45_000), term: 'lt' as const, taxType: 'equity' as const };
    const after = summariseYear(fam.members[0]!.member, [...fam.booked, row], R);
    expect(after.lossCarriedForward.lt).toBe(0);
    expect(after.exemptionUsed).toBe(rs(1_25_000));
  });

  it('a gift to a member with a leftover long-term loss uses it first and says so', () => {
    const lossOfP = [buy('p', 'L', '2022-01-01', 1000, 100), { ...sellOf('sl', 'L', '2026-07-01', 1000, 80), memberId: 'p' }]; // LT −₹20,000
    const fam = computeFamily({
      members: [person('a', 'self', { income: undefined }), person('p', 'parent')], securities: secs,
      txns: [buy('a', 'X', '2023-01-01', 500, 1000), ...lossOfP],
    }, ASOF, R);
    const gift = fam.moves.find((x) => x.kind === 'gift')!;
    expect(gift).toMatchObject({ fromId: 'a', toId: 'p', qty: q(145), gain: rs(1_45_000) });
    expect(gift.reasons).toContain("Uses ₹20,000 of p's long-term loss carried forward and ₹1,25,000 of p's ₹1,25,000 tax-free room for this year, which lapses on 31 March");
  });

  it('a leftover short-term loss is not room: the card says it will be used up', () => {
    const fam = computeFamily({
      members: [person('a', 'self')], securities: secs,
      txns: booked([buy('a', 'L', '2026-05-01', 1000, 100), sellOf('sl', 'L', '2026-07-01', 1000, 30)]), // ST −₹70,000
    }, ASOF, R);
    expect(fam.members[0]!.plan.lossCarriedForward).toEqual({ st: rs(30_000), lt: 0 });
    const m = fam.moves.find((x) => x.kind === 'harvest_gain')!;
    expect(m).toMatchObject({ isin: 'X', qty: q(125), gain: rs(1_25_000) });
    expect(m.reasons).toContain("Also uses up ₹30,000 of a's short-term loss carried forward: by law it is set off against this gain first");
  });
});

describe('a harvest that uses a loss carried forward saves only what uses the exemption (#222)', () => {
  // Made-up: ₹20 L income, 1,000 shares bought at ₹1,000 in 2023, now ₹2,000, and ₹5,00,000 of long-term loss brought
  // forward. A ₹6,25,000 harvest is the right size, but kept, the loss would cut a later long-term gain just the same:
  // only the ₹1,25,000 inside the exemption saves tax, ₹1,25,000 × 13% = ₹16,250 (hand-checked).
  const secs: Security[] = [{ isin: 'X', name: 'X Ltd', taxType: 'equity', listed: true, price: rs(2000) }];
  const fam = (lt: number) => computeFamily({
    members: [person('a', 'self', { carriedLoss: { st: 0, lt: rs(lt) } })], securities: secs, txns: [buy('a', 'X', '2023-01-01', 1000, 1000)],
  }, ASOF, R);

  it('₹5 L brought forward: ₹16,250 less tax later, and the card says the loss part saves nothing', () => {
    const m = fam(5_00_000).moves.find((x) => x.kind === 'harvest_gain')!;
    expect(m).toMatchObject({ qty: q(625), gain: rs(6_25_000), taxAvoided: rs(16_250) });
    expect(m.saving).toBe(rs(16_250) - m.costs);
    expect(m.reasons).toContain('Selling and buying back the next day resets the cost, so ₹16,250 less tax when sold later');
    expect(m.reasons).toContain('The ₹5,00,000 that uses the long-term loss carried forward saves no tax later: kept, the loss would have cut a later gain just the same');
  });

  it('₹20,000 brought forward (the #188 example): ₹16,250, not ₹18,850', () => {
    const m = fam(20_000).moves.find((x) => x.kind === 'harvest_gain')!;
    expect(m).toMatchObject({ gain: rs(1_45_000), taxAvoided: rs(16_250) });
  });
});

describe('a harvest that uses up a short-term loss carried forward counts what that loss could have saved (#222 review)', () => {
  // Made-up: ₹20 L income, the same holding, and a short-term loss brought forward. Kept, that loss could cut a later
  // short-term gain taxed at 20% + cess, so using it up now costs 20.8% of it.
  const secs: Security[] = [{ isin: 'X', name: 'X Ltd', taxType: 'equity', listed: true, price: rs(2000) }];
  const fam = (st: number) => computeFamily({
    members: [person('a', 'self', { income: [{ kind: 'salary', amount: rs(20_00_000), from: 'manual' }], carriedLoss: { st: rs(st), lt: 0 } })], securities: secs, txns: [buy('a', 'X', '2023-01-01', 1000, 1000)],
  }, ASOF, R);

  it('₹1,00,000 brought forward: a ₹1,25,000 harvest saves ₹16,250 later but uses up ₹20,800 of loss value, so none is suggested', () => {
    expect(fam(1_00_000).moves.filter((x) => x.kind === 'harvest_gain' && !x.noRoom)).toHaveLength(0);
  });

  it('₹10,000 brought forward: ₹16,250 − ₹2,080 = ₹14,170, and the room line counts only the exemption used', () => {
    const m = fam(10_000).moves.find((x) => x.kind === 'harvest_gain')!;
    expect(m).toMatchObject({ gain: rs(1_25_000), taxAvoided: rs(14_170) });
    expect(m.reasons.some((r) => r.startsWith("Uses ₹1,15,000 of a's ₹1,25,000 tax-free room"))).toBe(true);
  });
});

describe('one account under labels typed differently (#84)', () => {
  // Made-up: "Angel One" holds a guessed 40 and a dated 30; a second tradebook labels the same account "angel one" (a
  // dated 30). First in, first out across the real account sells the guessed units first, so no move is safe.
  const tx = (account: string, date: string, units: number, estimated = false): Txn => ({ ...buy('a', 'X', date, units, 1000), account, ...(estimated ? { estimated: true } : {}) });
  const state = (labels: [string, string]) => ({
    members: [person('a', 'self')],
    securities: [{ isin: 'X', name: 'X Ltd', taxType: 'equity' as const, listed: true, price: rs(3000) }],
    txns: [tx(labels[0], '2022-06-01', 40, true), tx(labels[0], '2023-01-10', 30), tx(labels[1], '2024-01-10', 30)],
  });

  it('keeps one queue, so the guessed lot ahead blocks every move', () => {
    const fam = computeFamily(state(['Angel One', 'angel one ']), ASOF, R);
    expect([...fam.ledger.lots.keys()].filter((k) => k.startsWith('a|X|'))).toEqual(['a|X|Angel One']);
    expect(fam.moves.filter((m) => m.kind === 'harvest_gain')).toHaveLength(0);
  });

  it('older trades imported later under another spelling keep the label, so move ids and picked days stay', () => {
    const fam = computeFamily({ ...state(['Angel One', 'Angel One']), txns: [tx('Angel One', '2023-01-10', 30), tx('angel one', '2021-01-10', 30)] }, ASOF, R);
    expect([...fam.ledger.lots.keys()].filter((k) => k.startsWith('a|X|'))).toEqual(['a|X|Angel One']);
  });

  it('two real accounts still keep two queues', () => {
    const fam = computeFamily(state(['Angel One', 'Zerodha']), ASOF, R);
    expect(fam.moves.filter((m) => m.kind === 'harvest_gain').map((m) => m.account)).toEqual(['Zerodha']);
  });

  it('a same-day sell and buy-back under two spellings is squared off as intraday, as under one (#224)', () => {
    // Made-up: 10 bought in 2022; on 1 Sep 2026, 5 sold as "Angel One" and 5 bought back as "angel one".
    const t = (account: string, date: string, side: 'buy' | 'sell', units: number, price: number): Txn =>
      ({ id: `${account}${date}${side}`, memberId: 'a', isin: 'X', date, side, qty: units * QTY_SCALE, amount: rs(units * price), source: 't', account });
    const run = (second: string) => computeFamily({
      members: [person('a', 'self')],
      securities: [{ isin: 'X', name: 'X Ltd', taxType: 'equity' as const, listed: true, price: rs(300) }],
      txns: [t('Angel One', '2022-01-10', 'buy', 10, 100), t('Angel One', '2026-09-01', 'sell', 5, 200), t(second, '2026-09-01', 'buy', 5, 200)],
    }, ASOF, R).ledger;
    const one = run('Angel One'), two = run('angel one');
    expect(two.intraday).toEqual(one.intraday);
    expect(two.intraday).toEqual([expect.objectContaining({ account: 'Angel One', qty: 5 * QTY_SCALE })]);
    expect(two.realised).toEqual([]);
    expect(two.lots.get('a|X|Angel One')).toEqual(one.lots.get('a|X|Angel One'));
  });

  it('a spelling used only for intraday trades never names the delivery queue (#233)', () => {
    // Made-up: a same-day buy and sell of 5 as "ANGEL ONE" imported first, then a 2022 buy of 10 as "Angel One".
    const t = (account: string, date: string, side: 'buy' | 'sell', units: number, price: number): Txn =>
      ({ id: `${account}${date}${side}`, memberId: 'a', isin: 'X', date, side, qty: units * QTY_SCALE, amount: rs(units * price), source: 't', account });
    const ledger = computeFamily({
      members: [person('a', 'self')],
      securities: [{ isin: 'X', name: 'X Ltd', taxType: 'equity' as const, listed: true, price: rs(300) }],
      txns: [t('ANGEL ONE', '2026-09-01', 'buy', 5, 200), t('ANGEL ONE', '2026-09-01', 'sell', 5, 210), t('Angel One', '2022-01-10', 'buy', 10, 100)],
    }, ASOF, R).ledger;
    expect([...ledger.lots.keys()].filter((k) => k.startsWith('a|X|'))).toEqual(['a|X|Angel One']);
    expect(ledger.intraday.map((x) => x.account)).toEqual(['Angel One']);
  });

  it('a spelling whose same-day trade leaves units for the queue can still name it (#233)', () => {
    // Bought 8, sold 5 the same day as "ANGEL ONE": 3 units reach the queue, so its first spelling stays the label.
    const t = (account: string, date: string, side: 'buy' | 'sell', units: number, price: number): Txn =>
      ({ id: `${account}${date}${side}`, memberId: 'a', isin: 'X', date, side, qty: units * QTY_SCALE, amount: rs(units * price), source: 't', account });
    const ledger = computeFamily({
      members: [person('a', 'self')],
      securities: [{ isin: 'X', name: 'X Ltd', taxType: 'equity' as const, listed: true, price: rs(300) }],
      txns: [t('ANGEL ONE', '2026-09-01', 'buy', 8, 200), t('ANGEL ONE', '2026-09-01', 'sell', 5, 210), t('Angel One', '2022-01-10', 'buy', 10, 100)],
    }, ASOF, R).ledger;
    expect([...ledger.lots.keys()].filter((k) => k.startsWith('a|X|'))).toEqual(['a|X|ANGEL ONE']);
  });
});

describe('a Tax P&L matches its sales whatever the label case (#84 review)', () => {
  // Made-up: a long-term loss of ₹50,000 sold in "Zerodha"; the broker's P&L, labelled "zerodha", says the same.
  it('books no second correction', () => {
    const sale: Txn = { id: 's', memberId: 'a', isin: 'L', date: '2026-07-01', side: 'sell', qty: q(1000), amount: rs(50_000), source: 'test', account: 'Zerodha' };
    const fam = computeFamily({
      members: [person('a', 'self')],
      securities: [{ isin: 'L', name: 'L Ltd', taxType: 'equity', listed: true, price: rs(40) }],
      txns: [{ ...buy('a', 'L', '2022-01-01', 1000, 100), account: 'Zerodha' }, sale],
      brokerSummaries: [{ memberId: 'a', account: 'zerodha', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-10', equityShortTerm: null, equityLongTerm: rs(-50_000), mfShortTerm: null, mfLongTerm: null } }],
    } as unknown as Parameters<typeof computeFamily>[0], ASOF, R);
    expect(fam.brokerAdjustments).toEqual([]);
    expect(fam.members[0]!.year.lossCarriedForward.lt).toBe(rs(50_000));
  });
});
