import { describe, expect, it } from 'vitest';
import { classifyFund, suggestTaxType } from '../engine/categories';
import { computeFamily, type FamilyState } from '../engine/family';
import { computePlacement } from '../engine/placementMoves';
import { equityPickDisputed, withFunds, type FundsFile } from '../engine/market';
import { FY_2026_27 as R } from '../engine/rules';
import { QTY_SCALE, type Member, type Security } from '../engine/types';
import { fundsToCheck } from './fundsToCheck';

// D1b (#91): suggestions, the confirm-only prompt with sold funds, and family picks that disagree with a curated entry.
// Design: docs/superpowers/specs/2026-11-28-fund-tax-types-design.md §3, §4, §5. Fund names are real AMFI names unless a
// test says otherwise.

const OLD_FOF = 'Other Scheme - FoF Domestic';
const NEW_FOF = 'Fund of Funds Scheme (Domestic) - Fund of Funds Scheme (Domestic)';
const THEMATIC = 'Equity Scheme - Sectoral/ Thematic';
const LARGE_MID = 'Equity Scheme - Large & Mid Cap Fund';
const BAF = 'Hybrid Scheme - Dynamic Asset Allocation or Balanced Advantage';
const MULTI = 'Hybrid Scheme - Multi Asset Allocation';
const s = (category: string, name: string) => suggestTaxType(category, name);

describe('§4 suggestions for funds still unknown', () => {
  it('a domestic FoF of ordinary equity funds: Long-term 12.5%, with the reason', () => {
    expect(classifyFund(NEW_FOF, 'Kotak Diversified Equity All Cap Omni FOF').taxType).toBe('check');
    expect(s(NEW_FOF, 'Kotak Diversified Equity All Cap Omni FOF')).toEqual({ taxType: 'other_lt', why: 'fof' });
  });

  it('an equity-heading fund named for markets abroad: Long-term 12.5%, with the reason', () => {
    expect(classifyFund(THEMATIC, 'ICICI Prudential US Bluechip Equity Fund').taxType).toBe('check');
    expect(s(THEMATIC, 'ICICI Prudential US Bluechip Equity Fund')).toEqual({ taxType: 'other_lt', why: 'overseas' });
    expect(s(THEMATIC, 'Nippon India Japan Equity Fund')).toEqual({ taxType: 'other_lt', why: 'overseas' });
  });

  it('no suggestion for balanced advantage, multi asset, ETF-and-index FoFs, or mixed FoFs (choices only)', () => {
    expect(s(BAF, 'Example Balanced Advantage Fund')).toBeUndefined();
    expect(s(MULTI, 'Example Multi Asset Allocation Fund')).toBeUndefined();
    expect(s(OLD_FOF, 'Quantum Nifty 50 ETF FOF')).toBeUndefined();
    expect(s(OLD_FOF, 'Quantum Multi Asset Active FOF')).toBeUndefined();
    expect(s(OLD_FOF, 'Aditya Birla Sun Life Conservative Hybrid Active FOF')).toBeUndefined();
    // Could hold mostly debt funds, which would make it slab: a wrong 12.5% suggestion is not offered.
    expect(s(OLD_FOF, 'HSBC Income Plus Arbitrage Active FOF')).toBeUndefined();
  });

  it('an Indian fund whose name merely contains "emerging" gets no overseas suggestion', () => {
    expect(classifyFund(LARGE_MID, 'Mirae Asset Emerging Bluechip Fund').taxType).toBe('check');
    expect(s(LARGE_MID, 'Mirae Asset Emerging Bluechip Fund')).toBeUndefined();
  });

  it('no suggestion for a fund the heading already settles', () => {
    expect(s('Index Funds - Equity Funds', 'UTI Nifty 50 Index Fund')).toBeUndefined();
    expect(s(OLD_FOF, 'Nippon India Gold Savings Fund')).toBeUndefined();
  });

  it('no suggestion is ever Equity', () => {
    for (const h of [OLD_FOF, NEW_FOF, THEMATIC, LARGE_MID, BAF, MULTI, 'Hybrid Scheme - Aggressive Hybrid Fund', 'Other Scheme - Other  ETFs'])
      for (const n of ['Example Equity FOF', 'Example US Fund', 'Example Nifty ETF FOF', 'Example Balanced Advantage Fund', 'Example Fund'])
        expect(s(h, n)?.taxType).not.toBe('equity');
  });
});

