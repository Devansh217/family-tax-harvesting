import { describe, expect, it } from 'vitest';
import type { Member } from '../engine/types';
import { incomeChoiceLine, planSlabLine, vagueIncomeTaxLine, withRegime } from './screens/memberFields';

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

  it('under Amounts, names the slab rate the plan uses, on income after deductions (#140)', () => {
    // ₹12,75,000 of salary less the ₹75,000 standard deduction is ₹12,00,000: the 10% band.
    expect(planSlabLine(m({ income: [{ kind: 'salary', amount: 12_75_000_00, from: 'manual' }] }))).toBe('The plan uses the 10% slab rate for Asha’s income after the standard deduction.');
    expect(planSlabLine(m({ name: '', regime: 'old', income: [{ kind: 'pension', amount: 4 * L, from: 'manual' }] }))).toBe('The plan uses the 5% slab rate for this income after the standard deduction.');
    expect(planSlabLine(m({ income: [{ kind: 'interest', amount: 9 * L, from: 'manual' }] }))).toBe('The plan uses the 10% slab rate for Asha’s income.');
    expect(planSlabLine(m({ income: [{ kind: 'rent', amount: 11 * L, from: 'manual' }] }))).toBe('The plan uses the 5% slab rate for Asha’s income after deductions.');
    expect(planSlabLine(m({ regime: 'old', deductions: 1_50_000_00, income: [{ kind: 'salary', amount: 11 * L, from: 'manual' }] }))).toBe('The plan uses the 20% slab rate for Asha’s income after deductions.');
  });

  it('says in one line what each answer means', () => {
    expect(incomeChoiceLine('band', 'Asha')).toBe('Pick the slab Asha’s other income falls in after deductions. We read it at its top end, so tax-free room is never overstated.');
    expect(incomeChoiceLine('unknown', 'Asha')).toMatch(/^Until you add it, we assume the top tax slab, so the figures may show more tax than Asha really pays, and no harvest is suggested\./);
    expect(incomeChoiceLine('none', ' ')).toBe('They have no salary, pension, interest, rent or business income: only investments.');
    expect(incomeChoiceLine('sources', 'Asha')).toMatch(/^Add each income Asha gets in a year\./);
  });
});

describe('the note under tax on gains for an income too vague to size it by (#223)', () => {
  // At ₹10 Cr a ₹2 L short-term equity gain adds ₹47,840; at ₹49.5 L it adds ₹1,56,520 (marginal relief takes almost
  // every rupee over ₹50 L). The figure is the very high income's, so the note never calls it the most it can be.
  it('income not entered: names the surcharge lines where tax can be much higher', () => {
    const line = vagueIncomeTaxLine(m({ income: undefined }));
    expect(line).toBe('Worked out as if Asha’s income were very high. Near ₹12 L, ₹50 L, ₹1 Cr or ₹2 Cr of income it can be much higher. Add Asha’s income for the real figure.');
    expect(line).not.toMatch(/most it can be/);
  });

  it('the open top slab asks for amounts; the old regime adds the ₹5 Cr line', () => {
    expect(vagueIncomeTaxLine(m({ regime: 'old', income: slab('Above ₹10 L (30%)', 10 * L) }))).toBe('Worked out as if Asha’s income were very high. Near ₹50 L, ₹1 Cr, ₹2 Cr or ₹5 Cr of income it can be much higher. Add Asha’s income as amounts for the real figure.');
  });

  it('the rebate line only where it can apply: an HUF or a non-resident gets no rebate; the old regime\'s is ₹5 L', () => {
    expect(vagueIncomeTaxLine(m({ type: 'huf', income: undefined }))).toMatch(/^Worked out as if Asha’s income were very high\. Near ₹50 L,/);
    expect(vagueIncomeTaxLine(m({ resident: false, income: undefined }))).toMatch(/Near ₹50 L,/);
    expect(vagueIncomeTaxLine(m({ regime: 'old', income: undefined }))).toMatch(/Near ₹5 L, ₹50 L, ₹1 Cr, ₹2 Cr or ₹5 Cr of income/);
  });

  it('speaks to you', () => {
    expect(vagueIncomeTaxLine(m({ name: 'You', income: undefined }))).toBe('Worked out as if your income were very high. Near ₹12 L, ₹50 L, ₹1 Cr or ₹2 Cr of income it can be much higher. Add your income for the real figure.');
  });
});
