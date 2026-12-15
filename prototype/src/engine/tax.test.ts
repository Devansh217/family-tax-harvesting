import { describe, expect, it } from 'vitest';
import { buildLedger } from './ledger';
import { FY_2026_27 as R } from './rules';
import { QTY_SCALE } from './types';
import { bestSetOff, compactRows, freeEquityLtRoom, lotTaxType, longTermMonthsFor, normalIncomeOf, setOff, summariseYear, taxForYear, type GainBuckets } from './tax';
import type { IncomeSource, Member, Realised, Security } from './types';

// Worked examples from docs/research/2026-11-15-family-financial-planning.md §4.2 and the archetypes note.
const rs = (n: number) => Math.round(n * 100);
const D = '2026-11-15';
const src = (kind: IncomeSource['kind']) => (rupees: number): IncomeSource => ({ kind, amount: rs(rupees), from: 'manual' });
const salary = src('salary'), pension = src('pension'), interest = src('interest');
const person = (over: Partial<Member> = {}): Member => ({ id: 'p', name: 'P', relation: 'self', age: 40, regime: 'new', type: 'person', ...over });
const b = (g: Partial<GainBuckets>): GainBuckets => ({ equitySt: 0, equityLt: 0, otherLt: 0, slab: 0, ...g });
const tax = (m: Member, g: Partial<GainBuckets>) => taxForYear(m, normalIncomeOf(m, R, D)!, b(g), R, D).tax;
const delta = (m: Member, g: Partial<GainBuckets>) => tax(m, g) - tax(m, {});
const real = (over: Partial<Realised>): Realised => ({
  memberId: 'p', isin: 'X', buyDate: '2024-01-01', sellDate: '2026-06-01', qty: 1, proceeds: 0, cost: 0, gain: 0, term: 'lt', taxType: 'equity', ...over,
});

describe('one tax function', () => {
  it('debt fund gain: 30% earner pays 31.2%, retired parent pays nil', () => {
    const son = person({ income: [salary(30_00_000)] }), mum = person({ age: 66, income: [pension(3_00_000)] });
    expect(delta(son, { slab: rs(70_000) })).toBe(rs(21_840));
    expect(delta(mum, { slab: rs(70_000) })).toBe(0);
  });

  it('no-income adult books ₹5.25 L LTCG at nil; 30% earner pays ₹52,000', () => {
    expect(delta(person({ income: [] }), { equityLt: rs(5_25_000) })).toBe(0);
    expect(delta(person({ income: [salary(30_00_000)] }), { equityLt: rs(5_25_000) })).toBe(rs(52_000));
  });

  it('the ₹12 L cliff', () => {
    const p = person({ income: [interest(11_00_000)] });
    expect(delta(p, { equityLt: rs(1_00_000) })).toBe(0);
    expect(tax(p, { equityLt: rs(2_00_000) })).toBe(rs(61_750));
  });

  it('marginal relief just above ₹12 L', () => {
    expect(tax(person({ income: [interest(12_10_000)] }), {})).toBe(rs(10_400));
  });

  // #49: s.156(3) caps the relief at the slab-rate tax, so it never cuts tax on special-rate gains.
  // Taxmann, "Rebate under Section 156" (4 Dec 2026), Singhania Students' Guide 75th ed. problem 228-P2.
  it('marginal relief never cuts tax on gains (#49)', () => {
    // Slab tax on 6.4 L is 12,000; 6.7 L STCG at 20% is 1,34,000; excess 1.1 L. Relief 36,000 uncapped, 12,000 capped.
    expect(tax(person({ income: [interest(6_40_000)] }), { equitySt: rs(6_70_000) })).toBe(rs(1_39_360));
    // Issue example: 2 L interest + 10.1 L LTCG. 10.1 L - 1.25 L exemption - 2 L basic gap = 6.85 L at 12.5% + cess.
    const p = person({ income: [interest(2_00_000)] });
    expect(tax(p, { equityLt: rs(10_10_000) })).toBe(rs(89_050));
    // Just under the line, 9.9 L: 6.65 L at 12.5% + cess. Tax no longer falls as income crosses ₹12 L.
    expect(tax(p, { equityLt: rs(9_90_000) })).toBe(rs(86_450));
  });

  it('senior with ₹9 L FD interest: nil new regime, ₹83,200 old', () => {
    expect(tax(person({ age: 65, income: [interest(9_00_000)] }), {})).toBe(0);
    expect(tax(person({ age: 65, regime: 'old', income: [interest(9_00_000)] }), {})).toBe(rs(83_200));
  });

  it('other long-term gains get no rebate', () => {
    expect(delta(person({ income: [interest(6_00_000)] }), { otherLt: rs(1_00_000) })).toBe(rs(13_000));
  });

  it('harvest room stops at the ₹12 L line (archetype A, Priya)', () => {
    const priya = person({ income: [salary(12_00_000)] }); // new regime; ₹11.25 L after standard deduction
    expect(freeEquityLtRoom(priya, normalIncomeOf(priya, R, D)!, b({}), R, D)).toBe(rs(75_000));
    expect(delta(priya, { equityLt: rs(1_00_000) })).toBe(rs(26_000)); // marginal relief: ₹25,000 + cess
    expect(freeEquityLtRoom(person({ income: [] }), 0, b({}), R, D)).toBe(rs(1_25_000) + rs(4_00_000));
  });
});

