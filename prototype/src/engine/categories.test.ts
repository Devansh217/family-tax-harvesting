import { describe, expect, it } from 'vitest';
import { classifyFund, isElss, KNOWN_AMFI_HEADINGS } from './categories';

describe('fund tax type from the AMFI category', () => {
  it('maps hybrid categories by tax treatment', () => {
    expect(classifyFund('Hybrid Scheme - Conservative Hybrid Fund', 'X Conservative Hybrid').taxType).toBe('slab');
    expect(classifyFund('Hybrid Schemes - Conservative Hybrid Fund', 'X Conservative Hybrid').taxType).toBe('slab');
    expect(classifyFund('Hybrid Scheme - Arbitrage Fund', 'X Arbitrage').taxType).toBe('equity');
    expect(classifyFund('Hybrid Schemes - Equity Savings Fund', 'X').taxType).toBe('equity');
    expect(classifyFund('Hybrid Scheme - Dynamic Asset Allocation or Balanced Advantage', 'X BAF').taxType).toBe('check');
    expect(classifyFund('Hybrid Schemes - Balanced Advantage Fund/ Dynamic Asset Allocation', 'X BAF').taxType).toBe('check');
    expect(classifyFund('Hybrid Scheme - Balanced Hybrid Fund', 'X').taxType).toBe('other_lt');
  });

  it('separates domestic equity index funds from the rest', () => {
    expect(classifyFund('Other Scheme - Index Funds', 'UTI Nifty 50 Index Fund').taxType).toBe('equity');
    expect(classifyFund('Index Funds - Equity Funds', 'UTI Nifty 50 Index Fund').taxType).toBe('equity');
    expect(classifyFund('Other Scheme - Index Funds', 'Motilal Oswal Nasdaq 100 Index').taxType).toBe('other_lt');
    expect(classifyFund('Other Scheme - Gold ETF', 'Nippon Gold BeES')).toEqual({ taxType: 'other_lt', listed: true, returnClass: 'gold' });
    expect(classifyFund('Exchange Traded Funds (ETFs) - Gold ETF', 'Nippon Gold BeES')).toEqual({ taxType: 'other_lt', listed: true, returnClass: 'gold' });
    expect(classifyFund('Exchange Traded Funds (ETFs) - Equity ETF', 'Nippon Nifty BeES')).toEqual({ taxType: 'equity', listed: true, returnClass: 'equity' });
  });

  it('#93: "us" is a whole word, so a fund house ending in "-us" is not read as overseas', () => {
    expect(classifyFund('Other Scheme - Index Funds', 'Taurus Nifty 50 Index Fund')).toEqual({ taxType: 'equity', listed: false, returnClass: 'equity' });
    // "US" as its own word still keeps an index fund out of domestic equity, wherever it sits in the name.
    expect(classifyFund('Other Scheme - Index Funds', 'X Nifty US Index Fund').taxType).not.toBe('equity');
    expect(classifyFund('Other Scheme - Index Funds', 'X Nifty Index Fund - US').taxType).not.toBe('equity');
  });

  it('#130: an equity index name with a debt part (G Sec, T-Bill, AAA) is never read as domestic equity', () => {
    // Made-up names of each shape, under the legacy headings where the name decides.
    for (const heading of ['Other Scheme - Index Funds', 'Exchange Traded Funds (ETFs) - Equity ETF', 'Other Scheme - Other ETFs']) {
      for (const name of [
        'X Nifty Midcap150 Plus 8-13 yr G Sec 70:30 Index Fund',
        'X Nifty 50 Plus G-Sec 50:50 Index Fund',
        'X Nifty 50 Plus GSec Index Fund',
        'X Nifty 50 Plus T-Bill 60:40 Index Fund',
        'X Nifty 50 Plus TBill Index Fund',
        'X Nifty 50 Plus Treasury Bills Index Fund',
        'X Nifty 50 Plus AAA PSU Bond Index Fund',
        'X BSE Sensex Plus AAA Corporate Index Fund',
        'X Nifty 50 Plus G-Securities 50:50 Index Fund',
        'X Nifty 50 Plus 8-13yr GSec2034 Index Fund',
        'X Nifty 50 Plus 5yrG-Sec Index Fund',
        'X Nifty 50 Plus AAA2030 Index Fund',
        // #160: dotted, spaced-out and spelt-out forms.
        'X Nifty 50 Plus G.Sec 50:50 Index Fund',
        'X Nifty 50 Plus G - Sec 50:50 Index Fund',
        'X Nifty 50 Plus T Bill 60:40 Index Fund',
        'X Nifty 50 Plus Government Securities Index Fund',
        'X Nifty 50 Plus Govt Securities Index Fund',
        'X Nifty 50 Plus 10yr Govt Index Fund',
        'X Nifty 50 Plus Corporate Debt Index Fund',
        'X Nifty 50 Plus 2030AAA Index Fund',
      ]) expect(classifyFund(heading, name).taxType, `${heading} / ${name}`).not.toBe('equity');
    }
    // Plain equity index names are unchanged, including "ESG Sector", which holds the letters "g sec".
    expect(classifyFund('Exchange Traded Funds (ETFs) - Equity ETF', 'X Nifty 100 ESG Sector Leaders ETF').taxType).toBe('equity');
    expect(classifyFund('Other Scheme - Index Funds', 'X Nifty 50 Index Fund').taxType).toBe('equity');
    expect(classifyFund('Other Scheme - Index Funds', 'X Nifty Midcap 150 Index Fund').taxType).toBe('equity');
  });

  it('debt, overseas and equity headings in both of AMFI’s naming styles', () => {
    expect(classifyFund('Debt Scheme - Liquid Fund', 'X')).toEqual({ taxType: 'slab', listed: false, returnClass: 'debt' });
    expect(classifyFund('Income/Debt Oriented Schemes - Liquid Fund', 'X').taxType).toBe('slab');
    expect(classifyFund('Index Funds - Debt Funds', 'X Nifty SDL Index').taxType).toBe('slab');
    expect(classifyFund('Exchange Traded Funds (ETFs) - Debt ETF', 'Bharat Bond ETF')).toMatchObject({ taxType: 'slab', listed: true });
    expect(classifyFund('Other Scheme - FoF Overseas', 'X')).toEqual({ taxType: 'other_lt', listed: false, returnClass: 'international' });
    expect(classifyFund('Overseas Fund of Funds - Fund of Funds investing overseas', 'X').taxType).toBe('other_lt');
    expect(classifyFund('Equity Schemes - ELSS- Tax Saver Fund', 'X').taxType).toBe('equity');
    expect(classifyFund('Equity Scheme - ELSS', 'X').taxType).toBe('equity');
  });

  it('every known AMFI heading maps, and an unknown one is check', () => {
    expect(KNOWN_AMFI_HEADINGS.length).toBeGreaterThan(80);
    for (const h of KNOWN_AMFI_HEADINGS) expect(classifyFund(h, 'x').taxType).toMatch(/^(equity|slab|other_lt|check)$/);
    expect(classifyFund('Something New', 'x').taxType).toBe('check');
    expect(classifyFund('Close Ended Schemes', 'x').taxType).toBe('check');
  });

  it('review: overseas funds filed under sectoral or thematic equity are check, not equity', () => {
    expect(classifyFund('Equity Scheme - Sectoral/ Thematic', 'ICICI Prudential US Bluechip Equity Fund').taxType).toBe('check');
    expect(classifyFund('Equity Schemes - Thematic Fund', 'Mirae Asset NYSE FANG+ ETF Fund of Fund').taxType).toBe('check');
    expect(classifyFund('Equity Schemes - Thematic Fund', 'X Global Innovation Fund').taxType).toBe('check');
    expect(classifyFund('Equity Scheme - Sectoral/ Thematic', 'X Banking & Financial Services Fund').taxType).toBe('equity');
  });
});

describe('isElss', () => {
  it('is true for every ELSS heading AMFI uses', () => {
    for (const h of ['ELSS', 'Equity Scheme - ELSS', 'Equity Schemes - ELSS- Tax Saver Fund']) expect(isElss(h)).toBe(true);
  });
  it('is false for other categories and for no category', () => {
    expect(isElss('Equity Scheme - Large Cap Fund')).toBe(false);
    expect(isElss(undefined)).toBe(false);
  });
});
