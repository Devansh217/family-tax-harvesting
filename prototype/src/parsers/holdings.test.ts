import { describe, expect, it } from 'vitest';
import { readHoldings } from './holdings';
import type { CellSheet } from './soldLots';

// Made-up rows in Angel One's "Your Holding Details" layout, as saved from Numbers (no real account data).
const top = (title: string): string[][] => [
  ['Date of Download', '2026-11-22', '', ''],
  ['Client Name', 'Client Id', 'Relationship', ''],
  ['A PERSON', 'X000000', 'Self', ''],
  [title, '', '', ''],
];
const EQ_HEAD = ['Client ID', 'Company Name', 'ISIN', 'MarketCap', 'Sector', 'Total Quantity', 'Free Quantity', 'Unsettled Quantity', 'Margin Pledged Quantity', 'PayLater(MTF) Quantity', 'Unpaid(CUSA) Qty', 'Blocked_qty', 'Avg Trading Price', 'LTP', 'Invested Value', 'Market Value', 'Overall Gain/Loss', 'LTCG Quantity', 'LTCG Value', 'STCG Quantity', 'STCG Value'];
const workbook = (): CellSheet[] => [
  { sheet: 'Export Summary', rows: [
    ['This document was exported from Numbers. Each table was converted to an Excel worksheet.', '', '', ''],
    ['', 'Numbers Sheet Name', 'Numbers Table Name', 'Excel Worksheet Name'],
    ['Equity', '', '', ''], ['', 'Equity', 'Table 1', 'Equity'],
  ] },
  { sheet: 'Summary', rows: [...top('Overall Summary - All'), ['Asset', 'Count', 'Invested Value', 'Market Value as of 2026-11-22', 'Overall Gain/Loss', 'Overall Gain/Loss(%)'], ['Equity', '2', '30000.00', '36000.00', '6000.00', '20.00']] },
  { sheet: 'Equity', rows: [
    ...top('Summary of Equity Holdings'),
    ['Client ID', 'Total Equity Scrips', 'Invested Value', 'Market Value', 'Overall Gain/Loss', 'Overall Gain/Loss(%)'],
    ['X000000', '2', '30000.00', '36000.00', '6000.00', '20.00'],
    ['Equity Holdings Details'],
    EQ_HEAD,
    ['X000000', 'EXAMPLE INDUSTRIES LTD', 'INE000A01011', 'Large Cap', 'IT', '170', '170', '0', '0', '0', '0', '0', '100.00', '120.00', '17000.00', '20400.00', '3400.00', '150', '18000.00', '20', '2400.00'],
    ['X000000', 'SAMPLE SYSTEMS LTD', 'INE000B01019', 'Mid Cap', 'Auto', '10', '10', '0', '0', '0', '0', '0', '1300.00', '1560.00', '13000.00', '15600.00', '2600.00', '0', '0.00', '10', '15600.00'],
    ['Disclaimer: values are as of the last close.'],
  ] },
  { sheet: 'SGB', rows: [
    ...top('Summary of SGBs'),
    ['SGB Details'],
    ['Client ID', 'SGB Name', 'ISIN', 'Purchase mode', 'Total Quantity', 'Free Quantity', 'Unsettled Quantity', 'Avg Trading Price', 'LTP', 'Invested Value', 'Market Value', 'Overall Gain/Loss'],
    ['X000000', 'SGB EXAMPLE SERIES I', 'IN0020230085', 'Secondary', '4', '4', '0', '6000.00', '12000.00', '24000.00', '48000.00', '24000.00'],
  ] },
  { sheet: 'Mutual Funds', rows: [
    ...top('Summary of Mutual Funds'),
    ['Mutual Fund Details'],
    ['Client ID', 'Fund Name', 'ISIN', 'Units', 'Average NAV', 'NAV as on 2026-11-22', 'Invested Value', 'Market Value as on 2026-11-22', 'Overall Gain/Loss', 'XIRR %'],
    ['X000000', 'Example Flexi Cap Fund Direct Growth', 'INF000A01AB1', '2289.856', '35.12', '39.04', '80418.80', '89395.98', '8977.18', '11.16'],
  ] },
  { sheet: 'Bonds', rows: [
    ...top('Summary of Bonds'),
    ['Total', '', '0.00', '0.00', '0.00', '0.00'],
    ['Bond Details'],
    ['Client ID', 'Bond Name', 'ISIN', 'Units', 'Avg Trading Price', 'LTP', 'Invested Value', 'Market Value', 'Overall Gain/Loss'],
    ['X000000', 'EXAMPLE FINANCE 9% NCD', 'INE000A07011', '5', '1000.00', '1010.00', '5000.00', '5050.00', '50.00'],
  ] },
];

