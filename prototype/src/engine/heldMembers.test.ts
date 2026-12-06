import { describe, expect, it } from 'vitest';
import { computeFamily, simulateSale, type FamilyState } from './family';
import { computePlacement } from './placementMoves';
import { FY_2026_27 as R } from './rules';
import { summariseYear } from './tax';
import { QTY_SCALE, type Member, type Realised, type Security } from './types';

// #190: a member with a sale of unknown fund type this year gets no moves, in or out, and nothing is used up for them.
// Made-up families. The unknown sale is a broker "Mutual funds, long-term" correction with no fund sale in the history.
const rs = (n: number) => Math.round(n * 100);
const person = (id: string, relation: Member['relation'], income: number, age = 40): Member =>
  ({ id, name: id.toUpperCase(), relation, age, regime: 'new', type: 'person', income: [{ kind: 'salary', amount: rs(income), from: 'manual' }] });
const share = (n: number): Security => ({ isin: `INE000SHR00${n}`, name: `Share ${n}`, taxType: 'equity', listed: true, price: rs(200) });
const t = (id: string, m: string, s: Security, date: string, side: 'buy' | 'sell', units: number, amount: number) =>
  ({ id, memberId: m, isin: s.isin, date, side, qty: units * QTY_SCALE, amount: rs(amount), source: 't', account: 'Z' });
const unknownLt = (m: string, lt: number) => ({ memberId: m, account: 'Z', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-20', equityShortTerm: null, equityLongTerm: null, mfShortTerm: null, mfLongTerm: rs(lt) } });
const family = (s: Partial<FamilyState>) => computeFamily({ positions: [], txns: [], securities: [], brokerSummaries: [], ...s } as unknown as FamilyState, '2026-11-29', R);

describe('#190 held members', () => {
  it('a held member with a lot turning long-term soon: no crash, no wait card, and no other card takes their room', () => {
    const [s1, s2] = [share(1), share(2)];
    // A's lot (₹1 L in, ₹2 L now) turns long-term on 21 Dec 2026; B's is long-term already.
    for (const members of [[person('a', 'self', 20_00_000)], [person('b', 'spouse', 20_00_000), person('a', 'self', 20_00_000)]]) {
      const fam = family({ members, securities: [s1, s2], txns: [t('a1', 'a', s1, '2025-12-20', 'buy', 1000, 1_00_000), t('b1', 'b', s2, '2024-01-01', 'buy', 1000, 1_00_000)], brokerSummaries: [unknownLt('a', 10_000)] });
      expect(fam.heldMembers).toEqual(['a']);
      expect(fam.moves.filter((m) => ('fromId' in m ? [m.fromId, m.toId] : [m.memberId]).includes('a'))).toEqual([]);
      for (const m of fam.moves) expect(JSON.stringify(m)).not.toContain("A's room");
    }
  });

  it("a gift that a held member can't take doesn't use up the giver's units: the other relative still gets it", () => {
    const [s1, s9] = [share(1), share(9)];
    const g = person('g', 'self', 20_00_000), h = person('h', 'parent', 20_00_000, 65), r = person('r', 'sibling', 20_00_000, 35);
    // G has used all their room (₹2 L booked); H is held with room left; R has ₹75,000 of room left.
    const txns = [t('g1', 'g', s1, '2024-01-01', 'buy', 1000, 1_00_000), t('g2', 'g', s9, '2024-01-01', 'buy', 1000, 50_000), t('g3', 'g', s9, '2026-06-01', 'sell', 1000, 2_50_000),
      t('r1', 'r', s9, '2024-01-01', 'buy', 1000, 50_000), t('r2', 'r', s9, '2026-06-01', 'sell', 1000, 1_00_000)];
    const fam = family({ members: [g, h, r], securities: [s1, s9], txns, brokerSummaries: [unknownLt('h', 5_000)] });
    const gifts = fam.moves.filter((m) => m.kind === 'gift');
    expect(gifts.map((m) => 'toId' in m && m.toId)).toEqual(['r']);
  });

  it('placement leaves a held member out, in and out', () => {
    const hybrid: Security = { isin: 'INF000TEST01', name: 'Test Conservative Hybrid Fund - Direct - Growth', taxType: 'slab', listed: false, category: 'Hybrid Scheme - Conservative Hybrid Fund', price: rs(120) };
    const buy = (id: string, date: string) => ({ id, memberId: 'e', isin: hybrid.isin, date, side: 'buy' as const, qty: 1000 * QTY_SCALE, amount: rs(1_00_000), source: 'test', account: 'Folio 1' });
    for (const who of ['e', 'p']) {
      const state = { members: [person('e', 'self', 30_00_000), person('p', 'parent', 3_00_000, 64)], securities: [hybrid], positions: [],
        txns: [buy('1', '2023-01-01'), buy('2', '2026-10-01')], brokerSummaries: [unknownLt(who, 50_000)] } as unknown as FamilyState;
      const fam = computeFamily(state, '2026-11-24', R);
      expect(computePlacement(state, fam).moves.filter((m) => m.kind.startsWith('place'))).toEqual([]);
    }
  });

  it('room used by a sale is never negative: the most it uses in any reading', () => {
    const s1 = share(1);
    // ₹8 L income, ₹4 L unknown long-term gain, then sell ₹1 L of long-term equity gain.
    const fam = family({ members: [person('a', 'self', 8_00_000)], securities: [s1], txns: [t('a1', 'a', s1, '2024-01-01', 'buy', 1000, 1_00_000)], brokerSummaries: [unknownLt('a', 4_00_000)] });
    const r = simulateSale(fam, 'a', s1.isin, 1000 * QTY_SCALE, '2026-11-29', R);
    expect(r.roomUsed).toBeGreaterThanOrEqual(0);
    expect(r.roomUsed).toBe(rs(1_00_000));
  });

  it('loss to carry forward is the least of the readings', () => {
    const row = (gain: number, taxType: Realised['taxType']): Realised => ({ memberId: 'a', isin: 'X', account: '', buyDate: R.start, sellDate: R.start, qty: 0, proceeds: 0, cost: 0, gain: rs(gain), term: 'lt', taxType });
    // A ₹1 L long-term equity loss and a ₹1 L unknown long-term gain: if the gain was equity or other long-term, nothing carries.
    expect(summariseYear(person('a', 'self', 20_00_000), [row(-1_00_000, 'equity'), row(1_00_000, 'check')], R).lossCarriedForward).toEqual({ st: 0, lt: 0 });
  });
});
