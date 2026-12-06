import { describe, expect, it } from 'vitest';
import { bandFor, bandInRegime, FY_2026_27 as R, incomeBands, normalIncomeOf, slabRate } from './rules';
import type { Member } from './types';

const rs = (x: number) => x * 100;
const m = (over: Partial<Member>): Member => ({ id: 'x', name: 'Asha', relation: 'self', age: 40, dob: '1986-04-10', regime: 'new', type: 'person', ...over });

describe('the slab an income lands in (#137)', () => {
  it('reads a band at its top end: on the line is in the lower band, a rupee over is in the next', () => {
    const n = { regime: 'new' as const, age: 40 };
    expect(bandFor(0, n, R).label).toBe('Up to ₹4 L (nil)');
    expect(bandFor(rs(4_00_000), n, R).label).toBe('Up to ₹4 L (nil)');
    expect(bandFor(rs(4_00_001), n, R).label).toBe('₹4–8 L (5%)');
    expect(bandFor(rs(12_00_000), n, R).label).toBe('₹8–12 L (10%)');
    expect(bandFor(rs(24_00_001), n, R).label).toBe('Above ₹24 L (30%)');
    const o = { regime: 'old' as const, age: 40 };
    expect(bandFor(rs(2_50_001), o, R).label).toBe('₹2.5–5 L (5%)');
    expect(bandFor(rs(50_00_000), o, R).label).toBe('Above ₹10 L (30%)');
  });

  it('slabRate reads the open top slab answer at 30%, not the slab below (#166)', () => {
    expect(slabRate(m({ income: [{ kind: 'other', amount: rs(24_00_000), from: 'band', band: 'Above ₹24 L (30%)' }] }), R)).toBe(0.3);
    expect(slabRate(m({ regime: 'old', income: [{ kind: 'other', amount: rs(10_00_000), from: 'band', band: 'Above ₹10 L (30%)' }] }), R)).toBe(0.3);
    // The closed slab just below keeps its own rate.
    expect(slabRate(m({ income: [{ kind: 'other', amount: rs(24_00_000), from: 'band', band: '₹20–24 L (25%)' }] }), R)).toBe(0.25);
    expect(slabRate(m({ regime: 'old', income: [{ kind: 'other', amount: rs(10_00_000), from: 'band', band: '₹5–10 L (20%)' }] }), R)).toBe(0.2);
  });

  it('normalIncomeOf reads a slab answer as it is: it is already after deductions (#165)', () => {
    expect(normalIncomeOf(m({ regime: 'old', deductions: rs(3_00_000), income: [{ kind: 'other', amount: rs(5_00_000), from: 'band', band: '₹2.5–5 L (5%)' }] }), R, R.end)).toBe(rs(5_00_000));
    // Amounts still have their deductions taken off.
    expect(normalIncomeOf(m({ regime: 'old', deductions: rs(3_00_000), income: [{ kind: 'other', amount: rs(5_00_000), from: 'manual' }] }), R, R.end)).toBe(rs(2_00_000));
  });

  it('slabRate reads income after deductions, as the tax engine does (#140)', () => {
    expect(slabRate(m({ income: [{ kind: 'other', amount: rs(10_00_000), from: 'manual' }] }), R)).toBe(0.1);
    expect(slabRate(m({ income: [{ kind: 'other', amount: rs(30_00_000), from: 'manual' }] }), R)).toBe(0.3);
    expect(slabRate(m({ income: undefined }), R)).toBeNull();
    // New regime, ₹12,75,000 salary: ₹75,000 standard deduction leaves ₹12,00,000, the top of the 10% band (gross read 15%).
    expect(slabRate(m({ income: [{ kind: 'salary', amount: rs(12_75_000), from: 'manual' }] }), R)).toBe(0.1);
    expect(slabRate(m({ income: [{ kind: 'salary', amount: rs(12_75_001), from: 'manual' }] }), R)).toBe(0.15);
    // Rent less 30%: ₹11,00,000 of rent is ₹7,70,000, the 5% band (gross read 10%).
    expect(slabRate(m({ income: [{ kind: 'rent', amount: rs(11_00_000), from: 'manual' }] }), R)).toBe(0.05);
    // Old regime: ₹11,00,000 other income less ₹1,50,000 deductions is ₹9,50,000, the 20% band (gross read 30%).
    expect(slabRate(m({ regime: 'old', deductions: rs(1_50_000), income: [{ kind: 'other', amount: rs(11_00_000), from: 'manual' }] }), R)).toBe(0.2);
    // A slab answer keeps the slab picked, even in the old regime with deductions (₹5 L less ₹3 L would read nil).
    expect(slabRate(m({ income: [{ kind: 'other', amount: rs(12_00_000), from: 'band', band: '₹8–12 L (10%)' }] }), R)).toBe(0.1);
    expect(slabRate(m({ regime: 'old', age: 45, deductions: rs(3_00_000), income: [{ kind: 'other', amount: rs(5_00_000), from: 'band', band: '₹2.5–5 L (5%)' }] }), R)).toBe(0.05);
  });
});

describe('a slab answer when the regime changes (#137)', () => {
  const label = (regime: 'new' | 'old', l: string, age = 40) => bandInRegime(l, { regime, age }, regime === 'new' ? 'old' : 'new', R).label;

  it('new to old: the band that holds the old band\'s top end', () => {
    expect(label('new', 'Up to ₹4 L (nil)')).toBe('₹2.5–5 L (5%)');
    expect(label('new', '₹4–8 L (5%)')).toBe('₹5–10 L (20%)');
    expect(label('new', '₹8–12 L (10%)')).toBe('Above ₹10 L (30%)');
    expect(label('new', 'Above ₹24 L (30%)')).toBe('Above ₹10 L (30%)');
  });

  it('old to new: the band that holds the old band\'s top end; the open top band stays the top band', () => {
    expect(label('old', 'Up to 2.5 L (nil)')).toBe('Up to ₹4 L (nil)');
    expect(label('old', '₹2.5–5 L (5%)')).toBe('₹4–8 L (5%)');
    expect(label('old', '₹5–10 L (20%)')).toBe('₹8–12 L (10%)');
    // "Above ₹10 L" could be any income over ₹10 L, so only the top new band is safe.
    expect(label('old', 'Above ₹10 L (30%)')).toBe('Above ₹24 L (30%)');
    // Aged 80: the old nil band runs to ₹5 L.
    expect(label('old', 'Up to 5 L (nil)', 82)).toBe('₹4–8 L (5%)');
  });

  it('an unknown label lands on the top band', () => {
    expect(label('old', 'Some old label')).toBe('Above ₹24 L (30%)');
  });

  it('never lands on a band whose top end is below the old band\'s top end, unless it is the open top band', () => {
    for (const from of ['new', 'old'] as const) {
      for (const age of [40, 65, 82]) {
        const to = from === 'new' ? 'old' : 'new';
        const fromBands = incomeBands({ regime: from, age }, R).slice(1);
        const toBands = incomeBands({ regime: to, age }, R).slice(1);
        for (const b of fromBands) {
          const got = bandInRegime(b.label, { regime: from, age }, to, R);
          const isTop = got.label === toBands.at(-1)!.label;
          if (!isTop) expect(got.assumed).toBeGreaterThanOrEqual(b.assumed);
          // The new rate is the rate the old band's top end pays in the new regime.
          if (b !== fromBands.at(-1)) expect(got.rate).toBe(bandFor(b.assumed, { regime: to, age }, R).rate);
        }
      }
    }
  });
});