describe('readHoldings: a broker holdings workbook', () => {
  it('reads every holdings block by its header: shares with long-term units, gold bonds, funds and bonds', () => {
    const read = readHoldings(workbook());
    expect(read.confidence).toBe('high');
    if (read.confidence !== 'high') return;
    const r = read.result;
    expect(r.format).toBe('Broker holdings · Angel One');
    expect(r.skipped).toBe(0);
    expect(r.prices).toEqual([
      { isin: 'INE000A01011', name: 'EXAMPLE INDUSTRIES LTD', price: 120_00, priceDate: '2026-11-22', qty: 1_700_000, ltQty: 1_500_000, cost: 17_000_00 },
      { isin: 'INE000B01019', name: 'SAMPLE SYSTEMS LTD', price: 1560_00, priceDate: '2026-11-22', qty: 100_000, ltQty: 0, cost: 13_000_00 },
      { isin: 'IN0020230085', name: 'SGB EXAMPLE SERIES I', price: 12_000_00, priceDate: '2026-11-22', qty: 40_000, cost: 24_000_00 },
      { isin: 'INF000A01AB1', name: 'Example Flexi Cap Fund Direct Growth', price: 39_04, priceDate: '2026-11-22', qty: 22_898_560, cost: 80_418_80 },
      { isin: 'INE000A07011', name: 'EXAMPLE FINANCE 9% NCD', price: 1010_00, priceDate: '2026-11-22', qty: 50_000, cost: 5000_00 },
    ]);
    expect(r.warnings.join(' ')).toMatch(/2 shares, 1 gold bond, 1 fund and 1 bond read/);
  });

  it('a data row that does not read is never dropped silently: the file goes to the column screen', () => {
    const wb = workbook();
    wb[2]!.rows[8]![13] = ''; // the first share has no current price
    const read = readHoldings(wb);
    expect(read.confidence).toBe('medium');
    if (read.confidence !== 'medium') return;
    expect(read.preview.kind).toBe('holdings');
    expect(read.preview.header).toEqual(EQ_HEAD);
  });

  it('a bond with no current price is left out and counted, never guessed: it gets no moves anyway', () => {
    const wb = workbook();
    wb[5]!.rows[7]![5] = '0'; // the bond's LTP
    const read = readHoldings(wb);
    expect(read.confidence).toBe('high');
    if (read.confidence !== 'high') return;
    expect(read.result.prices.map((p) => p.isin)).not.toContain('INE000A07011');
    expect(read.result.warnings).toContain("1 bond has no current price in this file, so it's left out.");
    // Left out, it is still in the account: the file can't say what left, so it never trims.
    expect(read.result.skipped).toBe(1);
    // A share with no price still sends the file to the column screen.
    const share = workbook();
    share[2]!.rows[8]![13] = '0';
    expect(readHoldings(share).confidence).toBe('medium');
  });

  it('a row with no ISIN, or a fund row, never takes a long-term count: only a share ISIN can date its units', () => {
    const csv: CellSheet[] = [{ sheet: '', rows: [
      ['Holdings as on 22-11-2026'],
      ['Symbol', 'ISIN', 'Quantity', 'Avg Cost', 'LTP', 'LTCG Quantity'],
      ['SGBAUG28V', '', '40', '4500', '12000', '40'],
      ['EXAMPLEIND', '', '10', '100', '120', '10'],
      ['Example Flexi Cap Fund', 'INF000A01AB1', '100', '30', '40', '100'],
      ['EXAMPLE INDUSTRIES LTD', 'INE000A01011', '5', '100', '120', '5'],
    ] }];
    const read = readHoldings(csv);
    expect(read.confidence).toBe('high');
    if (read.confidence !== 'high') return;
    expect(read.result.prices.map((p) => [p.isin, p.ltQty])).toEqual([
      ['SYM:SGBAUG28V', undefined], ['SYM:EXAMPLEIND', undefined], ['INF000A01AB1', undefined], ['INE000A01011', 50_000],
    ]);
    expect(read.result.warnings.join(' ')).toMatch(/2 shares, 1 gold bond and 1 fund read/);
    // The no-ISIN share is why its units aren't dated, not a missing long-term column.
    expect(read.result.warnings.join(' ')).toMatch(/Some shares have no ISIN in this file/);
    expect(read.result.warnings.join(' ')).not.toMatch(/gives no long-term units/);
  });

  it('a file with no date is not read on its own: undated units could not decide what is held', () => {
    const wb = workbook().map((s) => ({ ...s, rows: s.rows.filter((r) => r[0] !== 'Date of Download').map((r) => r.map((c) => c.replace(/ as (on|of) 2026-11-22/, ''))) }));
    expect(readHoldings(wb).confidence).toBe('medium');
  });

  it('is low for a file with no holdings table, such as a tradebook', () => {
    const trades: CellSheet = { sheet: 'Trades', rows: [['Symbol', 'ISIN', 'Trade Date', 'Trade Type', 'Quantity', 'Price'], ['EXAMPLE', 'INE000A01011', '2026-05-04', 'buy', '5', '100']] };
    expect(readHoldings([trades]).confidence).toBe('low');
  });
});