// #187: surcharge on income over ₹50 L (Finance Act 2025, First Schedule Part I): 10% over ₹50 L, 15% over ₹1 Cr,
// 25% over ₹2 Cr and 37% over ₹5 Cr of income other than special-rate gains (new regime capped at 25%), never more than
// 15% on tax from special-rate gains, with marginal relief at each edge. Figures worked by hand below.
describe('surcharge (#187)', () => {
  it('issue example: ₹60 L other income, ₹2 L short-term gain costs ₹45,760, not ₹41,600', () => {
    const p = person({ income: [interest(60_00_000)] });
    // 20% = 40,000; +10% surcharge = 44,000; +4% cess = 45,760.
    expect(delta(p, { equitySt: rs(2_00_000) })).toBe(rs(45_760));
    // Slab tax on 60 L: 3,00,000 to ₹24 L + 36 L at 30% = 13,80,000; +10% = 15,18,000; + gains 44,000; ×1.04.
    expect(tax(p, { equitySt: rs(2_00_000) })).toBe(rs(16_24_480));
  });

  it('marginal relief just over ₹50 L: ₹1 over never costs more than that ₹1', () => {
    // 50.1 L: slab tax 10,83,000 + 10% = 11,91,300. Tax on 50 L (10,80,000) + 10,000 over = 10,90,000 caps it; ×1.04.
    expect(tax(person({ income: [interest(50_10_000)] }), {})).toBe(rs(11_33_600));
    expect(tax(person({ income: [interest(50_00_000)] }), {})).toBe(rs(11_23_200)); // no surcharge at exactly ₹50 L
  });

  it('exempt long-term gains still count toward ₹50 L, so harvest room stops at the edge', () => {
    // 49 L income: slab tax 10,50,000. A ₹1.25 L exempt gain makes total 50.25 L: 10% surcharge capped by relief at
    // 25,000 (the income over ₹50 L), so 26,000 with cess. Room is only the ₹1 L that keeps total at ₹50 L.
    const p = person({ income: [interest(49_00_000)] });
    expect(delta(p, { equityLt: rs(1_25_000) })).toBe(rs(26_000));
    expect(freeEquityLtRoom(p, normalIncomeOf(p, R, D)!, b({}), R, D)).toBe(rs(1_00_000));
    const s = summariseYear(p, [], R);
    expect(s.room.free).toBe(rs(1_00_000));
  });

  it('over ₹2 Cr: 25% on slab tax, capped at 15% on tax from equity gains', () => {
    const p = person({ income: [interest(2_50_00_000)] });
    // ₹10 L short-term gain: 2,00,000 + 15% = 2,30,000 (not 25%: 2,50,000); ×1.04.
    expect(delta(p, { equitySt: rs(10_00_000) })).toBe(rs(2_39_200));
    // ₹11.25 L long-term: 10 L over the exemption at 12.5% = 1,25,000 + 15% = 1,43,750; ×1.04.
    expect(delta(p, { equityLt: rs(11_25_000) })).toBe(rs(1_49_500));
    // Slab tax on 2.5 Cr: 3,00,000 + 2.26 Cr at 30% = 70,80,000; +25% = 88,50,000; ×1.04.
    expect(tax(p, {})).toBe(rs(92_04_000));
  });

  it('gains alone never lift the rate past 15%: ₹1.5 Cr income + ₹1 Cr gains', () => {
    // Income other than gains is under ₹2 Cr, so the whole surcharge is 15%. Slab tax on 1.5 Cr: 3,00,000 + 1.26 Cr
    // at 30% = 40,80,000. STCG 1 Cr at 20% = 20,00,000. (60,80,000) × 1.15 × 1.04.
    expect(tax(person({ income: [interest(1_50_00_000)] }), { equitySt: rs(1_00_00_000) })).toBe(rs(72_71_680));
  });

  it('relief at ₹50 L takes the higher edge tax of cutting gains or slab income first (review of PR #192)', () => {
    // 8 L income + 43 L STCG = 51 L. Slab tax 20,000 + gains 8,60,000 = 8,80,000; +10% = 9,68,000.
    // Cut 1 L of gains: 20,000 + 8,40,000 + 1 L over = 9,60,000 (would give relief). Cut 1 L of income: 15,000 + 8,60,000
    // + 1 L = 9,75,000. The higher edge tax wins, so no relief: 9,68,000 × 1.04.
    expect(tax(person({ income: [interest(8_00_000)] }), { equitySt: rs(43_00_000) })).toBe(rs(10_06_720));
  });

  it('marginal relief at ₹1 Cr and ₹2 Cr', () => {
    // 1.01 Cr: slab tax 3,00,000 + 77 L at 30% = 26,10,000; +15% = 30,01,500. On 1 Cr: 25,80,000 + 10% = 28,38,000;
    // + 1 L over = 29,38,000 caps it; ×1.04.
    expect(tax(person({ income: [interest(1_01_00_000)] }), {})).toBe(rs(30_55_520));
    // 2.01 Cr: slab tax 56,10,000; +25% = 70,12,500. On 2 Cr: 55,80,000 + 15% = 64,17,000; + 1 L = 65,17,000; ×1.04.
    expect(tax(person({ income: [interest(2_01_00_000)] }), {})).toBe(rs(67_77_680));
  });

  it('old regime over ₹5 Cr pays 37%; the new regime stops at 25%', () => {
    // Old, 6 Cr: 12,500 + 1,00,000 + 5.9 Cr at 30% = 1,78,12,500; +37% = 2,44,03,125; ×1.04.
    expect(tax(person({ regime: 'old', income: [interest(6_00_00_000)] }), {})).toBe(rs(2_53_79_250));
    // New, 6 Cr: 3,00,000 + 5.76 Cr at 30% = 1,75,80,000; +25% = 2,19,75,000; ×1.04.
    expect(tax(person({ income: [interest(6_00_00_000)] }), {})).toBe(rs(2_28_54_000));
  });

  it('unknown income is read at a very high income, with the top surcharge on gains', () => {
    const s = summariseYear(person({ income: undefined }), [real({ term: 'st', gain: rs(1_00_000) })], R);
    expect(s.tax).toBe(rs(23_920)); // 20% + 15% surcharge + 4% cess
  });

  it('that is not the most it can be: just under ₹50 L a ₹2 L gain adds far more (#223)', () => {
    const shown = summariseYear(person({ income: undefined }), [real({ term: 'st', gain: rs(2_00_000) })], R).tax;
    expect(shown).toBe(rs(47_840));
    const at = (income: number) => tax(person({ income: [interest(income)] }), { equitySt: rs(2_00_000) }) - tax(person({ income: [interest(income)] }), {});
    expect(at(49_50_000)).toBe(rs(1_56_520));
    expect(at(49_50_000)).toBeGreaterThan(shown); // so the Member page names the lines and asks for the income
  });
});

