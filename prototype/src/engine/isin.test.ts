import { describe, expect, it } from 'vitest';
import { isShareIsin } from './isin';
import { withFunds } from './market';
import type { Security } from './types';

// Made-up ISINs in the real shapes: IN + issuer type + four issuer characters + two-digit security code + serial + check.
describe('isShareIsin', () => {
  it('is true for an equity share (INE, security code 01) and for a share named without an ISIN', () => {
    expect(isShareIsin('INE000A01011')).toBe(true);
    expect(isShareIsin('SYM:EXAMPLE INDUSTRIES')).toBe(true);
  });
  it('is true for listed REIT and InvIT units: §112A taxes business-trust units like shares', () => {
    expect(isShareIsin('INE000A25011')).toBe(true); // a REIT
    expect(isShareIsin('INE000A23013')).toBe(true); // an InvIT
  });
  it('is true for partly paid shares and DVRs (IN9…): §112A equity, so a booked gain on them uses the room', () => {
    expect(isShareIsin('IN9000A01013')).toBe(true);
  });
  it('is false for a gold bond named without an ISIN (an exchange symbol like SGBAUG28V, or its name)', () => {
    expect(isShareIsin('SYM:SGBAUG28V')).toBe(false);
    expect(isShareIsin('SYM:SGBAUG28V-GB')).toBe(false);
    expect(isShareIsin('SYM:SOVEREIGN GOLD BOND 2028 SERIES I')).toBe(false);
    expect(isShareIsin('SYM:SGB EXAMPLE SERIES I')).toBe(false);
  });
  it('is false for gold bonds in the other exchange spellings (#73)', () => {
    // NSE and BSE symbols as the exchanges list them: short months, no month, full months, letter or number suffixes.
    for (const sym of ['SGBDE31III', 'SGBD29VIII', 'SGBJ28VIII', 'SGBMR29XII', 'SGBNOV258', 'SGBDEC2512', 'SGB2016IIA', 'SGBMARCH30', 'SGBJUNE29A', 'SGBFEC27'])
      expect(isShareIsin(`SYM:${sym}`), sym).toBe(false);
    // Names with the words run together.
    expect(isShareIsin('SYM:2.50%GOLDBONDS2031SR-I')).toBe(false);
    expect(isShareIsin('SYM:SOVEREIGNGOLDBOND')).toBe(false);
  });
  it('keeps shares whose names hold "gold" or start with SGB but are no gold bond', () => {
    for (const sym of ['GOLDIAM', 'SKYGOLD', 'DECNGOLD', 'SHANTIGOLD', 'SGBL', 'SKY GOLD AND DIAMONDS'])
      expect(isShareIsin(`SYM:${sym}`), sym).toBe(true);
  });
  it('is false for gold bonds, government securities, bonds and funds', () => {
    expect(isShareIsin('IN0020230085')).toBe(false); // a sovereign gold bond
    expect(isShareIsin('IN1520180050')).toBe(false); // a state development loan
    expect(isShareIsin('INE000A07011')).toBe(false); // a company's debenture
    expect(isShareIsin('INE000A08019')).toBe(false); // a company's bond
    expect(isShareIsin('INF000A01AB1')).toBe(false); // a fund
  });
});

describe('withFunds repairs a non-share saved as a share', () => {
  const saved = (isin: string): Security => ({ isin, name: 'X', taxType: 'equity', listed: true, taxTypeSource: 'share' });
  it('a gold bond or bond saved as a listed share gets tax type check, so it never gets equity moves', () => {
    const [sgb, bond] = withFunds([saved('IN0020230085'), saved('INE000A07011')], null, {});
    expect(sgb).toMatchObject({ taxType: 'check', listed: true });
    expect(sgb!.taxTypeSource).toBeUndefined();
    expect(bond).toMatchObject({ taxType: 'check', listed: true });
  });
  it('a real share is left alone', () => {
    expect(withFunds([saved('INE000A01011')], null, {})[0]).toEqual(saved('INE000A01011'));
  });
  it('an Equity pick on a gold bond or bond is ignored: it would spend room the bond does not have (guardrail review, round 2)', () => {
    const plain = (isin: string): Security => ({ isin, name: 'X', taxType: 'check', listed: true });
    expect(withFunds([plain('IN0020230085')], null, { IN0020230085: 'equity' })[0]).toMatchObject({ taxType: 'check' });
    expect(withFunds([plain('INE000A07011')], null, { INE000A07011: 'equity' })[0]).toMatchObject({ taxType: 'check' });
    expect(withFunds([plain('SYM:SGBAUG28V')], null, { 'SYM:SGBAUG28V': 'equity' })[0]).toMatchObject({ taxType: 'check' });
    // A fund's Equity pick is the picker's whole point.
    expect(withFunds([plain('INF000A01AB1')], null, { INF000A01AB1: 'equity' })[0]).toMatchObject({ taxType: 'equity', taxTypeSource: 'user' });
  });
  it("the user's own tax type still wins", () => {
    expect(withFunds([saved('IN0020230085')], null, { IN0020230085: 'other_lt' })[0]).toMatchObject({ taxType: 'other_lt', taxTypeSource: 'user' });
  });
});
