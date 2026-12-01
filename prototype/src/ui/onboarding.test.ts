import { describe, expect, it } from 'vitest';
import { FY_2026_27 } from '../engine/rules';
import type { Member } from '../engine/types';
import { sampleState } from '../sample';
import { emptyState, startOwnFamily } from '../store';
import { chipMember, familyRoom, lakh, showsOnboarding, whatIsMissing } from './onboarding';

const asOf = '2026-12-02';
const me: Member = { id: 'me', name: 'You', relation: 'self', age: 35, regime: 'new', dob: '1990-01-01' };

describe('onboarding', () => {
  it('shows for a real family with only "You" (or no one yet) and no files', () => {
    expect(showsOnboarding(emptyState(), asOf)).toBe(true);
    expect(showsOnboarding(startOwnFamily(), asOf)).toBe(true);
    expect(showsOnboarding(sampleState(), asOf)).toBe(false);
    const meera = { ...chipMember('spouse', 's'), name: 'Meera', dob: '1991-05-05', consent: { agreedAt: asOf, recordedBy: 'me' } };
    expect(showsOnboarding({ ...startOwnFamily(), members: [me, meera] }, asOf)).toBe(false);
    const withFile = { ...startOwnFamily(), imports: [{ memberId: 'me' }] } as unknown as ReturnType<typeof startOwnFamily>;
    expect(showsOnboarding(withFile, asOf)).toBe(false);
    const notSelf = { ...emptyState(), members: [{ ...me, relation: 'spouse' as const }] };
    expect(showsOnboarding(notSelf, asOf)).toBe(false);
  });

  it('comes back after a reload while a card is incomplete', () => {
    const unnamed = chipMember('spouse', 's');
    expect(showsOnboarding({ ...startOwnFamily(), members: [me, unnamed] }, asOf)).toBe(true);
  });

  it('makes cards with no name; Mom and Dad are both parents; the HUF is an HUF', () => {
    expect(chipMember('mom', 'a')).toMatchObject({ id: 'a', name: '', relation: 'parent' });
    expect(chipMember('dad', 'b').relation).toBe('parent');
    expect(chipMember('spouse', 'c').relation).toBe('spouse');
    expect(chipMember('sibling', 'd').relation).toBe('sibling');
    expect(chipMember('huf', 'e')).toMatchObject({ type: 'huf', relation: 'other' });
    expect(chipMember('spouse', 'f').resident).toBeUndefined(); // undefined means resident
  });

  it('reads the room and the lakh figure from the rules', () => {
    expect(familyRoom(3, FY_2026_27)).toBe(3 * FY_2026_27.ltcgExemption);
    expect(lakh(FY_2026_27.ltcgExemption)).toBe('₹1.25 lakh');
    expect(lakh(1_00_000_00)).toBe('₹1 lakh');
  });

  it('says what stops Continue, one thing at a time', () => {
    expect(whatIsMissing([me], 'me', asOf)).toBe('Add at least one person to see how much more the family can make tax-free together.');
    const spouse = chipMember('spouse', 's');
    expect(whatIsMissing([me, spouse], 'me', asOf)).toBe('Add a name on each card.');
    const named = { ...spouse, name: 'Meera' };
    expect(whatIsMissing([me, named], 'me', asOf)).toBe('Add a date of birth for each person.');
    const dated = { ...named, dob: '1991-05-05' };
    expect(whatIsMissing([me, dated], 'me', asOf)).toBe('Tick that each person agreed to be included.');
    const agreed = { ...dated, consent: { agreedAt: asOf, recordedBy: 'me' } };
    expect(whatIsMissing([me, agreed], 'me', asOf)).toBeNull();
    const huf = { ...chipMember('huf', 'h'), name: 'Mehta HUF' };
    expect(whatIsMissing([me, agreed, huf], 'me', asOf)).toBe('Choose who belongs to the HUF.');
    expect(whatIsMissing([me, agreed, { ...huf, hufMemberIds: ['me'] }], 'me', asOf)).toBeNull();
  });
});