describe('review: who gets the rebate', () => {
  it('only resident individuals get the ₹12 L rebate', () => {
    const ten = [interest(10_00_000)];
    expect(tax(person({ income: ten }), {})).toBe(0);
    expect(tax(person({ income: ten, resident: false }), {})).toBe(rs(41_600)); // ₹40,000 slab tax + cess, no rebate
    expect(tax(person({ income: ten, type: 'huf' }), {})).toBe(rs(41_600));
  });
  it('an HUF gets no age-based old-regime exemption', () => {
    expect(tax(person({ regime: 'old', age: 70, type: 'huf', income: [interest(3_00_000)] }), {})).toBe(rs(2_600)); // 5% of ₹50,000 + cess
  });
});

describe('income before tax', () => {
  it('applies the standard deduction once to salary and pension, rent at 70%, senior interest deduction old regime only', () => {
    expect(normalIncomeOf(person({ income: [salary(10_00_000), pension(1_00_000)] }), R, D)).toBe(rs(10_25_000));
    expect(normalIncomeOf(person({ income: [src('rent')(1_00_000)] }), R, D)).toBe(rs(70_000));
    expect(normalIncomeOf(person({ regime: 'old', age: 61, income: [interest(30_000)] }), R, D)).toBe(0);
    expect(normalIncomeOf(person({ regime: 'old', age: 61, income: [interest(3_00_000)], deductions: rs(1_50_000) }), R, D)).toBe(rs(1_00_000));
    expect(normalIncomeOf(person({ age: 61, income: [interest(3_00_000)], deductions: rs(1_50_000) }), R, D)).toBe(rs(3_00_000));
    expect(normalIncomeOf(person({ income: [salary(50_000)] }), R, D)).toBe(0);
    expect(normalIncomeOf(person({}), R, D)).toBeNull();
  });
});

