import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isBondLike, isShareIsin } from '../engine/isin';
import type { TaxType } from '../engine/types';
import { bondIsin, fundIsin, isinCheckDigit, isValidIsin, sgbIsin, shareIsin } from './isins';

describe('test ISIN helpers', () => {
  it('computes the ISO 6166 check digit (checked against a published non-Indian example)', () => {
    expect(isinCheckDigit('US037833100')).toBe('5');
    expect(isValidIsin('US0378331005')).toBe(true);
    expect(isValidIsin('US0378331004')).toBe(false);
  });

  it('makes valid ISINs that engine/isin.ts reads as the matching kind', () => {
    for (const tag of ['A', 'B', '7', 'Z9']) {
      const share = shareIsin(tag);
      const fund = fundIsin(tag);
      const sgb = sgbIsin(tag);
      const bond = bondIsin(tag);
      for (const isin of [share, fund, sgb, bond]) expect(isValidIsin(isin), isin).toBe(true);
      expect(isShareIsin(share), share).toBe(true);
      expect(fund.startsWith('INF') && !isShareIsin(fund) && !isBondLike(fund), fund).toBe(true);
      expect(isBondLike(sgb), sgb).toBe(true);
      expect(isBondLike(bond), bond).toBe(true);
    }
    expect(shareIsin('A')).toBe('INETSTA01019');
    expect(shareIsin('A')).not.toBe(shareIsin('B'));
  });

  it('refuses a tag that would not fit the issuer slot', () => {
    expect(() => shareIsin('')).toThrow();
    expect(() => shareIsin('abc')).toThrow();
    expect(() => shareIsin('ABC')).toThrow(); // would leave room to rebuild a real issuer code
  });
});

// The smoke tests load these saved families. A fixture ISIN the share rule misreads once failed 8 smoke runs while every
// unit test stayed green (#71), so check them here, where the mistake shows in seconds.
describe('e2e fixture ISINs', () => {
  const dir = join(__dirname, '../../e2e/fixtures');
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));

  it('finds the fixtures', () => expect(files.length).toBeGreaterThan(0));

  it.each(files)('%s: every security has a valid ISIN whose kind matches its tax type', (file) => {
    type Saved = { isin: string; taxType: TaxType; taxTypeSource?: string };
    const family = JSON.parse(readFileSync(join(dir, file), 'utf8')) as { securities: Saved[] };
    for (const { isin, taxType, taxTypeSource } of family.securities) {
      expect(isValidIsin(isin), `${isin} is not a valid ISIN`).toBe(true);
      const kind = isShareIsin(isin) ? 'share' : isin.startsWith('INF') ? 'fund' : 'bond-like';
      // A share is always equity. A gold bond or bond is check, unless the fixture keeps an older save that read it as a
      // share (taxTypeSource 'share'), which withFunds repairs. A fund can be any tax type: new and unsorted ones are check.
      const ok = kind === 'share' ? taxType === 'equity' : kind === 'bond-like' ? taxType === 'check' || taxTypeSource === 'share' : true;
      expect(ok, `${isin} reads as a ${kind} but is stored as ${taxType}`).toBe(true);
    }
  });
});
