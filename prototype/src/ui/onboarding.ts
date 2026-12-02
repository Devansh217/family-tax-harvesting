import type { ISODate, Member, Paise } from '../engine/types';
import type { TaxRules } from '../engine/rules';
import type { AppState } from '../store';
import { uid } from '../store';
import { useRef } from 'react';
import { useApp } from './app-context';
import { consentLabel } from './screens/memberFields';

// "Start with you, then add your family": the first screen of a real family that has only "You" and no files.

/**
 * Shows for a real family with no files yet whose only member is "You" (or no one yet: "You" is then added). It comes
 * back after a reload while a card added here is still incomplete, so no one lands on Home with an unnamed member.
 */
export function showsOnboarding(state: AppState, asOf: ISODate): boolean {
  if (state.isSample || state.imports.length > 0) return false;
  if (state.members.length === 0) return true;
  const me = state.members.find((m) => m.relation === 'self');
  if (!me) return false;
  return state.members.length === 1 || whatIsMissing(state.members, me.id, asOf) !== null;
}

// "Just me for now" hides onboarding until the next reload; nothing is saved for it.
let skipped = false;
/** "Just me for now": Home stops showing onboarding for the rest of this page's life. */
export const skipOnboarding = () => { skipped = true; };

/**
 * Whether Home shows onboarding, given the ref one mount of Home keeps. Once shown, it stays while people are added
 * (the family then has more than "You"), until Continue (leaving Home), "Just me for now", the sample family or a first
 * file. A family with no one yet always gets it. `useOnboarding()` is this with the ref.
 */
export function onboardingOnHome(started: { current: boolean }, state: AppState, asOf: ISODate): boolean {
  if (showsOnboarding(state, asOf)) started.current = true;
  return state.members.length === 0 || (started.current && !skipped && !state.isSample && state.imports.length === 0);
}

/** The one place that decides whether Home shows onboarding (see onboardingOnHome). */
export function useOnboarding(): boolean {
  const { state, asOf } = useApp();
  const started = useRef(false);
  return onboardingOnHome(started, state, asOf);
}

export type ChipKind = 'spouse' | 'mom' | 'dad' | 'sibling' | 'huf';

/** The chips, in order. One-off chips go once their card is added; Sibling can be added again. No children. */
export const CHIPS: { kind: ChipKind; label: string; once: boolean }[] = [
  { kind: 'spouse', label: 'Spouse', once: true },
  { kind: 'mom', label: 'Mom', once: true },
  { kind: 'dad', label: 'Dad', once: true },
  { kind: 'sibling', label: 'Sibling', once: false },
  { kind: 'huf', label: 'Family HUF', once: true },
];

/** A new, empty card for a chip. Mom and Dad are both "parent"; no chip fills in a name. People start as residents. */
export function chipMember(kind: ChipKind, id = uid('m')): Member {
  const base = { id, name: '', age: 40, regime: 'new' as const };
  switch (kind) {
    case 'spouse': return { ...base, relation: 'spouse' };
    case 'mom': case 'dad': return { ...base, relation: 'parent' };
    case 'sibling': return { ...base, relation: 'sibling' };
    case 'huf': return { ...base, relation: 'other', type: 'huf' };
  }
}

/** The family's starting room: one exemption per member. Bonus room can raise it; gains already booked lower it. */
export const familyRoom = (members: number, rules: Pick<TaxRules, 'ltcgExemption'>): Paise => members * rules.ltcgExemption;

/** What still stops Continue, as one short line, or null when every card is complete. */
/** A card left without its name, date of birth or (for an HUF) its members: "Just me for now" drops these. */
export const isHalfFilled = (m: Member): boolean =>
  !m.name.trim() || (m.type !== 'huf' && !m.dob) || (m.type === 'huf' && !m.hufMemberIds?.length);

export function whatIsMissing(members: Member[], managerId: string | undefined, asOf: ISODate): string | null {
  if (members.length < 2) return 'Add at least one person to see how much more the family can make tax-free together.';
  if (members.some((m) => !m.name.trim())) return 'Add a name on each card.';
  if (members.some((m) => m.type !== 'huf' && !m.dob)) return 'Add a date of birth for each person.';
  if (members.some((m) => consentLabel(m, managerId, asOf) && !m.consent)) return 'Tick that each person agreed to be included.';
  if (members.some((m) => m.type === 'huf' && !m.hufMemberIds?.length)) return 'Choose who belongs to the HUF.';
  return null;
}