describe('tax type per lot', () => {
  const debtFund: Security = { isin: 'INF1', name: 'Debt', taxType: 'slab', listed: false };
  it('debt lots bought before April 2023 are long-term other after 24 months', () => {
    expect(lotTaxType(debtFund, '2023-03-31', R)).toBe('other_lt');
    expect(lotTaxType(debtFund, '2023-04-01', R)).toBe('slab');
    expect(longTermMonthsFor('other_lt', false, R)).toBe(24);
    expect(longTermMonthsFor('other_lt', true, R)).toBe(12);
    expect(longTermMonthsFor('equity', false, R)).toBe(12);
    expect(longTermMonthsFor('slab', false, R)).toBeNull();
    expect(longTermMonthsFor('check', false, R)).toBe(12);
  });
  it('the ledger types and dates each lot: old debt lots long-term after 24 months, new ones always slab', () => {
    const t = (id: string, date: string, side: 'buy' | 'sell') => ({ id, memberId: 'p', isin: 'INF1', date, side, qty: QTY_SCALE, amount: rs(side === 'buy' ? 100 : 150), source: 't' });
    const l = buildLedger([t('1', '2023-03-01', 'buy'), t('2', '2024-01-01', 'buy'), t('3', '2026-06-01', 'sell'), t('4', '2026-06-02', 'sell')], [debtFund], R);
    expect(l.realised.map((x) => [x.taxType, x.term])).toEqual([['other_lt', 'lt'], ['slab', 'st']]);
  });
});

