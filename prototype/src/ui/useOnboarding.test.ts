import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '../engine/types';
import { sampleState } from '../sample';
import { emptyState, startOwnFamily, type AppState } from '../store';

// useOnboarding() is a ref around onboardingOnHome(); each call below is one render of Home, and `home` is the ref
// one mount of Home keeps. A new ref is a new mount (a reload, or coming back to Home from another tab).

const asOf = '2026-12-02';
const me: Member = { id: 'me', name: 'You', relation: 'self', age: 35, regime: 'new', dob: '1990-01-01' };
const meera: Member = { id: 's', name: 'Meera', relation: 'spouse', age: 35, regime: 'new', dob: '1991-05-05', consent: { agreedAt: asOf, recordedBy: 'me' } };
const withMembers = (members: Member[]): AppState => ({ ...startOwnFamily(), members });
const withFile = (s: AppState): AppState => ({ ...s, imports: [{ memberId: 'me' }] } as unknown as AppState);

// The "Just me for now" flag lives for the page's life, so every test starts from a fresh copy of the module.
let mod: typeof import('./onboarding');
beforeEach(async () => {
  vi.resetModules();
  mod = await import('./onboarding');
});
const mount = () => ({ current: false });

describe('useOnboarding: whether Home shows onboarding', () => {
  it('shows for a new family, and stays while people are added, until Home is left', () => {
    const home = mount();
    expect(mod.onboardingOnHome(home, emptyState(), asOf)).toBe(true);
    expect(mod.onboardingOnHome(home, startOwnFamily(), asOf)).toBe(true);
    const unnamed: Member = { ...meera, name: '', dob: undefined, consent: undefined };
    expect(mod.onboardingOnHome(home, withMembers([me, unnamed]), asOf)).toBe(true);
    // Every card complete: still shown on this visit, so Continue can be pressed.
    expect(mod.onboardingOnHome(home, withMembers([me, meera]), asOf)).toBe(true);
    // Continue goes to Import; back on Home (a new mount) the finished family sees Home.
    expect(mod.onboardingOnHome(mount(), withMembers([me, meera]), asOf)).toBe(false);
  });

  it('comes back after a reload while a card is incomplete', () => {
    const unnamed: Member = { ...meera, name: '' };
    expect(mod.onboardingOnHome(mount(), withMembers([me, unnamed]), asOf)).toBe(true);
    const noDob: Member = { ...meera, dob: undefined };
    expect(mod.onboardingOnHome(mount(), withMembers([me, noDob]), asOf)).toBe(true);
  });

  it('"Just me for now" hides it until the next reload', async () => {
    const home = mount();
    expect(mod.onboardingOnHome(home, startOwnFamily(), asOf)).toBe(true);
    mod.skipOnboarding();
    expect(mod.onboardingOnHome(home, startOwnFamily(), asOf)).toBe(false);
    expect(mod.onboardingOnHome(mount(), startOwnFamily(), asOf)).toBe(false);
    // A reload starts the module again: onboarding is back.
    vi.resetModules();
    const reloaded = await import('./onboarding');
    expect(reloaded.onboardingOnHome(mount(), startOwnFamily(), asOf)).toBe(true);
  });

  it('a family with no one yet always gets onboarding, even after "Just me for now"', () => {
    mod.skipOnboarding();
    expect(mod.onboardingOnHome(mount(), emptyState(), asOf)).toBe(true);
  });

  it('the sample family ends it, and never starts it', () => {
    const home = mount();
    expect(mod.onboardingOnHome(home, startOwnFamily(), asOf)).toBe(true);
    expect(mod.onboardingOnHome(home, sampleState(), asOf)).toBe(false);
    expect(mod.onboardingOnHome(mount(), sampleState(), asOf)).toBe(false);
  });

  it('the first file ends it', () => {
    const home = mount();
    expect(mod.onboardingOnHome(home, startOwnFamily(), asOf)).toBe(true);
    expect(mod.onboardingOnHome(home, withFile(startOwnFamily()), asOf)).toBe(false);
    expect(mod.onboardingOnHome(mount(), withFile(withMembers([me, { ...meera, name: '' }])), asOf)).toBe(false);
  });

  it('a finished family that never saw it does not get it', () => {
    expect(mod.onboardingOnHome(mount(), withMembers([me, meera]), asOf)).toBe(false);
  });
});
