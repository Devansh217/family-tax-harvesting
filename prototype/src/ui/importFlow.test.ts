import { describe, expect, it } from 'vitest';
import { computeFamily } from '../engine/family';
import { FY_2026_27 as R } from '../engine/rules';
import { QTY_SCALE } from '../engine/types';
import { withFunds } from '../engine/market';
import { readHoldings } from '../parsers/holdings';
import type { CellSheet } from '../parsers/soldLots';
import { applyImport, emptyState, type AppState } from '../store';
import { importAndDetect } from './importFlow';
import { planView } from './plan';

const rs = (n: number) => Math.round(n * 100);
const q = (n: number) => n * QTY_SCALE;

describe('import → detect → Plan (m6)', () => {
  const start: AppState = {
    ...emptyState(),
    members: [{ id: 'a', name: 'Asha', relation: 'self', age: 40, regime: 'new', income: [{ kind: 'other', amount: rs(20_00_000), from: 'manual' }] }],
    securities: [{ isin: 'INF1', name: 'Nifty 50 Index Fund - Direct Plan - Growth', taxType: 'equity', listed: false, price: rs(200) }],
    txns: [{ id: 'b1', memberId: 'a', isin: 'INF1', date: '2023-01-01', side: 'buy', qty: q(1000), amount: rs(1_00_000), source: 't', importId: 'i0', account: '' }],
  };
  const ASOF = '2027-02-05';

  it('a sale in the new statement marks the dated move done, retires its day and moves it to "Done this season"', () => {
    const seen = computeFamily(start, ASOF, R);
    const move = seen.moves.find((m) => m.kind === 'harvest_gain')!;
    expect(move).toMatchObject({ qty: q(1000), gain: rs(1_00_000) });
    const dated: AppState = { ...start, datedMoves: [{ moveId: move.id, date: '2027-02-10' }] };
    const shown = computeFamily(dated, ASOF, R);
    expect(shown.moves.find((m) => m.id === move.id)!.date).toBe('2027-02-10');

    const next = importAndDetect(dated, {
      memberId: 'a', fileName: 'cas.pdf', seen: shown.moves, rules: R, at: '2027-02-12T10:00:00Z', opts: {},
      result: { format: 'CAS', txns: [{ date: '2027-02-09', isin: 'INF1', name: 'Nifty 50 Index Fund - Direct Plan - Growth', side: 'sell', qty: q(1000), amount: rs(2_00_000) }], prices: [], warnings: [], skipped: 0 },
    });
    expect(next.recommendations.filter((r) => r.event === 'detected_done').map((r) => r.moveId)).toEqual([move.id]);
    expect(next.datedMoves).toEqual(dated.datedMoves); // append-only: the day is kept, only skipped

    const after = computeFamily(next, ASOF, R);
    expect(after.moves.some((m) => m.id === move.id)).toBe(false); // units sold: nothing left, and no "No room left"
    const plan = planView(after, next.recommendations);
    expect(plan.done).toEqual([expect.objectContaining({ detected: true, label: 'Done, seen in your statement' })]);
    expect(plan.done[0]!.move).toMatchObject({ id: move.id, memberId: 'a', kind: 'harvest_gain', name: move.name });
    expect(plan.gainDone).toBe(rs(1_00_000));
    expect(plan.gainTotal).toBe(rs(1_00_000));
  });
});