describe('set-off', () => {
  it('a short-term loss avoids long-term gains the exemption already covers', () => {
    // 30% earner; ₹1 L short-term equity loss; gains: ₹1 L equity LT (inside ₹1.25 L) and ₹1 L debt fund (slab).
    const p = person({ income: [salary(30_00_000)] });
    const realised = [
      real({ term: 'st', gain: rs(-1_00_000) }),
      real({ term: 'lt', gain: rs(1_00_000) }),
      real({ term: 'st', taxType: 'slab', gain: rs(1_00_000) }),
    ];
    const best = bestSetOff(realised, { st: 0, lt: 0 }, p, normalIncomeOf(p, R, D)!, R, D);
    expect(best.order.st[0]).toBe('slab');
    expect(taxForYear(p, normalIncomeOf(p, R, D)!, best.net, R, D).tax).toBe(tax(p, {}));
    const naive = setOff(realised, { st: 0, lt: 0 }, { st: ['equityLt', 'slab', 'equitySt', 'otherLt'], lt: ['otherLt', 'equityLt'] });
    expect(taxForYear(p, normalIncomeOf(p, R, D)!, naive.net, R, D).tax - tax(p, {})).toBe(rs(31_200));
  });

  it('long-term losses never touch short-term or slab gains; check gains are taxed as slab and reported', () => {
    const r = setOff([
      real({ term: 'lt', gain: rs(-50_000) }),
      real({ term: 'st', gain: rs(30_000) }),
      real({ term: 'st', taxType: 'check', gain: rs(20_000) }),
    ], { st: 0, lt: rs(10_000) }, { st: ['slab', 'equitySt', 'otherLt', 'equityLt'], lt: ['otherLt', 'equityLt'] });
    expect(r.net).toEqual(b({ equitySt: rs(30_000), slab: rs(20_000) }));
    expect(r.carryForward).toEqual({ st: 0, lt: rs(60_000) });
    expect(r.unchecked).toBe(rs(20_000));
  });

  it('unknown income: no bonus room, trading profit at the top rate (30% + 25% surcharge)', () => {
    const s = summariseYear(person({ income: undefined }), [], R, { speculative: rs(1_00_000), nonSpeculative: 0 });
    expect(s.bonus.total).toBe(0);
    expect(s.business).toMatchObject({ tax: rs(39_000), assumedTopSlab: true });
  });

  it('the set-off order is chosen with trading profit counted', () => {
    // At ₹0 income the loss would best go against equity; with ₹20 L intraday profit it must go against the 30% slab gain.
    const s = summariseYear(person({ income: [] }), [
      real({ term: 'st', taxType: 'slab', gain: rs(5_00_000) }),
      real({ term: 'st', gain: rs(5_00_000) }),
      real({ term: 'st', gain: rs(-5_00_000) }),
    ], R, { speculative: rs(20_00_000), nonSpeculative: 0 });
    expect(s.buckets).toEqual(b({ equitySt: rs(5_00_000) }));
    expect(s.tax).toBe(rs(1_04_000)); // 20% on ₹5 L, plus cess
  });

  it('names the basic exemption itself, not bonus plus income before deductions (#210)', () => {
    // Old regime, age 40, ₹2 L other income, ₹1 L deductions: ₹1 L taxable, so ₹1.5 L bonus of a ₹2.5 L exemption.
    const s = summariseYear(person({ regime: 'old', age: 40, deductions: rs(1_00_000), income: [{ kind: 'other', amount: rs(2_00_000), from: 'manual' }] }), [], R);
    expect(s.bonus.total).toBe(rs(1_50_000));
    expect(s.bonus.basic).toBe(rs(2_50_000));
  });

  it('the year summary caps free room at the ₹12 L line', () => {
    const s = summariseYear(person({ id: 'p', income: [salary(12_00_000)] }), [], R);
    expect(s.room.free + s.bonus.free).toBe(rs(75_000));
    expect(s.buckets).toEqual(b({}));
  });
});

