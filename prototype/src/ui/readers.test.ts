import * as XLSX from 'xlsx';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cellText } from '../parsers';
import { readSpreadsheet, xlsRows } from './readers';

describe('xlsRows', () => {
  const tz = process.env.TZ;
  beforeAll(() => { process.env.TZ = 'Asia/Kolkata'; }); // east of Greenwich, where a local-midnight date reads a day early
  afterAll(() => { process.env.TZ = tz; });

  it('reads a date cell as the date it shows, not the day before', async () => {
    // Serial 46213 is 10 Jul 2026.
    const ws: XLSX.WorkSheet = { A1: { t: 'n', v: 46213, z: 'dd-mmm-yyyy' }, '!ref': 'A1' };
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Transactions Summary');
    const bytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'biff8' }) as ArrayBuffer);
    const [sheet] = await xlsRows(bytes);
    expect(cellText(sheet!.data[0]![0])).toBe('2026-07-10');
  });
});

describe('readSpreadsheet: a broker holdings file', () => {
  it('reads a holdings export as a statement on its own, without the column screen', async () => {
    const csv = [
      'Date of Download,2026-11-22',
      'Client ID,Company Name,ISIN,Total Quantity,Avg Trading Price,LTP,LTCG Quantity,STCG Quantity',
      'X000000,EXAMPLE INDUSTRIES LTD,INE000A01011,170,100.00,120.00,150,20',
      'X000000,SAMPLE SYSTEMS LTD,INE000B01019,10,1300.00,1560.00,0,10',
    ].join('\n');
    const read = await readSpreadsheet(new File([csv], 'holdings.csv', { type: 'text/csv' }));
    expect(read.kind).toBe('statement');
    if (read.kind !== 'statement') return;
    expect(read.result.prices.map((p) => [p.isin, p.qty, p.ltQty])).toEqual([['INE000A01011', 1_700_000, 1_500_000], ['INE000B01019', 100_000, 0]]);
  });
});
