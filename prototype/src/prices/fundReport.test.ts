import { describe, expect, it } from 'vitest';
import type { FundOverride } from '../engine/market';
import { fundTypeReport } from './fundReport';
import { parseAmfiFunds } from './parse';

// Made-up schemes and ISINs; only the headings are AMFI's.
const HEADER = 'Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date';
const nav = [
  HEADER,
  'Open Ended Schemes(Equity Scheme - Flexi Cap Fund)',
  '1;INF000A01AA1;-;Example Flexi Cap Fund;Direct Plan;Growth;31.2;10-Dec-2026',
  'Open Ended Schemes(Hybrid Scheme - Multi Asset Allocation)',
  '2;INF000B01AA1;INF000B01AB1;Example Multi Asset Fund;Direct Plan;IDCW;20.0;10-Dec-2026',
  '3;INF000B01AC1;-;Example Multi Asset Fund;Regular Plan;Growth;19.0;10-Dec-2026',
  '4;INF000C01AA1;-;Curated Multi Asset Fund;Direct Plan;Growth;15.0;10-Dec-2026',
  'Open Ended Schemes(Hybrid Scheme - Brand New Category)',
  '5;INF000D01AA1;-;Example New Category Fund;Direct Plan;Growth;10.0;10-Dec-2026',
].join('\n');
const override = (over: Partial<FundOverride>): FundOverride => ({
  scheme: 'Curated Multi Asset Fund', isins: ['INF000C01AA1'], taxType: 'equity',
  source: { doc: 'SID', url: 'https://example.com/sid.pdf', section: 'Taxation', read: '2026-11' }, note: 'Made up.', ...over,
});

describe('fund tax type report for the curator (#92)', () => {
  const funds = parseAmfiFunds(nav);
  const overrides = [
    override({}),
    override({ scheme: 'Old Wound Up Fund', isins: ['INF000E01AA1'] }),
    override({ scheme: 'Example Flexi Cap Fund', isins: ['INF000A01AA1'], source: { doc: 'SID', url: 'https://example.com/old.pdf', section: 'Taxation', read: '2025-12' } }),
  ];
  const report = fundTypeReport(funds, overrides, '2026-12-10');

  it('counts check ISINs with no override per heading, and names the schemes with the most plan options', () => {
    // The multi-asset heading is `check`: 3 ISINs of Example Multi Asset Fund, the curated one left out.
    expect(report).toContain('| Hybrid Scheme - Multi Asset Allocation | 3 |');
    expect(report).toMatch(/Example Multi Asset Fund \(3\)/);
    expect(report).not.toMatch(/Curated Multi Asset Fund \(/);
  });

  it('lists a heading AMFI added that the app does not know', () => {
    expect(report).toContain('Hybrid Scheme - Brand New Category');
    expect(report).toMatch(/New AMFI headings[^\n]*\n[\s\S]*- Hybrid Scheme - Brand New Category/);
  });

  it('lists override ISINs no longer in NAVAll and entries read 12 or more months ago', () => {
    expect(report).toMatch(/no longer in NAVAll[\s\S]*Old Wound Up Fund: INF000E01AA1/);
    expect(report).toMatch(/12 or more months ago[\s\S]*Example Flexi Cap Fund \(read 2025-12\)/);
    expect(report).not.toMatch(/Curated Multi Asset Fund \(read/);
  });

  it('says plainly when a part has nothing to report', () => {
    const clean = fundTypeReport(parseAmfiFunds([HEADER, 'Open Ended Schemes(Equity Scheme - Flexi Cap Fund)', '1;INF000A01AA1;-;Example Flexi Cap Fund;Direct Plan;Growth;31.2;10-Dec-2026'].join('\n')), [], '2026-12-10');
    expect(clean).toContain('None.');
    expect(clean).not.toContain('|');
  });
});