// #193 (founder, 6 Dec 2026): income that doesn't say how near the ₹12 L or ₹50 L line it is gives no harvest room.
describe('room needs a known income', () => {
  const slab = (label: string, rupees: number): IncomeSource => ({ kind: 'other', amount: rs(rupees), from: 'band', band: label });

  it('why: a ₹1.25 L harvest at ₹49 L income costs ₹26,000', () => {
    // Slab tax ₹10,50,000. Harvest takes income to ₹50.25 L: 10% surcharge (₹1,05,000) relieved to the ₹25,000 over
    // the line; plus 4% cess = ₹26,000. The exempt gain still counts towards the surcharge line.
    expect(delta(person({ income: [interest(49_00_000)] }), { equityLt: rs(1_25_000) })).toBe(rs(26_000));
  });

  it('income not entered: no room, and the limit shows only what is used', () => {
    const none = summariseYear(person({ income: undefined }), [], R);
    expect(none.room).toEqual({ limit: 0, used: 0, free: 0, incomeNeeded: true });
    expect(none.bonus.free).toBe(0);
    const booked = summariseYear(person({ income: undefined }), [real({ gain: rs(50_000) })], R);
    expect(booked.room).toEqual({ limit: rs(50_000), used: rs(50_000), free: 0, incomeNeeded: true });
    expect(booked.tax).toBe(0);
  });

  it('the open top slab gives no room; a closed slab keeps it', () => {
    const top = summariseYear(person({ income: [slab('Above ₹24 L (30%)', 24_00_000)] }), [], R);
    expect(top.room).toMatchObject({ free: 0, incomeNeeded: true });
    const oldTop = summariseYear(person({ regime: 'old', income: [slab('Above ₹10 L (30%)', 10_00_000)] }), [], R);
    expect(oldTop.room).toMatchObject({ free: 0, incomeNeeded: true });
    // A label kept from the other regime (saved before #137) is still the open top slab.
    expect(summariseYear(person({ regime: 'old', income: [slab('Above ₹24 L (30%)', 24_00_000)] }), [], R).room).toMatchObject({ free: 0, incomeNeeded: true });
    expect(summariseYear(person({ income: [slab('Above ₹10 L (30%)', 10_00_000)] }), [], R).room).toMatchObject({ free: 0, incomeNeeded: true });
    // A closed slab saved at another age or regime is read at its upper end: still sized, not flagged.
    expect(summariseYear(person({ regime: 'old', age: 61, income: [slab('₹2.5–5 L (5%)', 5_00_000)] }), [], R).room.incomeNeeded).toBeUndefined();
    expect(summariseYear(person({ income: [slab('₹5–10 L (20%)', 10_00_000)] }), [], R).room.incomeNeeded).toBeUndefined();
        // ₹20–24 L is read at ₹24 L: ₹25.25 L with the harvest, under both lines, so the full ₹1,25,000.
    const closed = summariseYear(person({ income: [slab('₹20–24 L (25%)', 24_00_000)] }), [], R);
    expect(closed.room).toEqual({ limit: rs(1_25_000), used: 0, free: rs(1_25_000) });
  });
});

describe('the open top slab is read like an income not entered (#205)', () => {
  const top = (regime: 'new' | 'old', label: string, at: number) => person({ regime, income: [{ kind: 'other', amount: rs(at), from: 'band', band: label }] });
  const gain = [real({ term: 'st', taxType: 'slab', gain: rs(3_00_000) })];

  it('tax on a booked slab gain is worked out at the assumed top income, never at ₹24 L', () => {
    // At ₹24 L: 3 L × 30% × 1.04 = ₹93,600. Over ₹50 L it carries surcharge; at the assumed very high income:
    // 3 L × 30% × 1.25 (top new-regime surcharge) × 1.04 = ₹1,17,000, as for an income not entered.
    const shown = summariseYear(top('new', 'Above ₹24 L (30%)', 24_00_000), gain, R).tax;
    expect(shown).toBe(rs(1_17_000));
    expect(shown).toBe(summariseYear(person({ income: undefined }), gain, R).tax);
  });

  it('old regime "Above ₹10 L" too', () => {
    expect(summariseYear(top('old', 'Above ₹10 L (30%)', 10_00_000), gain, R).tax).toBe(summariseYear(person({ regime: 'old', income: undefined }), gain, R).tax);
  });

  it('a closed slab keeps its own figure', () => {
    const closed = person({ income: [{ kind: 'other', amount: rs(24_00_000), from: 'band', band: '₹20–24 L (25%)' }] });
    expect(summariseYear(closed, gain, R).tax).toBeLessThan(rs(1_17_000));
  });
});