describe('§1 a suggestion changes nothing until the family confirms it', () => {
  const ISIN = 'INF000FOF001'; // made-up
  const sec: Security = { isin: ISIN, name: 'Kotak Diversified Equity All Cap Omni FOF', taxType: 'check', listed: false };
  const file: FundsFile = { date: '2026-12-01', funds: { [ISIN]: { c: NEW_FOF, n: 'Kotak Diversified Equity All Cap Omni FOF - Direct Plan - Growth' } } };

  it('the fund stays check, carrying the suggestion', () => {
    expect(withFunds([sec], file, {})[0]).toMatchObject({ taxType: 'check', taxTypeSource: 'amfi', suggested: { taxType: 'other_lt', why: 'fof' } });
  });
  it('once picked, the pick applies and the suggestion goes', () => {
    const [out] = withFunds([sec], file, { [ISIN]: 'other_lt' });
    expect(out).toMatchObject({ taxType: 'other_lt', taxTypeSource: 'user' });
    expect(out!.suggested).toBeUndefined();
  });
  it('a saved suggestion from an earlier compute never sticks', () => {
    expect(withFunds([{ ...sec, suggested: { taxType: 'other_lt', why: 'fof' } }], { date: '2026-12-01', funds: {} }, {})[0]!.suggested).toBeUndefined();
  });
});

describe('§3 a family pick that disagrees with a curated entry', () => {
  // Tata Multi Sector Passive FOF: curated `other_lt`, read Nov 2026 (FUNDTAX S12).
  const ISIN = 'INF277KA1EV6';
  const sec: Security = { isin: ISIN, name: 'Tata Multi Sector Passive FOF', taxType: 'check', listed: false };

  it('the pick still wins for tax figures, and the curated type and month are kept beside it', () => {
    const [out] = withFunds([sec], null, { [ISIN]: 'equity' });
    expect(out).toMatchObject({ taxType: 'equity', taxTypeSource: 'user', curated: { taxType: 'other_lt', read: '2026-11' } });
    expect(equityPickDisputed(out!)).toBe(true);
  });
  it('a non-equity pick that disagrees is listed but holds nothing back', () => {
    const [out] = withFunds([sec], null, { [ISIN]: 'slab' });
    expect(out).toMatchObject({ taxType: 'slab', curated: { taxType: 'other_lt' } });
    expect(equityPickDisputed(out!)).toBe(false);
  });
  it('a pick that agrees carries nothing extra', () => {
    const [out] = withFunds([sec], null, { [ISIN]: 'other_lt' });
    expect(out!.curated).toBeUndefined();
    expect(equityPickDisputed(out!)).toBe(false);
  });
});

describe('§3 an equity pick contradicted by a cited entry gets no equity moves', () => {
  // Made-up figures. ₹20 L salary, new regime. Units bought Jan 2024 for ₹1,00,000, now worth ₹1,50,000: ₹50,000
  // long-term, well inside the ₹1.25 L room, so an equity fund would get a sell-and-buy-back.
  const rs = (n: number) => Math.round(n * 100);
  const a: Member = { id: 'a', name: 'A', relation: 'self', age: 40, regime: 'new', type: 'person', income: [{ kind: 'salary', amount: rs(20_00_000), from: 'manual' }] };
  const fam = (isin: string, category: string, pick: Record<string, 'equity'>) => {
    const raw: Security = { isin, name: 'Fund', taxType: 'check', listed: false, price: rs(150), priceDate: '2026-12-01' };
    const secs = withFunds([raw], { date: '2026-12-01', funds: { [isin]: { c: category, n: 'Example FOF - Direct Plan - Growth' } } }, pick);
    const buy = { id: 'b1', memberId: 'a', isin, date: '2024-01-01', side: 'buy' as const, qty: 1000 * QTY_SCALE, amount: rs(1_00_000), source: 't' };
    return computeFamily({ members: [a], securities: secs, txns: [buy], positions: [] } as unknown as FamilyState, '2026-12-01', R);
  };
  const movesOn = (f: ReturnType<typeof fam>, isin: string) => f.moves.filter((m) => 'isin' in m && m.isin === isin).map((m) => m.kind);

  it('with no curated entry, the family equity pick gets its harvest as before', () => {
    expect(movesOn(fam('INF000BAF0D1', BAF, { INF000BAF0D1: 'equity' }), 'INF000BAF0D1')).toContain('harvest_gain');
  });
  it('with a curated non-equity entry, no harvest: the pick still sets the tax figures', () => {
    const f = fam('INF277KA1EV6', NEW_FOF, { INF277KA1EV6: 'equity' });
    expect(f.securities.get('INF277KA1EV6')!.taxType).toBe('equity');
    expect(movesOn(f, 'INF277KA1EV6')).toEqual([]);
  });
});

