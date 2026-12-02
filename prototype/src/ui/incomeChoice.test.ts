import { describe, expect, it } from 'vitest';
import type { Member } from '../engine/types';
import { incomeChoiceLine, planSlabLine, withRegime } from './screens/memberFields';

const L = 1_00_000_00;
const m = (over: Partial<Member>): Member => ({ id: 'x', name: 'Asha', relation: 'self', age: 40, dob: '1986-04-10', regime: 'new', type: 'person', ...over });
const slab = (label: string, amount: number) => [{ kind: 'other' as const, amount, from: 'band' as const, band: label }];

describe('the income choice (#137)', () => {
  it('a slab answer moves to the new regime\'s list at the band holding its top end', () => {
    expect(withRegime(m({ income: slab('₹8–12 L (10%)', 12 * L) }), 'old').income).toEqual(slab('Above ₹10 L (30%)', 10 * L));
    expect(withRegime(m({ regime: 'old', income: slab('₹5–10 L (20%)', 10 * L) }), 'new').income).toEqual(slab('₹8–12 L (10%)', 12 * L));
    expect(withRegime(m({ regime: 'old', income: slab('Above ₹10 L (30%)', 10 * L) }), 'new').income).toEqual(slab('Above ₹24 L (30%)', 24 * L));
  });

  it('amounts, no income and no answer keep their income; only the regime changes', () => {
    const amounts = [{ kind: 'salary' as const, amount: 9 * L, from: 'manual' as const }];
    expect(withRegime(m({ income: amounts }), 'old')).toMatchObject({ regime: 'old', income: amounts });
    expect(withRegime(m({ income: [] }), 'old')).toMatchObject({ regime: 'old', income: [] });
    expect(withRegime(m({ income: undefined }), 'old').income).toBeUndefined();
    expect(withRegime(m({ income: slab('₹4–8 L (5%)', 8 * L) }), 'new').income).toEqual(slab('₹4–8 L (5%)', 8 * L));
  });

  it('under Amounts, names the slab rate the plan uses, from slabRate on the amounts before deductions (#140)', () => {
    // ₹12,75,000 of salary: slabRate gives 15%, so the screen says 15%, as the plan's switch timing uses.
    expect(planSlabLine(m({ income: [{ kind: 'salary', amount: 12_75_000_00, from: 'manual' }] }))).toBe('The plan uses the 15% slab rate for Asha’s income.');
    expect(planSlabLine(m({ name: '', regime: 'old', income: [{ kind: 'pension', amount: 4 * L, from: 'manual' }] }))).toBe('The plan uses the 5% slab rate for this income.');
  });

  it('says in one line what each answer means', () => {
    expect(incomeChoiceLine('band', 'Asha')).toBe('Pick the slab Asha’s other income falls in. We read it at its top end, so tax-free room is never overstated.');
    expect(incomeChoiceLine('unknown', 'Asha')).toMatch(/^Until you add it, we assume the top tax slab, so the figures may show more tax than Asha really pays\./);
    expect(incomeChoiceLine('none', ' ')).toBe('They have no salary, pension, interest, rent or business income: only investments.');
    expect(incomeChoiceLine('sources', 'Asha')).toMatch(/^Add each income Asha gets in a year\./);
  });
});
