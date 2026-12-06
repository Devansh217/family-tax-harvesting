import { describe, expect, it, vi } from 'vitest';
import { computeFamily } from '../engine/family';
import { FY_2026_27 } from '../engine/rules';
import { sampleState } from '../sample';
import { emptyState } from '../store';
import type { Ctx } from './app-context';
import { viewedContext } from './viewing';

describe('viewing another family', () => {
  it('shows their family, never changes anything, and says so', () => {
    const own = emptyState();
    const update = vi.fn(), toast = vi.fn();
    const base = { state: own, fam: computeFamily(own, '2026-11-17', FY_2026_27), famPrev: null, market: { latest: null, previous: null, funds: null }, asOf: '2026-11-17', update, toast, viewing: null } as unknown as Ctx;
    const theirs = { ...sampleState(), isSample: false };
    const v = viewedContext(base, theirs, 'meera@example.com');
    expect(v.state).toBe(theirs);
    expect(v.fam.members.map((m) => m.member.id)).toEqual(theirs.members.map((m) => m.id));
    expect(v.viewing).toEqual({ name: 'meera@example.com' });
    v.update((s) => ({ ...s, members: [] }));
    expect(update).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith('Read-only: you are viewing another family');
    expect(theirs.members.length).toBeGreaterThan(0);
    expect(v.nameOf(theirs.members[0]!.id)).toBe(theirs.members[0]!.name);
    // A toast's action (Undo, See the plan) reaches the founder's toast unchanged.
    const action = { label: 'Undo', run: vi.fn() };
    v.toast('Marked done.', action);
    expect(toast).toHaveBeenLastCalledWith('Marked done.', action);
  });

  it('computes the family under the tax year of the date (#182)', () => {
    const own = emptyState();
    const base = { state: own, fam: computeFamily(own, '2027-04-02', FY_2026_27), famPrev: null, market: { latest: null, previous: null, funds: null }, asOf: '2027-04-02', update: vi.fn(), toast: vi.fn(), viewing: null } as unknown as Ctx;
    expect(viewedContext(base, { ...sampleState(), isSample: false }, 'x').fam.rules.label).toBe('FY 2027-28');
  });
});