describe("readHoldings: Angel One's own fund holdings statement", () => {
  const funds: CellSheet = { sheet: 'Fund Holdings', rows: [
    ['Angel One'], ['Client ID', 'X000000'], ['Holdings as on 20/11/2026'],
    ['Fund Name', 'ISIN', 'Category', 'Sub Category', 'Folio No', 'Source', 'Units', 'Invested Value', 'Value as on 20/11/2026', 'Average NAV', 'NAV as on 20/11/2026', 'Unrealized P&L', 'Unrealized P&L %'],
    ['Example Flexi Cap Fund', 'INF000A01AB1', 'Equity', 'Flexi Cap Fund', '123, 456', 'Angel One', '2289.856', '80418.8', '89395.98', '35.12', '39.04', '8977.18', '11.16'],
  ] };
  it('reads the same funds the fund-only reader did, dated by its title', () => {
    const read = readHoldings([funds]);
    expect(read.confidence).toBe('high');
    if (read.confidence !== 'high') return;
    expect(read.result.format).toBe('Broker holdings · Angel One');
    expect(read.result.prices).toEqual([
      { isin: 'INF000A01AB1', name: 'Example Flexi Cap Fund', price: 39_04, priceDate: '2026-11-20', qty: 22_898_560, cost: 80_418_80 },
    ]);
  });
});

describe('findIsin', () => {
  it('finds company, fund and government ISINs, never plain words', async () => {
    const { findIsin } = await import('./common');
    expect(findIsin('INE000A01011')).toBe('INE000A01011');
    expect(findIsin('Fund INF000A01AB1 growth')).toBe('INF000A01AB1');
    expect(findIsin('IN0020230085')).toBe('IN0020230085');
    expect(findIsin('INDUSTRIES LIMITED')).toBeNull();
    expect(findIsin('INTERNATIONAL')).toBeNull();
  });
});
