import { describe, expect, it } from 'vitest';
import { directTwin } from './directTwin';
import type { Security } from './types';

const sec = (name: string, over: Partial<Security> = {}): Security => ({ isin: 'INF_REG', name, taxType: 'equity', listed: false, ...over });

describe('directTwin', () => {
  const funds = {
    INF_REG: { n: 'Axis Bluechip Fund - Regular Plan - Growth', c: 'Equity Scheme - Large Cap Fund' },
    INF_DIR: { n: 'Axis Bluechip Fund - Direct Plan - Growth', c: 'Equity Scheme - Large Cap Fund' },
    INF_DIR_IDCW: { n: 'Axis Bluechip Fund - Direct Plan - IDCW', c: 'Equity Scheme - Large Cap Fund' },
  };

  it('finds the direct plan of the same fund and option', () => {
    expect(directTwin(sec('Axis Bluechip Fund - Regular Plan - Growth'), funds)).toBe('INF_DIR');
    expect(directTwin(sec('Axis Bluechip Fund - Regular Plan IDCW', { option: 'idcw' }), funds)).toBe('INF_DIR_IDCW');
  });

  it('ambiguous twin: returns nothing when several funds match', () => {
    expect(directTwin(sec('Axis Bluechip Fund - Regular Plan - Growth'), { ...funds, INF_DIR2: { n: 'Axis Bluechip Fund - Direct Plan - Growth', c: 'x' } })).toBeUndefined();
  });

  it('returns nothing when there is no match', () => {
    expect(directTwin(sec('Other Fund - Regular Plan - Growth'), funds)).toBeUndefined();
    expect(directTwin(sec('Axis Bluechip Fund - Regular Plan - Growth'), {})).toBeUndefined();
  });
});

describe('directTwin from the kept plan (B4)', () => {
  const c = 'Equity Scheme - Flexi Cap Fund';
  const funds = {
    RG: { n: 'Example Fund', c, p: 'r' as const, o: 'growth' },
    DG: { n: 'Example Fund', c, p: 'd' as const, o: 'growth' },
    RI: { n: 'Example Fund', c, p: 'r' as const, o: 'idcw' },
    RIR: { n: 'Example Fund', c, p: 'r' as const, o: 'idcw reinvest' },
    DI: { n: 'Example Fund', c, p: 'd' as const, o: 'idcw' },
    DIR: { n: 'Example Fund', c, p: 'd' as const, o: 'idcw reinvest' },
    OG: { n: 'Other Fund', c, p: 'd' as const, o: 'growth' },
  };
  const held = (isin: string, name = 'Example Fund') => ({ isin, name, taxType: 'equity' as const, listed: false });

  it('a bare broker name finds the direct plan of the same name, option and ISIN column', () => {
    expect(directTwin(held('RG'), funds)).toBe('DG');
    expect(directTwin(held('RI'), funds)).toBe('DI');
    expect(directTwin(held('RIR'), funds)).toBe('DIR');
  });

  it('a direct plan, or a plan the file does not know, has no twin', () => {
    expect(directTwin(held('DG'), funds)).toBeUndefined();
    expect(directTwin(held('RG'), { RG: funds.RG, OG: funds.OG })).toBeUndefined();
  });

  it('two direct plans that fit give nothing', () => {
    expect(directTwin(held('RG'), { ...funds, DG2: { n: 'Example Fund', c, p: 'd' as const, o: 'growth' } })).toBeUndefined();
  });

  it('a held ISIN with no plan in the file falls back to the name rule', () => {
    expect(directTwin(held('ZZ', 'Example Fund - Regular Plan - Growth'), { DX: { n: 'Example Fund - Direct Plan - Growth', c } })).toBe('DX');
  });
});