describe('direct vs regular from the ISIN (B4)', () => {
  // Made-up fund row in Angel One's fund holdings layout: a bare fund name, no plan.
  const sheet: CellSheet = { sheet: 'Fund Holdings', rows: [
    ['Angel One'], ['Client ID', 'X000000'], ['Holdings as on 20/11/2026'],
    ['Fund Name', 'ISIN', 'Category', 'Sub Category', 'Folio No', 'Source', 'Units', 'Invested Value', 'Value as on 20/11/2026', 'Average NAV', 'NAV as on 20/11/2026', 'Unrealized P&L', 'Unrealized P&L %'],
    ['Example Flexi Cap Fund', 'INF000A01RG1', 'Equity', 'Flexi Cap Fund', '1', 'Angel One', '1000', '100000', '180000', '100', '180', '80000', '80'],
  ] };
  const funds = { date: '2026-11-27', funds: {
    INF000A01RG1: { n: 'Example Flexi Cap Fund', c: 'Equity Scheme - Flexi Cap Fund', p: 'r' as const, o: 'growth' },
    INF000A01DG1: { n: 'Example Flexi Cap Fund', c: 'Equity Scheme - Flexi Cap Fund', p: 'd' as const, o: 'growth' },
  } };
  const member = { id: 'a', name: 'Asha', relation: 'self' as const, age: 40, regime: 'new' as const, income: [{ kind: 'other' as const, amount: rs(20_00_000), from: 'manual' as const }] };

  it('a regular-plan ISIN from an Angel holdings file gets a switch_direct move with its direct twin', () => {
    const read = readHoldings([sheet]);
    if (read.confidence !== 'high') throw new Error('holdings not read');
    let s: AppState = { ...emptyState(), members: [member] };
    // A fund tradebook dates the units (bought in 2023, so long-term).
    s = { ...s, txns: [{ id: 'b1', memberId: 'a', isin: 'INF000A01RG1', date: '2023-01-02', side: 'buy', qty: q(1000), amount: rs(1_00_000), source: 't', importId: 'i0', account: '' }] };
    s = applyImport(s, 'a', 'holdings.xlsx', read.result, {});
    const securities = withFunds(s.securities, funds, {});
    expect(securities.find((x) => x.isin === 'INF000A01RG1')).toMatchObject({ plan: 'regular', taxType: 'equity' });
    const fam = computeFamily({ ...s, securities, funds: funds.funds }, '2026-11-29', R);
    expect(fam.moves.find((m) => m.kind === 'switch_direct')).toMatchObject({ isin: 'INF000A01RG1', toIsin: 'INF000A01DG1', toName: 'Example Flexi Cap Fund' });
    // Without the funds file the plan is unknown, so no switch is suggested.
    expect(computeFamily(s, '2026-11-29', R).moves.some((m) => m.kind === 'switch_direct')).toBe(false);
  });

  describe('a regular fund with guessed buy dates (#82)', () => {
    const undated = (sheetRows = sheet) => {
      const read = readHoldings([sheetRows]);
      if (read.confidence !== 'high') throw new Error('holdings not read');
      const s = applyImport({ ...emptyState(), members: [member] }, 'a', 'holdings.xlsx', read.result, { openingDate: '2025-10-29' });
      return computeFamily({ ...s, securities: withFunds(s.securities, funds, {}), funds: funds.funds }, '2026-11-29', R);
    };

    it('gets no switch move, but a card with the fee saving and the tax both ways', () => {
      const fam = undated();
      expect(fam.moves.some((m) => m.kind === 'switch_direct')).toBe(false);
      expect(fam.undatedSwitches).toEqual([expect.objectContaining({ memberId: 'a', isin: 'INF000A01RG1', toIsin: 'INF000A01DG1', toName: 'Example Flexi Cap Fund', qty: q(1000), value: rs(1_80_000), gain: rs(80_000) })]);
      const c = fam.undatedSwitches[0]!;
      expect(c.feeSavedPerYear).toBe(rs(1_800)); // 1% of ₹1.8 lakh
      expect(c.taxIfLongTerm).toBe(0); // inside the ₹1.25 lakh tax-free room
      expect(c.taxIfShortTerm).toBe(Math.round(rs(80_000) * 0.2 * 1.04));
      // The card never adds to the season's figures.
      expect(fam.totals.taxFreeGains).toBe(0);
      expect(fam.totals.laterSaving).toBe(0);
    });

    it('no card for a top-slab member: the tax both ways would be worked out at ₹24 L, missing the surcharge (#199)', () => {
      const read = readHoldings([sheet]);
      if (read.confidence !== 'high') throw new Error('holdings not read');
      const top = { ...member, income: [{ kind: 'other' as const, amount: rs(24_00_000), from: 'band' as const, band: 'Above ₹24 L (30%)' }] };
      const s = applyImport({ ...emptyState(), members: [top] }, 'a', 'holdings.xlsx', read.result, { openingDate: '2025-10-29' });
      expect(computeFamily({ ...s, securities: withFunds(s.securities, funds, {}), funds: funds.funds }, '2026-11-29', R).undatedSwitches).toEqual([]);
    });

    it('the tax both ways comes from the one tax function: a gain that crosses the ₹12 lakh line loses the rebate', () => {
      const read = readHoldings([sheet]);
      if (read.confidence !== 'high') throw new Error('holdings not read');
      const near = { ...member, income: [{ kind: 'other' as const, amount: rs(11_50_000), from: 'manual' as const }] };
      const s = applyImport({ ...emptyState(), members: [near] }, 'a', 'holdings.xlsx', read.result, { openingDate: '2025-10-29' });
      const c = computeFamily({ ...s, securities: withFunds(s.securities, funds, {}), funds: funds.funds }, '2026-11-29', R).undatedSwitches[0]!;
      // A flat rate on the ₹80,000 gain would show 0 long-term and ₹16,640 short-term: the lost rebate costs far more.
      expect(c.taxIfLongTerm).toBeGreaterThan(0);
      expect(c.taxIfShortTerm).toBeGreaterThan(Math.round(rs(80_000) * 0.2 * 1.04));
    });

    it('after 31 March, before the rules move on, the card still shows the tax (the sale is dated in the tax year, like moves)', () => {
      const read = readHoldings([sheet]);
      if (read.confidence !== 'high') throw new Error('holdings not read');
      const s = applyImport({ ...emptyState(), members: [member] }, 'a', 'holdings.xlsx', read.result, { openingDate: '2025-10-29' });
      const c = computeFamily({ ...s, securities: withFunds(s.securities, funds, {}), funds: funds.funds }, '2027-04-02', R).undatedSwitches[0]!;
      expect(c.taxIfShortTerm).toBeGreaterThan(0);
    });

    it('a dated fund gets the move and no card', () => {
      const read = readHoldings([sheet]);
      if (read.confidence !== 'high') throw new Error('holdings not read');
      let s: AppState = { ...emptyState(), members: [member] };
      s = { ...s, txns: [{ id: 'b1', memberId: 'a', isin: 'INF000A01RG1', date: '2023-01-02', side: 'buy', qty: q(1000), amount: rs(1_00_000), source: 't', importId: 'i0', account: '' }] };
      s = applyImport(s, 'a', 'holdings.xlsx', read.result, { openingDate: '2025-10-29' });
      const fam = computeFamily({ ...s, securities: withFunds(s.securities, funds, {}), funds: funds.funds }, '2026-11-29', R);
      expect(fam.moves.some((m) => m.kind === 'switch_direct')).toBe(true);
      expect(fam.undatedSwitches).toEqual([]);
    });

    describe('a guessed lot with dated units behind it: each lot keeps its own term (guardrail review of #83, round 3)', () => {
      // A guessed lot of 1,000 units at ₹1 lakh, then a dated short-term buy of 1,000; the price is ₹80.
      const mixed = (datedCost: number) => {
        const s: AppState = {
          ...emptyState(), members: [member],
          securities: [{ isin: 'INF000A01RG1', name: 'Example Flexi Cap Fund', taxType: 'equity', listed: false, price: rs(80) }],
          txns: [
            { id: 'g1', memberId: 'a', isin: 'INF000A01RG1', date: '2025-10-29', side: 'buy', qty: q(1000), amount: rs(1_00_000), source: 't', importId: 'i0', account: '', estimated: true },
            { id: 'd1', memberId: 'a', isin: 'INF000A01RG1', date: '2026-06-01', side: 'buy', qty: q(1000), amount: rs(datedCost), source: 't', importId: 'i0', account: '' },
          ],
        };
        return computeFamily({ ...s, securities: withFunds(s.securities, funds, {}), funds: funds.funds }, '2026-11-29', R).undatedSwitches[0]!;
      };

      it('the dated short-term gain is taxed even when the guessed lot is long-term at a loss', () => {
        const c = mixed(50_000);
        // Long-term losses never offset short-term gains: the ₹30,000 dated gain is taxed at 20% plus cess.
        expect(c.taxIfLongTerm).toBe(Math.round(rs(30_000) * 0.2 * 1.04));
        expect(c.taxIfShortTerm).toBe(Math.round(rs(10_000) * 0.2 * 1.04));
      });

      it('a net loss across the lots can still owe tax on the dated gain', () => {
        const c = mixed(65_000);
        expect(c.gain).toBeLessThan(0);
        expect(c.atGain).toBe(true); // the card shows the tax, not "not at a gain"
        expect(c.taxIfLongTerm).toBe(Math.round(rs(15_000) * 0.2 * 1.04));
        expect(c.taxIfShortTerm).toBe(0);
      });
    });

    it('a direct-plan fund gets no card', () => {
      const direct = { ...sheet, rows: sheet.rows.map((r) => r.map((c) => (c === 'INF000A01RG1' ? 'INF000A01DG1' : c))) };
      expect(undated(direct).undatedSwitches).toEqual([]);
    });
  });

  it('a fund AMFI lists with no plan never gets a switch move', () => {
    const read = readHoldings([sheet]);
    if (read.confidence !== 'high') throw new Error('holdings not read');
    let s: AppState = { ...emptyState(), members: [member] };
    s = { ...s, txns: [{ id: 'b1', memberId: 'a', isin: 'INF000A01RG1', date: '2023-01-02', side: 'buy', qty: q(1000), amount: rs(1_00_000), source: 't', importId: 'i0', account: '' }] };
    s = applyImport(s, 'a', 'holdings.xlsx', read.result, {});
    const legacy = { date: '2026-11-27', funds: { INF000A01RG1: { n: 'Example Flexi Cap Fund', c: 'Equity Scheme - Flexi Cap Fund' }, INF000A01DG1: funds.funds.INF000A01DG1 } };
    const fam = computeFamily({ ...s, securities: withFunds(s.securities, legacy, {}), funds: legacy.funds }, '2026-11-29', R);
    expect(fam.moves.some((m) => m.kind === 'switch_direct')).toBe(false);
  });
});
