import { describe, expect, it } from 'vitest';
import { ageOn } from '../engine/dates';
import { FY_2026_27 } from '../engine/rules';
import type { Member } from '../engine/types';
import { sampleState } from '../sample';
import { setupGaps, setupGapText } from './screens/memberFields';

const D = '2026-12-03';
const m = (over: Partial<Member>): Member => ({ id: 'x', name: 'Asha', relation: 'self', age: 40, dob: '1986-04-10', regime: 'new', type: 'person', income: [], ...over });

describe('family setup gaps (#136)', () => {
  it('names each adult and what is missing: a date of birth, an income, or both', () => {
    const members = [
      m({ id: 'a', income: undefined }),
      m({ id: 'r', name: 'Ravi', relation: 'spouse', dob: undefined }),
      m({ id: 'p', name: 'Prem', relation: 'parent', dob: undefined, income: undefined }),
    ];
    expect(setupGaps(members, D).map((g) => [g.member.id, g.dob, g.income])).toEqual([['a', false, true], ['r', true, false], ['p', true, true]]);
    expect(setupGapText(setupGaps(members, D))).toBe("Still to add so the tax figures are right: Asha's income, Ravi's date of birth and Prem's date of birth and income.");
  });

  it('one gap reads as one short line', () => {
    expect(setupGapText(setupGaps([m({ income: undefined })], D))).toBe("Still to add so the tax figures are right: Asha's income.");
    expect(setupGapText(setupGaps([m({ name: ' ', income: undefined })], D))).toBe("Still to add so the tax figures are right: an unnamed member's income.");
  });

  it('"No income", a slab or an amount of 0 all count as given; children and HUFs need neither', () => {
    const members = [
      m({ id: 'a', income: [] }),
      m({ id: 'b', income: [{ kind: 'salary', amount: 0, from: 'manual' }] }),
      m({ id: 'c', income: [{ kind: 'other', amount: 10_00_000_00, from: 'band', band: '₹5–10 L (20%)' }] }),
      m({ id: 'k', relation: 'child_minor', dob: '2015-01-01', income: undefined }),
      m({ id: 'h', type: 'huf', relation: 'other', dob: undefined, income: undefined }),
    ];
    expect(setupGaps(members, D)).toEqual([]);
  });

  it('the sample family is complete, so it never shows the setup banner', () => {
    expect(setupGaps(sampleState(D).members, D)).toEqual([]);
  });

  it("the sample's dates of birth give its stated ages on its price date", () => {
    for (const x of sampleState(D).members) {
      expect(x.dob).toBeDefined();
      expect(ageOn(x, '2026-11-13')).toBe(x.age);
    }
  });

  it("no sample member crosses an age band (18, 60, 80) between its price date and the year's end", () => {
    const band = (a: number) => [a >= 18, a >= 60, a >= 80].join();
    for (const x of sampleState(D).members) {
      expect(band(ageOn(x, FY_2026_27.end))).toBe(band(ageOn(x, '2026-11-13')));
    }
  });
});