describe('§5 the prompt lists funds held or sold this tax year', () => {
  const rs = (n: number) => Math.round(n * 100);
  const a: Member = { id: 'a', name: 'A', relation: 'self', age: 40, regime: 'new', type: 'person', income: [{ kind: 'salary', amount: rs(20_00_000), from: 'manual' }] };
  const HELD = 'INF000HLD001', SOLD = 'INF000SLD001', OLD = 'INF000OLD001', SGB = 'IN0020230001', TATA = 'INF277KA1EV6';
  const file: FundsFile = {
    date: '2026-12-01',
    funds: {
      [HELD]: { c: BAF, n: 'Example Balanced Advantage Fund' },
      [SOLD]: { c: NEW_FOF, n: 'Kotak Diversified Equity All Cap Omni FOF' },
      [OLD]: { c: BAF, n: 'Example Older Balanced Advantage Fund' },
      [TATA]: { c: NEW_FOF, n: 'Tata Multi Sector Passive FOF' },
    },
  };
  const sec = (isin: string, name: string, listed = false): Security => ({ isin, name, taxType: 'check', listed, price: rs(150), priceDate: '2026-12-01' });
  const t = (id: string, isin: string, date: string, side: 'buy' | 'sell', rupees: number) => ({ id, memberId: 'a', isin, date, side, qty: 1000 * QTY_SCALE, amount: rs(rupees), source: 't' });
  const build = (picks: Record<string, 'equity' | 'slab' | 'other_lt'>) => {
    const secs = withFunds([sec(HELD, 'Held BAF'), sec(SOLD, 'Sold FoF'), sec(OLD, 'Old BAF'), sec(SGB, 'SGB', true), sec(TATA, 'Tata FoF')], file, picks);
    return computeFamily({
      members: [a], securities: secs, positions: [],
      txns: [
        t('1', HELD, '2024-01-01', 'buy', 1_00_000),
        t('2', SOLD, '2024-01-01', 'buy', 1_00_000), t('3', SOLD, '2026-06-01', 'sell', 1_40_000),
        t('4', OLD, '2023-01-01', 'buy', 1_00_000), t('5', OLD, '2025-06-01', 'sell', 1_20_000),
        t('6', SGB, '2024-01-01', 'buy', 1_00_000),
        t('7', TATA, '2024-01-01', 'buy', 1_00_000),
      ],
    } as unknown as FamilyState, '2026-12-01', R);
  };

  it('held and sold-this-year funds still check, with the suggestion where one exists; not last year’s sale, not a gold bond', () => {
    const rows = fundsToCheck(build({}), 'a');
    expect(rows.map((r) => [r.isin, r.sold, r.suggested?.taxType ?? null])).toEqual([
      [HELD, false, null],
      [SOLD, true, 'other_lt'],
    ]);
  });
  it('an equity pick against the curated entry is listed with the entry, and holds back moves', () => {
    const rows = fundsToCheck(build({ [TATA]: 'equity' }), 'a');
    expect(rows.find((r) => r.isin === TATA)).toMatchObject({ curated: { taxType: 'other_lt', read: '2026-11' }, pick: 'equity', heldBack: true });
  });
  it('confirming the sold fund re-taxes the booked gain', () => {
    const before = build({}).booked.find((r) => r.isin === SOLD)!;
    const after = build({ [SOLD]: 'other_lt' }).booked.find((r) => r.isin === SOLD)!;
    expect([before.taxType, after.taxType]).toEqual(['check', 'other_lt']);
    expect(fundsToCheck(build({ [SOLD]: 'other_lt' }), 'a').map((r) => r.isin)).toEqual([HELD]);
  });
});

describe('§3 a disputed Equity pick gets no placement either (#91 review)', () => {
  // Made-up: the earner (₹30 L) holds 20,000 units of a balanced advantage fund; the parent has ₹3 L. Picked Equity.
  const rs = (n: number) => Math.round(n * 100);
  const person = (id: string, relation: 'self' | 'parent', inc: number): Member => ({ id, name: id.toUpperCase(), relation, age: relation === 'parent' ? 64 : 40, regime: 'new', type: 'person', income: [{ kind: 'other', amount: rs(inc), from: 'manual' }] } as Member);
  const run = (disputed: boolean) => {
    const fund: Security = { isin: 'INF000TEST09', name: 'Test Balanced Advantage Fund - Direct - Growth', taxType: 'equity', listed: false, category: 'Hybrid Scheme - Balanced Advantage', price: rs(150), taxTypeSource: 'user',
      ...(disputed ? { curated: { taxType: 'other_lt' as const, read: '2026-11', doc: 'SID' as const } } : {}) };
    const state = { members: [person('e', 'self', 30_00_000), person('p', 'parent', 3_00_000)], securities: [fund],
      txns: [{ id: 'b1', memberId: 'e', isin: fund.isin, date: '2026-10-01', side: 'buy' as const, qty: 20_000 * QTY_SCALE, amount: rs(20_000 * 100), source: 'Mutual fund CAS (CAMS / KFintech)', account: 'Folio 1' }] } as unknown as FamilyState;
    return computePlacement(state, computeFamily(state, '2026-11-24', R)).moves.map((m) => m.kind);
  };
  it('an undisputed Equity pick can be placed; a disputed one is not', () => {
    expect(run(false)).toContain('place_holding');
    expect(run(true)).toEqual([]);
  });
});

