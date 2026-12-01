import { describe, expect, it } from 'vitest';
import type { SipOutcome } from '../engine/placementMoves';
import type { SipGuess } from '../engine/sips';
import { sipAmountNote, sipAmountOk, sipOutcomeLine, sipSourceLine } from './sipLines';

const names: Record<string, string> = { e: 'Devansh', s: 'Rekha', p: 'Nidhi', h: 'Devansh HUF', k: 'Kabir', g: 'Gita' };
const nameOf = (id: string) => names[id] ?? id;
const none = (over: Partial<SipOutcome>): SipOutcome => ({
  memberId: 'e', isin: 'INF1', monthly: 10_000_00, placedMonthly: 0, toIds: [], savingPerYear: 0, why: 'none',
  needIncomeOf: [], gaveThisSeason: [], checked: [], clubbedTo: [], ...over,
});
const guess = (over: Partial<SipGuess>): SipGuess => ({
  memberId: 'e', isin: 'INF1', name: 'Axis Fund', account: 'Z1', monthly: 10_000_00, day: 2, months: 3,
  dates: ['2026-08-03', '2026-10-01', '2026-11-02'], gaps: ['2026-09'], ...over,
});

describe('no saving says why (#111)', () => {
  it('names whose gift is taxed back, and who pays no less tax', () => {
    expect(sipOutcomeLine(none({ checked: ['p'], clubbedTo: [{ toId: 'h', taxedInId: 'e' }, { toId: 's', taxedInId: 'e' }] }), nameOf))
      .toBe("No saving found: none worth suggesting with Nidhi, and a gift to Devansh HUF or Rekha would still be taxed as Devansh's income.");
  });

  it('a minor\'s gift is taxed as the parent the law names', () => {
    expect(sipOutcomeLine(none({ clubbedTo: [{ toId: 'k', taxedInId: 's' }] }), nameOf))
      .toBe("No saving found: a gift to Kabir would be taxed as Rekha's income.");
  });

  it('a minor with no linked parent: a parent\'s income, no name', () => {
    expect(sipOutcomeLine(none({ clubbedTo: [{ toId: 'k', taxedInId: null }] }), nameOf))
      .toBe("No saving found: a gift to Kabir would be taxed as a parent's income.");
  });

  it('with no one to gift to, says so', () => {
    expect(sipOutcomeLine(none({}), nameOf)).toBe('No saving found: there is no one in the family Devansh could gift it to.');
  });
});

describe('where a SIP came from (#111)', () => {
  it('from the buys, with a missing month', () => {
    expect(sipSourceLine([guess({})])).toBe('Found from buys on 3 Aug, 1 Oct and 2 Nov (none in Sep). Not a SIP? Mark it Stopped under Change your SIPs.');
  });

  it('several accounts: all the buys, and only a month missing in every one', () => {
    const a = guess({ dates: ['2026-08-03', '2026-10-01', '2026-11-02'], gaps: ['2026-09'] });
    const b = guess({ account: 'Z2', dates: ['2026-09-05', '2026-10-05', '2026-11-05'], gaps: ['2026-08'] });
    expect(sipSourceLine([a, b])).toBe('Found from buys on 3 Aug, 5 Sep, 1 Oct, 5 Oct, 2 Nov and 5 Nov. Not a SIP? Mark it Stopped under Change your SIPs.');
  });

  it('no recent buys behind it: the family\'s answer, with no date that moves on every save', () => {
    expect(sipSourceLine([])).toBe('Kept from your answer: the files show no buys for it in the last 4 months. Not a SIP? Mark it Stopped under Change your SIPs.');
  });
});

describe('a SIP amount (#111)', () => {
  it('a whole number of rupees, from the minimum up to ₹10 lakh a month', () => {
    expect(sipAmountOk('5000', 1)).toBe(true);
    expect(sipAmountOk('1000000', 1)).toBe(true);
    expect(sipAmountOk('1000001', 1)).toBe(false);
    expect(sipAmountOk('100000000000', 0)).toBe(false);
    expect(sipAmountOk('0', 1)).toBe(false);
    expect(sipAmountOk('0', 0)).toBe(true);
    expect(sipAmountOk('', 0)).toBe(false);
    expect(sipAmountOk('1e3', 1)).toBe(false);
    expect(sipAmountOk('-5', 0)).toBe(false);
    expect(sipAmountOk('12-', 1)).toBe(false);
  });

  it('the note gives the whole range', () => {
    expect(sipAmountNote(1)).toBe('Enter an amount from ₹1 to ₹10,00,000 a month.');
  });
});
