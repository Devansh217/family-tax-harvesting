import { describe, expect, it } from 'vitest';
import { sampleState } from '../sample';
import { SignInRequired } from '../storage/functions';
import { emptyState } from '../store';
import { afterConflict, failureKind, savedCopy, shouldSave, signOutPlan } from './syncPolicy';
import { normalizeState } from '../store';

const base = { uid: 'u1', isSample: false, loaded: true, json: '{"a":2}', lastSaved: '{"a":1}', failedJson: null as string | null, saving: false };

describe('when to save to the account', () => {
  it('saves a changed family once the account copy has loaded', () => {
    expect(shouldSave({ ...base, status: 'saved' })).toBe(true);
  });
  it('never saves before a successful load, while choosing, signed out, needing sign-in, or for the sample', () => {
    expect(shouldSave({ ...base, status: 'saved', loaded: false })).toBe(false);
    for (const status of ['loading', 'choose', 'signed-out', 'signin'] as const) expect(shouldSave({ ...base, status })).toBe(false);
    expect(shouldSave({ ...base, status: 'saved', isSample: true })).toBe(false);
    expect(shouldSave({ ...base, status: 'saved', json: base.lastSaved })).toBe(false);
  });
  it('waits while a save is in flight, so the next save carries the version that save returns', () => {
    expect(shouldSave({ ...base, status: 'saving', saving: true })).toBe(false);
    expect(shouldSave({ ...base, status: 'saved', saving: false })).toBe(true);
  });
  it('after a failed save, does not retry the same family in a loop; a new edit tries again', () => {
    expect(shouldSave({ ...base, status: 'error', failedJson: base.json })).toBe(false);
    expect(shouldSave({ ...base, status: 'error', failedJson: '{"a":0}' })).toBe(true);
  });
});

describe('what a failure means', () => {
  it('an ended sign-in asks the person to sign in again; anything else is an error', () => {
    expect(failureKind(new SignInRequired())).toBe('signin');
    expect(failureKind(new Error('server'))).toBe('error');
  });
});

describe('a conflict when this device never loaded the account copy', () => {
  it('asks which copy to keep rather than replacing a real family held only in this browser', () => {
    const local = { ...sampleState(), isSample: false };
    const cloud = emptyState();
    expect(afterConflict(null, local, cloud, null)).toBe('choose');
    expect(afterConflict(3, local, cloud, local)).toBe('apply');
    expect(afterConflict(null, emptyState(), cloud, null)).toBe('apply');
  });
});

describe('a conflict when this device has changes since its last save (#183)', () => {
  const saved = { ...sampleState(), isSample: false };
  const imported = { ...saved, imports: [...saved.imports, { id: 'imp9', memberId: 'a', fileName: 'tb.csv', format: 'Tradebook', at: '2026-12-15T10:00:00Z', txns: 3, prices: 0, warnings: [] }] };
  const fromOtherDevice = { ...saved, plannedSales: [{ id: 'ps', memberId: 'a', isin: 'X', qty: 1 }] as unknown as typeof saved.plannedSales };

  it('asks which copy to keep rather than loading over an import or answer made here', () => {
    expect(afterConflict(3, imported, fromOtherDevice, saved)).toBe('choose');
  });
  it('loads the account copy when nothing was changed here since the last save', () => {
    expect(afterConflict(3, saved, fromOtherDevice, saved)).toBe('apply');
  });
  it('counts only what the person did: a new daily snapshot or a move recorded as shown is not a change here', () => {
    const autoOnly = {
      ...saved,
      history: [...saved.history, { date: '2026-12-15' } as unknown as (typeof saved.history)[number]],
      recommendations: [...saved.recommendations, { moveId: 'm1', at: '2026-12-15T10:00:00Z', event: 'shown' as const, move: {} as never }],
    };
    expect(afterConflict(3, autoOnly, fromOtherDevice, saved)).toBe('apply');
  });
  it('a family loaded from the account, with linked relatives, is compared as saved: not normalised again (#183 review)', () => {
    const loaded = normalizeState({ ...sampleState(), isSample: false })!;
    const snapshotOnly = { ...loaded, history: [...loaded.history, { date: '2026-12-15' } as unknown as (typeof loaded.history)[number]] };
    const renamed = { ...loaded, members: loaded.members.map((m, i) => (i === 0 ? { ...m, name: 'Renamed' } : m)) };
    expect(afterConflict(3, snapshotOnly, renamed, savedCopy(JSON.stringify(loaded)))).toBe('apply');
    expect(savedCopy('')).toBeNull();
  });
  it('loads the account copy when it already holds the same change', () => {
    expect(afterConflict(3, imported, imported, saved)).toBe('apply');
  });
  it('with no saved copy to compare (right after keeping this browser), asks rather than loading over a different real family (#229)', () => {
    expect(afterConflict(3, imported, fromOtherDevice, null)).toBe('choose');
  });
  it('with no saved copy to compare, loads the account copy when this browser holds no real family or the same one (#229)', () => {
    expect(afterConflict(3, emptyState(), fromOtherDevice, null)).toBe('apply');
    expect(afterConflict(3, imported, imported, null)).toBe('apply');
  });
});

describe('signing out', () => {
  it('when not invited, keeps the browser copy and does not claim it is in the account', () => {
    const p = signOutPlan('not_invited');
    expect(p.clearLocal).toBe(false);
    expect(p.message).toBe('Signed out. Your family is still in this browser.');
  });
  it('otherwise clears the browser copy because the account holds it', () => {
    for (const status of ['saved', 'saving', 'error', 'loading'] as const) expect(signOutPlan(status).clearLocal).toBe(true);
    expect(signOutPlan('saved').message).toMatch(/safe in your account/);
  });
});