describe('unknown-term sales', () => {
  it('an unknown-term loss counts short-term', () => {
    // ₹20,000 booked short-term gain on Y; a guessed lot of X (cost ₹25,000) sold for ₹20,000: a ₹5,000 loss, buy date unknown.
    const t = (id: string, isin: string, date: string, side: 'buy' | 'sell', amount: number, estimated?: true) =>
      ({ id, memberId: 'p', isin, date, side, qty: 10 * QTY_SCALE, amount: rs(amount), source: 't', ...(estimated ? { estimated } : {}) });
    const sec = (isin: string): Security => ({ isin, name: isin, taxType: 'equity', listed: true });
    const l = buildLedger([
      t('1', 'Y', '2026-04-05', 'buy', 30_000), t('2', 'Y', '2026-06-01', 'sell', 50_000),
      t('3', 'X', '2025-01-01', 'buy', 25_000, true), t('4', 'X', '2026-06-01', 'sell', 20_000),
    ], [sec('X'), sec('Y')], R);
    expect(l.realised.find((x) => x.isin === 'X')).toMatchObject({ gain: rs(-5_000), term: 'st', termUnknown: true });
    const p = person({ income: [salary(30_00_000)] });
    const s = summariseYear(p, l.realised, R);
    const without = summariseYear(p, l.realised.filter((x) => x.isin === 'Y'), R);
    // Long-term room unchanged (₹1,25,000 both ways); short-term after set-off ₹20,000 − ₹5,000 = ₹15,000.
    expect(s.room.free).toBe(rs(1_25_000));
    expect(s.room.free).toBe(without.room.free);
    expect(s.ltNet).toBe(0);
    expect(s.stNet).toBe(rs(15_000));
    // ₹15,000 × 20% = ₹3,000, plus 4% cess: ₹3,120.
    expect(s.tax).toBe(rs(3_120));
    expect(taxForYear(p, normalIncomeOf(p, R, D)!, s.buckets, R, D).tax - tax(p, {})).toBe(rs(3_120));
  });
});

describe('compactRows (#198)', () => {
  it('gives the same year as the rows it sums, whatever the mix', () => {
    // A seeded mix: every tax type and term, gains and losses, other members, sales outside the year.
    let seed = 7;
    const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    const types = ['equity', 'slab', 'other_lt', 'check', 'exempt'] as const;
    for (let round = 0; round < 40; round++) {
      const rows: Realised[] = Array.from({ length: 1 + Math.floor(rnd() * 25) }, () => real({
        memberId: rnd() < 0.85 ? 'p' : 'q',
        sellDate: rnd() < 0.9 ? '2026-06-01' : '2026-03-01',
        term: rnd() < 0.5 ? 'st' : 'lt',
        taxType: types[Math.floor(rnd() * types.length)]!,
        gain: rs(Math.round((rnd() - 0.4) * 4_00_000)),
      }));
      const m = person({
        income: rnd() < 0.2 ? undefined : [salary(Math.round(rnd() * 60_00_000))],
        carriedLoss: { st: rs(Math.round(rnd() * 50_000)), lt: rs(Math.round(rnd() * 50_000)) },
      });
      const biz = { speculative: rs(Math.round((rnd() - 0.5) * 50_000)), nonSpeculative: rs(Math.round((rnd() - 0.5) * 50_000)) };
      expect(summariseYear(m, compactRows(m, rows, R), R, biz)).toEqual(summariseYear(m, rows, R, biz));
      expect(compactRows(m, rows, R).length).toBeLessThanOrEqual(20);
    }
  });
});
