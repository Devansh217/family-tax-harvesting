import { describe, expect, it } from 'vitest';
import { computeFamily } from './engine/family';
import { FY_2026_27, rulesFor } from './engine/rules';
import { parseTablePreview, previewTable, readHoldings, type ParseResult } from './parsers';
import { sampleState } from './sample';
import { applyImport, importAddedNothing, emptyState, hasRealData, normalizeState, backupHadSeasonHelp, parseBackup, removeImport, removeMember, RESTORE_ALERTS_NOTE, setNoFiles, clearGiftAnswer, setGiftAnswer, setTermAnswer, type AppState } from './store';
import { ageOn } from './engine/dates';
import { QTY_SCALE } from './engine/types';
import { unitMismatches } from './ui/units';

const withMember = (): AppState => ({ ...emptyState(), members: [{ id: 'a', name: 'A', relation: 'self', age: 40, regime: 'new', income: [{ kind: 'other' as const, amount: 0 , from: 'manual' as const }]}] });
const parse = (csv: string) => { const p = previewTable(csv); return parseTablePreview(p, p.mapping, 'f.csv'); };

const tradebook = 'symbol,isin,trade_date,segment,trade_type,quantity,price\nINFY,INE009A01021,2024-03-12,EQ,buy,10,1500\nINFY,INE009A01021,2024-03-12,EQ,buy,10,1500';
const holdings = 'Instrument,Qty.,Avg. cost,LTP\nINFY,20,1500,1900\nTCS,5,3000,4400';

describe('importing', () => {
  it('keeps a fund statement’s plan, option and distributor on the security', () => {
    const r = (plan: 'regular' | 'direct', distributor?: string) => ({
      format: 'CAS', txns: [], warnings: [], skipped: 0,
      prices: [{ isin: 'INF879O01027', name: 'X Flexi', price: 100_00, plan, option: 'growth' as const, distributor }],
    });
    let s = applyImport(withMember(), 'a', 'cas.pdf', r('regular', 'ARN-12345'));
    expect(s.securities[0]).toMatchObject({ isin: 'INF879O01027', taxType: 'check', plan: 'regular', option: 'growth', distributor: 'ARN-12345' });
    s = applyImport(s, 'a', 'cas2.pdf', r('direct'));
    expect(s.securities[0]).toMatchObject({ plan: 'direct' });
    expect(s.securities[0]!.distributor).toBeUndefined();
  });

  it('keeps identical fills apart but ignores a repeated import of the same file', () => {
    let s = applyImport(withMember(), 'a', 'tb.csv', parse(tradebook));
    expect(s.txns).toHaveLength(2);
    s = applyImport(s, 'a', 'tb.csv', parse(tradebook));
    expect(s.txns).toHaveLength(2);
  });

  it('matches symbol-only holdings to ISINs from the trade history and prices them', () => {
    let s = applyImport(withMember(), 'a', 'tb.csv', parse(tradebook));
    s = applyImport(s, 'a', 'h.csv', parse(holdings), { openingDate: '2024-01-01' });
    expect(s.txns.find((t) => t.source.startsWith('Opening'))!.estimated).toBe(true);
    const infy = s.securities.find((x) => x.isin === 'INE009A01021')!;
    expect(infy.price).toBe(1900_00);
    // INFY already has history, so only TCS gets an estimated opening lot
    const opening = s.txns.filter((t) => t.source.startsWith('Opening'));
    expect(opening.map((t) => t.isin)).toEqual(['SYM:TCS']);
    expect(opening[0]!.amount).toBe(15_000_00);
  });

  it('a Zerodha holdings file alone gives a plan, whichever order the files come in', () => {
    const zerodha = {
      format: 'Zerodha holdings', txns: [], warnings: [], skipped: 0,
      prices: [{ isin: 'INE009A01021', name: 'INFY', price: 2000_00, qty: 5000_0000, ltQty: 5000_0000, cost: 50_00_000_00 }],
    };
    const tb = { format: 'Trade history · tb.xlsx', warnings: [], skipped: 0, prices: [],
      txns: [{ isin: 'INE009A01021', name: 'INFY', date: '2026-06-01', side: 'buy' as const, qty: 10_0000, amount: 18_000_00 }] };
    const opts = { account: 'Zerodha', openingDate: '2025-10-01' };
    const a = applyImport(applyImport(withMember(), 'a', 'h.xlsx', zerodha, opts), 'a', 'tb.xlsx', tb, opts);
    const b = applyImport(applyImport(withMember(), 'a', 'tb.xlsx', tb, opts), 'a', 'h.xlsx', zerodha, opts);
    expect(a.positions[0]).toMatchObject({ cost: 50_00_000_00, account: 'Zerodha' });
    const movesOf = (s: AppState) => computeFamily(s, '2026-11-22', FY_2026_27).moves.map((m) => [m.kind, m.qty, m.approx]);
    expect(movesOf(a)).toEqual(movesOf(b));
    expect(movesOf(a)[0]).toEqual(['harvest_gain', expect.any(Number), true]);
  });

  describe('holdings files are kept per import, so order and removal never trim shares still held', () => {
    const U = QTY_SCALE;
    // Synthetic shares X, Y and Z, bought at ₹1,000 and listed at ₹2,000 a share.
    const file = (date: string, rows: Array<[string, number]>) => ({
      format: 'Zerodha holdings', txns: [], skipped: 0, warnings: [],
      prices: rows.map(([isin, u]) => ({ isin, name: isin, price: 2000_00, priceDate: date, qty: u * U, cost: u * 1000_00, ltQty: u * U })),
    });
    const tb = (rows: Array<[string, number]>) => ({
      format: 'Trade history · tb.xlsx', skipped: 0, warnings: [], prices: [],
      txns: rows.map(([isin, u]) => ({ isin, name: isin, date: '2024-01-10', side: 'buy' as const, qty: u * U, amount: u * 1000_00 })),
    });
    const held = (s: AppState) => {
      const out: Record<string, number> = {};
      for (const [k, lots] of computeFamily(s, '2026-11-23', FY_2026_27).ledger.lots) {
        const q = lots.reduce((a, l) => a + l.qty, 0) / U;
        if (q) out[k.replace(/^a\|/, '')] = q;
      }
      return out;
    };
    const Z = 'Zerodha';
    const start = () => applyImport(withMember(), 'a', 'tb.xlsx', tb([['INEX', 10], ['INEY', 10]]), { account: Z });
    const nov = file('2026-11-20', [['INEX', 10], ['INEY', 10]]);
    const mar = file('2026-03-31', [['INEX', 10], ['INEZ', 5]]);

    it('a November file then a March file gives the same as March then November: the newest file decides', () => {
      const novMar = applyImport(applyImport(start(), 'a', 'nov.xlsx', nov, { account: Z }), 'a', 'mar.xlsx', mar, { account: Z });
      const marNov = applyImport(applyImport(start(), 'a', 'mar.xlsx', mar, { account: Z }), 'a', 'nov.xlsx', nov, { account: Z });
      expect(held(novMar)).toEqual({ 'INEX|Zerodha': 10, 'INEY|Zerodha': 10 });
      expect(held(marNov)).toEqual(held(novMar));
    });

    it('two accounts for one member each keep their own shares', () => {
      let s = start();
      s = applyImport(s, 'a', 'tb2.xlsx', tb([['INEX', 10]]), { account: 'Zerodha 2' });
      s = applyImport(s, 'a', 'h1.xlsx', file('2026-11-20', [['INEX', 10], ['INEY', 10]]), { account: Z });
      s = applyImport(s, 'a', 'h2.xlsx', file('2026-11-20', [['INEX', 10]]), { account: 'Zerodha 2' });
      expect(held(s)).toEqual({ 'INEX|Zerodha': 10, 'INEY|Zerodha': 10, 'INEX|Zerodha 2': 10 });
    });

    it('removing the newest file falls back to the previous file, intact', () => {
      const withMar = applyImport(start(), 'a', 'mar.xlsx', mar, { account: Z });
      const both = applyImport(withMar, 'a', 'nov.xlsx', nov, { account: Z });
      const novId = both.imports.at(-1)!.id;
      const back = removeImport(both, novId);
      // March lists X and Z: Y (not listed) left the account, Z is filled in from the file.
      expect(held(back)).toEqual({ 'INEX|Zerodha': 10, 'INEZ|Zerodha': 5 });
      expect(held(back)).toEqual(held(withMar));
    });

    it('unit checks read only the positions that count, per account', () => {
      const mismatchesOf = (s: AppState) => {
        const fam = computeFamily(s, '2026-11-23', FY_2026_27);
        const holdings = fam.members[0]!.holdings.map((h) => ({
          isin: h.isin, qty: h.qty, ltQty: h.lots.filter((l) => l.term === 'lt').reduce((a, l) => a + l.qty, 0), lots: h.lots,
        }));
        return unitMismatches('a', holdings, s.txns, fam.positions.filter((p) => p.memberId === 'a'));
      };
      // The March file's Z is not held (November decides): no "statement 5, history 0" line.
      const novMar = applyImport(applyImport(start(), 'a', 'nov.xlsx', nov, { account: Z }), 'a', 'mar.xlsx', mar, { account: Z });
      expect(mismatchesOf(novMar)).toEqual([]);
      // Two accounts with 10 each: each file matches its own account, not the member's 20.
      let s = start();
      s = applyImport(s, 'a', 'tb2.xlsx', tb([['INEX', 10]]), { account: 'Zerodha 2' });
      s = applyImport(s, 'a', 'h1.xlsx', file('2026-11-20', [['INEX', 10], ['INEY', 10]]), { account: Z });
      s = applyImport(s, 'a', 'h2.xlsx', file('2026-11-20', [['INEX', 10]]), { account: 'Zerodha 2' });
      expect(mismatchesOf(s)).toEqual([]);
    });

    it('a same-day download again replaces the earlier one: nothing is counted twice', () => {
      const first = applyImport(start(), 'a', 'nov.xlsx', nov, { account: Z });
      const again = applyImport(first, 'a', 'nov (1).xlsx', file('2026-11-20', [['INEX', 10], ['INEY', 6]]), { account: ' zerodha ' });
      expect(again.positions).toHaveLength(2);
      expect(held(again)).toEqual({ 'INEX|Zerodha': 10, 'INEY|Zerodha': 6 });
      // The identical file again adds nothing.
      expect(importAddedNothing(first, applyImport(first, 'a', 'nov (2).xlsx', nov, { account: Z }))).toBe(true);
    });
  });

  it('a tradebook sale that a Tax P&L also lists is kept, whichever file comes first', () => {
    // 8 bought in an older year's tradebook; 2 sold this year, listed by both the Tax P&L and this year's tradebook.
    const older = { format: 'Trade history · tb 24-25.xlsx', warnings: [], skipped: 0, prices: [],
      txns: [{ isin: 'INE372A01015', name: 'APARINDS', date: '2025-03-07', side: 'buy' as const, qty: 8 * QTY_SCALE, amount: 47_624_00 }] };
    const sale = { isin: 'INE372A01015', name: 'APARINDS', date: '2026-05-08', side: 'sell' as const, qty: 1 * QTY_SCALE, amount: 12_836_00 };
    const thisYear = { format: 'Trade history · tb CFY.xlsx', warnings: [], skipped: 0, prices: [], txns: [sale, { ...sale, amount: 12_837_00 }] };
    const pnl = { format: 'Zerodha Tax P&L · 2026-04-01 to 2026-11-22', warnings: [], skipped: 0, prices: [],
      txns: [{ ...sale, date: '2025-03-07', side: 'buy' as const, amount: 5_953_00 }, sale,
        { ...sale, date: '2025-03-07', side: 'buy' as const, amount: 5_953_00 }, { ...sale, amount: 12_837_00 }] };
    const opts = { account: 'Zerodha' };
    const held = (s: AppState) => computeFamily(s, '2026-12-04', FY_2026_27).members[0]!.holdings[0]!.qty / QTY_SCALE;
    const pnlFirst = [older, pnl, thisYear].reduce((s, f, i) => applyImport(s, 'a', `f${i}`, f, opts), withMember());
    const tradebookFirst = [older, thisYear, pnl].reduce((s, f, i) => applyImport(s, 'a', `f${i}`, f, opts), withMember());
    expect(held(pnlFirst)).toBe(6);
    expect(held(tradebookFirst)).toBe(6);
    // The same tradebook again still merges.
    expect(applyImport(pnlFirst, 'a', 'again', thisYear, opts).txns.length).toBe(pnlFirst.txns.length);
    // Removing the other file and importing this one again adds nothing: the sale is not saved twice.
    const drop = (s: AppState, name: string) => removeImport(s, s.imports.find((i) => i.fileName === name)!.id);
    expect(applyImport(drop(tradebookFirst, 'f1'), 'a', 'again', pnl, opts).txns.length).toBe(drop(tradebookFirst, 'f1').txns.length);
    expect(applyImport(drop(pnlFirst, 'f1'), 'a', 'again', thisYear, opts).txns.length).toBe(drop(pnlFirst, 'f1').txns.length);
  });

  it('a combined CAS keeps its demat rows as a snapshot, so broker shares are not counted twice', () => {
    const tb = { format: 'Trade history · tb.xlsx', warnings: [], skipped: 0, prices: [],
      txns: [{ isin: 'INE009A01021', name: 'INFY', date: '2024-06-01', side: 'buy' as const, qty: 63_0000, amount: 63_000_00 }] };
    const cas = { format: 'Combined CAS', txns: [], warnings: [], skipped: 0,
      prices: [{ isin: 'INE009A01021', name: 'INFY', price: 2000_00, priceDate: '2026-11-01', qty: 63_0000, demat: true }] };
    let s = applyImport(withMember(), 'a', 'tb.xlsx', tb, { account: 'Zerodha' });
    s = applyImport(s, 'a', 'cas.pdf', cas, { account: 'Demat (CAS)', openingDate: '2025-10-01' });
    expect(s.positions[0]).toMatchObject({ source: 'Demat CAS (NSDL / CDSL)' });
    // A position saved by an older combined import is replaced, not left beside the new one.
    const before = { ...s, positions: s.positions.map((p) => ({ ...p, source: 'Combined CAS' })) };
    expect(applyImport(before, 'a', 'cas2.pdf', cas, { account: 'Demat (CAS)' }).positions.map((p) => p.source)).toEqual(['Demat CAS (NSDL / CDSL)']);
    const h = computeFamily(s, '2026-11-22', FY_2026_27).members[0]!.holdings[0]!;
    expect(h.qty).toBe(63_0000);
  });

  it('re-importing a file whose names now match upgrades its trades instead of adding them again', () => {
    const row = (isin: string) => ({ date: '2024-06-01', isin, ref: 'SYM:EXAMPLE LTD', name: 'EXAMPLE LTD', side: 'buy' as const, qty: 10_0000, amount: 10_000_00 });
    const file = (isin: string) => ({ format: 'Trade history · Angel One', warnings: [], skipped: 0, prices: [], txns: [row(isin)] });
    let s = applyImport(withMember(), 'a', 'angel.xlsx', file('SYM:EXAMPLE LTD'), { account: 'Angel One' });
    s = applyImport(s, 'a', 'angel.xlsx', file('INE000A01011'), { account: 'Angel One' });
    expect(s.txns.map((t) => t.isin)).toEqual(['INE000A01011']);
    // And the other way round: a later import that could not match keeps the matched trade, once.
    s = applyImport(s, 'a', 'angel.xlsx', file('SYM:EXAMPLE LTD'), { account: 'Angel One' });
    expect(s.txns.map((t) => t.isin)).toEqual(['INE000A01011']);
  });

  it('a later file that matches a name also upgrades trades another file saved by that name', () => {
    const t = (isin: string, side: 'buy' | 'sell', date: string) => ({ date, isin, ref: 'SYM:EXAMPLE LTD', name: 'EXAMPLE LTD', side, qty: 10_0000, amount: 10_000_00 });
    const file = (txns: ReturnType<typeof t>[]) => ({ format: 'Trade history · Angel One', warnings: [], skipped: 0, prices: [], txns });
    let s = applyImport(withMember(), 'a', 'fy24.xlsx', file([t('SYM:EXAMPLE LTD', 'buy', '2024-06-01')]), { account: 'Angel One' });
    s = applyImport(s, 'a', 'fy26.xlsx', file([t('INE000A01011', 'sell', '2026-06-01')]), { account: 'Angel One' });
    expect(s.txns.map((x) => x.isin)).toEqual(['INE000A01011', 'INE000A01011']);
  });

  it('removing an import removes its transactions', () => {
    let s = applyImport(withMember(), 'a', 'tb.csv', parse(tradebook));
    s = removeImport(s, s.imports[0]!.id);
    expect(s.txns).toHaveLength(0);
  });
});

describe('sample family', () => {
  it('produces the numbers shown in the design', () => {
    const s = sampleState('2026-11-14');
    const fam = computeFamily(s, '2026-11-14', FY_2026_27);
    const by = (id: string) => fam.members.find((m) => m.member.id === id)!;
    expect(by('a').year.room.free).toBe(15_000_00);
    expect(by('m').year.room.free).toBe(1_05_000_00);
    expect(by('r').year.stNet).toBe(12_400_00);
    expect(by('k').year.bonus.free).toBe(4_00_000_00);
    expect(fam.moves.some((m) => m.kind === 'wait' && m.isin === 'INE040A01034')).toBe(true);
    expect(fam.moves.some((m) => m.kind === 'gift' && m.toId === 'k')).toBe(true);
    expect(fam.moves.some((m) => m.kind === 'gift' && m.toId === 'm')).toBe(false);
  });

  it('keeps its own dates in FY 2026-27 (#219)', () => {
    const s = sampleState('2026-12-03');
    expect(s.securities.every((x) => x.priceDate === '2026-11-13')).toBe(true);
    expect(s.txns.map((x) => x.date)).toContain('2026-07-15');
    expect(s.members.find((m) => m.id === 'a')!.dob).toBe('1988-06-15');
  });

  it('moves by whole tax years, so a later year shows the same plan (#219)', () => {
    const now = sampleState('2026-11-14'), later = sampleState('2027-06-10');
    expect(later.txns.map((x) => x.date)).toEqual(now.txns.map((x) => `${Number(x.date.slice(0, 4)) + 1}${x.date.slice(4)}`));
    expect(later.securities.every((x) => x.priceDate === '2027-11-13')).toBe(true);
    expect(later.members.find((m) => m.id === 'k')!.dob).toBe('2008-05-09');
    const fam = computeFamily(later, '2027-11-14', rulesFor('2027-11-14'));
    const by = (id: string) => fam.members.find((m) => m.member.id === id)!;
    expect(by('a').year.room.free).toBe(15_000_00);
    expect(by('m').year.room.free).toBe(1_05_000_00);
    expect(by('r').year.stNet).toBe(12_400_00);
    expect(by('k').year.bonus.free).toBe(4_00_000_00);
    expect(fam.moves.some((m) => m.kind === 'wait' && m.isin === 'INE040A01034')).toBe(true);
    expect(fam.moves.some((m) => m.kind === 'gift' && m.toId === 'k')).toBe(true);
  });
});

const rs = (n: number) => Math.round(n * 100);
/** A version-1 state as saved before the member profile change: otherIncome, incomeBand, security `kind`, undated ticks. */
function oldState(member: Record<string, unknown>, extra: Record<string, unknown> = {}, members?: Array<Record<string, unknown>>): AppState {
  return {
    ...emptyState(),
    members: (members ?? [{ id: 'm1', name: 'A', relation: 'self', age: 40, regime: 'new', ...member }]) as never,
    ...extra,
  } as AppState;
}

describe('migrating saved families', () => {
  it('migrates old income fields to income sources', () => {
    const s = normalizeState(oldState({ otherIncome: rs(8_00_000), incomeBand: '₹4–8 L (5%)' }))!;
    expect(s.members[0]!.income).toEqual([{ kind: 'other', amount: rs(8_00_000), from: 'band', band: '₹4–8 L (5%)' }]);
    expect(s.members[0]!.type).toBe('person');
    expect('otherIncome' in s.members[0]!).toBe(false);
    expect(normalizeState(oldState({ otherIncome: rs(3_00_000) }))!.members[0]!.income).toEqual([{ kind: 'other', amount: rs(3_00_000), from: 'manual' }]);
  });

  it('keeps "Nothing to import" only as true, and old families load without it', () => {
    // Saved before the answer existed: no key at all, before or after.
    expect('noFiles' in normalizeState(oldState({}))!.members[0]!).toBe(false);
    expect(normalizeState(oldState({ noFiles: true }))!.members[0]!.noFiles).toBe(true);
    // A backup or account copy is untrusted: anything but true is dropped.
    for (const bad of ['yes', 1, false, null, {}]) {
      expect('noFiles' in normalizeState(oldState({ noFiles: bad }))!.members[0]!).toBe(false);
    }
    expect(parseBackup(JSON.stringify(oldState({ noFiles: 'true' })))!.members[0]!.noFiles).toBeUndefined();
  });

  it('"Nothing to import" is set and cleared for one member', () => {
    const s = oldState({}, {}, [
      { id: 'a', name: 'A', relation: 'self', age: 40, regime: 'new' },
      { id: 'b', name: 'B', relation: 'parent', age: 66, regime: 'new' },
    ]);
    const on = setNoFiles(s, 'b', true);
    expect(on.members.map((m) => m.noFiles)).toEqual([undefined, true]);
    const off = setNoFiles(on, 'b', false);
    expect('noFiles' in off.members[1]!).toBe(false);
    expect(off.members[0]).toBe(s.members[0]);
  });

  it('keeps unknown income unknown', () => {
    expect(normalizeState(oldState({}))!.members[0]!.income).toBeUndefined();
  });

  it('links spouse, parents and children from manager-relative relations', () => {
    const s = normalizeState(oldState({}, {}, [
      { id: 'me', name: 'Me', relation: 'self', age: 40, regime: 'new' },
      { id: 'w', name: 'W', relation: 'spouse', age: 38, regime: 'new' },
      { id: 'f', name: 'F', relation: 'parent', age: 66, regime: 'new' },
      { id: 'mo', name: 'Mo', relation: 'parent', age: 63, regime: 'new' },
      { id: 'c', name: 'C', relation: 'child_minor', age: 9, regime: 'new' },
    ]))!;
    const by = (id: string) => s.members.find((m) => m.id === id)!;
    expect(by('me').spouseId).toBe('w');
    expect(by('w').spouseId).toBe('me');
    expect(by('me').parentIds).toEqual(['f', 'mo']);
    expect(by('f').spouseId).toBe('mo');
    expect(by('mo').spouseId).toBe('f');
    expect(by('c').parentIds).toEqual(['me', 'w']);
  });

  it('does not guess parents are married when there are three', () => {
    const s = normalizeState(oldState({}, {}, [
      { id: 'me', name: 'Me', relation: 'self', age: 40, regime: 'new' },
      { id: 'p1', name: 'P1', relation: 'parent', age: 66, regime: 'new' },
      { id: 'p2', name: 'P2', relation: 'parent', age: 63, regime: 'new' },
      { id: 'p3', name: 'P3', relation: 'parent', age: 70, regime: 'new' },
    ]))!;
    expect(s.members.find((m) => m.id === 'p1')!.spouseId).toBeUndefined();
  });

  it('prefixes old move ticks with the tax year', () => {
    expect(normalizeState(oldState({}, { done: { 'harvest_gain|m1|INE1|': true, 'FY 2026-27|wait|m1|INE2|': true } }))!.done)
      .toEqual({ 'FY 2026-27|harvest_gain|m1|INE1|': true, 'FY 2026-27|wait|m1|INE2|': true });
  });

  it('old family without confirmedSips loads with an empty list', () => {
    expect(normalizeState(oldState({}))!.confirmedSips).toEqual([]);
    const ok = { memberId: 'm1', isin: 'INF000TEST01', monthly: 10_000_00, confirmedAt: '2026-11-01' };
    const bad = [{ memberId: 'm1', isin: 'INF1', monthly: -5, confirmedAt: '2026-11-01' }, { memberId: 'm1', monthly: 5, confirmedAt: '2026-11-01' }, { memberId: 'm1', isin: 'INF1', monthly: 5, confirmedAt: 'soon' }];
    expect(normalizeState(oldState({}, { confirmedSips: [ok, ...bad] }))!.confirmedSips).toEqual([ok]);
  });

  it('normalizeState keeps termAnswers and defaults to none', () => {
    expect(normalizeState(oldState({}))!.termAnswers).toEqual([]);
    const termAnswers = [{ memberId: 'm1', account: 'Zerodha', isin: 'INE1', sellDate: '2026-04-10', term: 'st' as const }];
    expect(normalizeState(oldState({}, { termAnswers }))!.termAnswers).toEqual(termAnswers);
    // Answers with no account, no valid term or buy date, or no sale date are dropped.
    const bad = [
      { memberId: 'm1', isin: 'INE1', sellDate: '2026-04-10', term: 'st' },
      { memberId: 'm1', account: 'Zerodha', isin: 'INE1', sellDate: '2026-04-10', term: 'short' },
      { memberId: 'm1', account: 'Zerodha', isin: 'INE1', sellDate: '2026-04-10', buyDate: 'soon' },
      { memberId: 'm1', account: 'Zerodha', isin: 'INE1', term: 'lt' },
    ];
    const dated = { memberId: 'm1', account: 'Zerodha', isin: 'INE1', sellDate: '2026-04-10', buyDate: '2025-01-02' };
    expect(normalizeState(oldState({}, { termAnswers: [...bad, ...termAnswers, dated] }))!.termAnswers).toEqual([...termAnswers, dated]);
    // A backup with term answers that are not a list of objects is refused.
    const backup = (termAnswers: unknown) => JSON.stringify({ version: 1, members: [{ id: 'm1', name: 'A', relation: 'self', age: 40, regime: 'new' }], termAnswers });
    expect(parseBackup(backup(termAnswers))!.termAnswers).toEqual(termAnswers);
    expect(parseBackup(backup('st'))).toBeNull();
  });

  it('normalizeState never throws on term answers that are not a list of objects (an account copy is not checked like a backup)', () => {
    const ok = { memberId: 'm1', account: 'Zerodha', isin: 'INE1', sellDate: '2026-04-10', term: 'lt' as const };
    expect(normalizeState(oldState({}, { termAnswers: [null, ok, 'st', 3] }))!.termAnswers).toEqual([ok]);
    expect(normalizeState(oldState({}, { termAnswers: {} }))!.termAnswers).toEqual([]);
    expect(normalizeState(oldState({}, { termAnswers: 'st' }))!.termAnswers).toEqual([]);
    expect(normalizeState(oldState({}, { termAnswers: null }))!.termAnswers).toEqual([]);
  });

  it('setTermAnswer keeps one answer per sale, matching the account whatever its spaces and case; no term or date clears it', () => {
    const a = { memberId: 'm1', account: 'Zerodha', isin: 'INE1', sellDate: '2026-04-10', term: 'st' as const };
    const other = { ...a, isin: 'INE2', term: 'lt' as const };
    const s1 = setTermAnswer({ ...withMember(), termAnswers: [other] }, a);
    expect(s1.termAnswers).toEqual([other, a]);
    const dated = { memberId: 'm1', account: ' zerodha ', isin: 'INE1', sellDate: '2026-04-10', buyDate: '2025-01-02' };
    expect(setTermAnswer(s1, dated).termAnswers).toEqual([other, dated]);
    expect(setTermAnswer(s1, { memberId: 'm1', account: 'ZERODHA', isin: 'INE1', sellDate: '2026-04-10' }).termAnswers).toEqual([other]);
  });

  it('held answers (#180): kept with a buy date, dropped without one; one per share and account, separate from sale answers', () => {
    const held = { memberId: 'm1', account: 'Zerodha', isin: 'INE1', sellDate: '2026-12-05', buyDate: '2025-12-05', held: true as const };
    const noDate = { memberId: 'm1', account: 'Zerodha', isin: 'INE1', sellDate: '2026-12-05', term: 'lt', held: true };
    const notTrue = { ...held, held: 'yes' };
    expect(normalizeState(oldState({}, { termAnswers: [held, noDate, notTrue] }))!.termAnswers).toEqual([held]);
    const sale = { memberId: 'm1', account: 'Zerodha', isin: 'INE1', sellDate: '2026-12-05', term: 'st' as const };
    const s1 = setTermAnswer(setTermAnswer(withMember(), sale), held);
    expect(s1.termAnswers).toEqual([sale, held]);
    // Answered again on another day: replaces the held answer only.
    const later = { ...held, account: 'ZERODHA ', sellDate: '2026-12-09' };
    expect(setTermAnswer(s1, later).termAnswers).toEqual([sale, later]);
    expect(setTermAnswer(s1, { ...held, buyDate: undefined }).termAnswers).toEqual([sale]);
  });

  it('migrates saved security kinds to tax types', () => {
    const s = normalizeState(oldState({}, { securities: [
      { isin: 'INE1', name: 'S', kind: 'equity' }, { isin: 'INF1', name: 'F', kind: 'equity_mf' }, { isin: 'INF2', name: 'D', kind: 'other' },
    ] }))!;
    expect(s.securities[0]).toEqual({ isin: 'INE1', name: 'S', taxType: 'equity', listed: true, taxTypeSource: 'share' });
    expect(s.securities[1]).toEqual({ isin: 'INF1', name: 'F', taxType: 'equity', listed: false });
    expect(s.securities[2]).toEqual({ isin: 'INF2', name: 'D', taxType: 'check', listed: false });
  });

  it('an equity-only family saved before the change keeps its tax figures', () => {
    // Review Focus #1. Figures recorded from the engine before the member change (sample family, 15 Nov 2026).
    const old = sampleState('2026-11-15');
    const legacy = { a: rs(30_00_000), m: rs(18_00_000), r: rs(4_60_000), s: rs(4_20_000), k: 0 } as Record<string, number>;
    const saved = oldState({}, {
      ...old,
      members: old.members.map(({ income: _i, type: _t, ...m }) => ({ ...m, otherIncome: legacy[m.id] })),
      securities: old.securities.map(({ taxType: _t, listed, taxTypeSource: _s, ...x }) => ({ ...x, kind: x.isin.startsWith('INF') ? 'equity_mf' : 'equity', ...(listed ? {} : {}) })),
    });
    const fam = computeFamily(normalizeState(saved)!, '2026-11-15', FY_2026_27);
    const got = fam.members.map((v) => [v.member.id, v.year.tax, v.year.room.free, v.year.bonus.free, v.plan.tax]);
    expect(got).toEqual([['a', 0, 15_000_00, 0, 0], ['m', 0, 1_05_000_00, 0, 0], ['r', 2_579_00, 1_25_000_00, 0, 2_579_00], ['s', 0, 1_25_000_00, 0, 0], ['k', 0, 1_25_000_00, 4_00_000_00, 0]]);
  });

  it('holdings saved before files were dated never trim', () => {
    // Saved before canTrim / asOf: a Zerodha holdings file lists only Y, the history also holds X.
    const saved = oldState({}, {
      members: [{ id: 'a', name: 'A', relation: 'self', age: 40, regime: 'new' }],
      securities: [{ isin: 'INE000000001', name: 'X', kind: 'equity' }, { isin: 'INE000000002', name: 'Y', kind: 'equity' }],
      txns: [{ id: 't1', memberId: 'a', isin: 'INE000000001', date: '2025-01-10', side: 'buy', qty: 10 * QTY_SCALE, amount: rs(10_000), source: 'Trade history · tb.xlsx', account: 'Zerodha', importId: 'i1' }],
      positions: [{ memberId: 'a', isin: 'INE000000002', qty: 5 * QTY_SCALE, ltQty: 5 * QTY_SCALE, cost: rs(5_000), account: 'Zerodha', source: 'Zerodha holdings', importId: 'i2' }],
    });
    const fam = computeFamily(normalizeState(saved)!, '2026-11-22', FY_2026_27);
    expect(fam.members[0]!.holdings.find((h) => h.isin === 'INE000000001')!.qty).toBe(10 * QTY_SCALE);
  });

  it('a family saved with guessed fund lots from a holdings file keeps its units, never more than the file', () => {
    // Today's shape: positions without canTrim / asOf, and the guessed lots the import saved for them.
    const F = 'INF000000001', G = 'INF000000002';
    const lot = (isin: string, units: number, costRs: number) => ({
      id: `a|${isin}|opening|i2`, memberId: 'a', isin, date: '2025-10-01', side: 'buy', qty: units * QTY_SCALE, amount: rs(costRs),
      source: 'Opening balance (estimated date)', importId: 'i2', account: 'Zerodha', estimated: true,
    });
    const position = (isin: string, units: number, costRs: number) => ({ memberId: 'a', isin, qty: units * QTY_SCALE, cost: rs(costRs), account: 'Zerodha', source: 'Zerodha holdings', importId: 'i2' });
    const saved = oldState({}, {
      members: [{ id: 'a', name: 'A', relation: 'self', age: 40, regime: 'new' }],
      securities: [{ isin: F, name: 'F', kind: 'equity_mf' }, { isin: G, name: 'G', kind: 'equity_mf' }],
      // F: the tradebook, imported after the holdings file, explains 40 of the file's 100 units.
      txns: [lot(F, 100, 5_000), lot(G, 50, 2_500),
        { id: 't1', memberId: 'a', isin: F, date: '2026-06-01', side: 'buy', qty: 40 * QTY_SCALE, amount: rs(2_400), source: 'Trade history · tb.xlsx', account: 'Zerodha', importId: 'i3' }],
      positions: [position(F, 100, 5_000), position(G, 50, 2_500)],
    });
    const fam = computeFamily(normalizeState(saved)!, '2026-11-22', FY_2026_27);
    const held = (isin: string) => fam.members[0]!.holdings.find((h) => h.isin === isin)?.qty;
    expect(held(F)).toBe(100 * QTY_SCALE); // was 140 before: the saved lot and the tradebook stacked
    expect(held(G)).toBe(50 * QTY_SCALE);
  });

  it('a family saved with two holdings imports keeps a fund only the older one lists', () => {
    // Today's shape, no canTrim / asOf: import i1 listed funds F and G (G saved a guessed lot), import i2 lists only F.
    const F = 'INF000000001', G = 'INF000000002';
    const position = (isin: string, units: number, costRs: number, importId: string) => ({ memberId: 'a', isin, qty: units * QTY_SCALE, cost: rs(costRs), account: 'Zerodha', source: 'Zerodha holdings', importId });
    const saved = oldState({}, {
      members: [{ id: 'a', name: 'A', relation: 'self', age: 40, regime: 'new' }],
      securities: [{ isin: F, name: 'F', kind: 'equity_mf' }, { isin: G, name: 'G', kind: 'equity_mf' }],
      txns: [{ id: `a|${G}|opening|i1`, memberId: 'a', isin: G, date: '2025-10-01', side: 'buy', qty: 50 * QTY_SCALE, amount: rs(2_500), source: 'Opening balance (estimated date)', importId: 'i1', account: 'Zerodha', estimated: true }],
      positions: [position(G, 50, 2_500, 'i1'), position(F, 100, 5_000, 'i2')],
    });
    const fam = computeFamily(normalizeState(saved)!, '2026-11-22', FY_2026_27);
    const held = (isin: string) => fam.members[0]!.holdings.find((h) => h.isin === isin)?.qty;
    expect(held(G)).toBe(50 * QTY_SCALE);
    expect(held(F)).toBe(100 * QTY_SCALE);
  });

  it('applyImport no longer saves a guessed lot for a Zerodha holdings file; other formats still do', () => {
    const fund = { isin: 'INF000000001', name: 'F', price: 50_00, priceDate: '2026-11-20', qty: 100_0000, cost: 5_000_00 };
    const zerodha = { format: 'Zerodha holdings', txns: [], warnings: [], skipped: 0, prices: [fund] };
    const s = applyImport(withMember(), 'a', 'h.xlsx', zerodha, { account: 'Zerodha', openingDate: '2025-10-01' });
    expect(s.txns).toEqual([]);
    expect(s.positions).toHaveLength(1);
    const other = applyImport(withMember(), 'a', 'h.csv', { ...zerodha, format: 'Holdings · h.csv' }, { account: 'Groww', openingDate: '2025-10-01' });
    expect(other.txns.map((t) => t.id)).toEqual([expect.stringMatching(/^a\|INF000000001\|opening\|/)]);
  });

  it('works out age on a date from date of birth, else the stored age', () => {
    const m = { id: 'x', name: 'X', relation: 'self' as const, age: 50, regime: 'new' as const, type: 'person' as const };
    expect(ageOn({ ...m, dob: '1966-11-16' }, '2026-11-15')).toBe(59);
    expect(ageOn({ ...m, dob: '1966-11-15' }, '2026-11-15')).toBe(60);
    expect(ageOn(m, '2026-11-15')).toBe(50);
  });
});

describe('review: restoring a backup', () => {
  it('migrates an old-shape backup instead of loading it raw', () => {
    const { taxTypeOverrides: _t, recommendations: _r, ...old } = emptyState();
    const text = JSON.stringify({ ...old, members: [{ id: 'a', name: 'A', relation: 'self', age: 40, regime: 'new', otherIncome: 100 }], securities: [{ isin: 'INF1', name: 'F', kind: 'equity_mf' }] });
    const s = parseBackup(text)!;
    expect(s.taxTypeOverrides).toEqual({});
    expect(s.recommendations).toEqual([]);
    expect(s.securities[0]).toMatchObject({ taxType: 'equity', listed: false });
  });
  it('a restore turns harvest season help off, and the family is told when it had been on', () => {
    const on = JSON.stringify({ ...emptyState(), alerts: { seasonHelp: true, chosen: true } });
    expect(parseBackup(on)!.alerts).toEqual({ seasonHelp: false, chosen: false });
    expect(backupHadSeasonHelp(on)).toBe(true);
    expect(backupHadSeasonHelp(JSON.stringify(emptyState()))).toBe(false);
    expect(backupHadSeasonHelp('not json')).toBe(false);
    expect(RESTORE_ALERTS_NOTE).toBe('Harvest season help is off after a restore; turn it on in Account.');
  });
  it('rejects a file that is not a backup', () => {
    expect(parseBackup('{"hello":1}')).toBeNull();
    expect(parseBackup('not json')).toBeNull();
  });
  it('security review: rejects a backup whose lists or members have the wrong shape, instead of loading it and crashing', () => {
    expect(parseBackup('{"version":1,"members":[{"id":"a","name":"x"}],"txns":"oops"}')).toBeNull();
    expect(parseBackup('{"version":1,"members":[null]}')).toBeNull();
    expect(parseBackup('{"version":1,"members":[{"id":1,"name":"x"}]}')).toBeNull();
    expect(parseBackup('{"version":1,"members":[],"done":[]}')).toBeNull();
    expect(parseBackup('[1]')).toBeNull();
  });
  it('security review: a backup without trade lists loads with empty ones', () => {
    const s = parseBackup('{"version":1,"members":[{"id":"a","name":"A","relation":"self","age":40,"regime":"new"}]}')!;
    expect(s.txns).toEqual([]);
    expect(s.imports).toEqual([]);
    expect(hasRealData(s)).toBe(false);
  });

  it('applyImport marks holdings positions canTrim only when dated, complete and ISIN-matched', () => {
    const file = (priceDate: string | undefined, skipped = 0, isin = 'INE000000001') => ({
      format: 'Zerodha holdings', txns: [], warnings: [], skipped,
      prices: [{ isin, name: 'EXAMPLE', price: 120_00, priceDate, qty: 5_0000, ltQty: 5_0000, cost: 500_00 }],
    });
    const trim = (f: ReturnType<typeof file>) => applyImport(withMember(), 'a', 'h.xlsx', f, { account: 'Zerodha' }).positions.map((p) => [p.asOf, p.canTrim]);
    expect(trim(file('2026-11-22'))).toEqual([['2026-11-22', true]]);
    expect(trim(file(undefined))).toEqual([[undefined, false]]);
    expect(trim(file('2026-11-22', 1))).toEqual([['2026-11-22', false]]);
    expect(trim(file('2026-11-22', 0, 'SYM:EXAMPLE'))).toEqual([['2026-11-22', false]]);
  });
});


describe('an import that adds nothing', () => {
  it('is spotted for the same tradebook or the same holdings file again, not for new data', () => {
    const opts = { account: 'Zerodha' };
    const run = (s: AppState, csv: string) => { const n = applyImport(s, 'a', 'f.csv', parse(csv), opts); return [n, importAddedNothing(s, n)] as const; };
    const [s1, first] = run(withMember(), tradebook);
    expect(first).toBe(false);
    const [s2, again] = run(s1, tradebook);
    expect(again).toBe(true);
    const more = tradebook + '\nINFY,INE009A01021,2024-04-01,EQ,buy,5,1600';
    expect(run(s2, more)[1]).toBe(false);
    const [h1] = run(s2, holdings);
    expect(run(h1, holdings)[1]).toBe(true);
  });
});

describe('a fund statement’s period end', () => {
  const cas = (statementTo?: string, statementFrom = '2020-04-01') => ({
    format: 'Mutual fund CAS (CAMS / KFintech)', warnings: [], skipped: 0, prices: [], statementFrom, statementTo, statementAccounts: ['Folio 1/2'],
    txns: [{ isin: 'INF879O01027', name: 'PPFAS', date: '2025-06-01', side: 'buy' as const, qty: 10_0000, amount: 1_000_00, account: 'Folio 1/2' }],
  });

  it('is kept on the import record, and a newer statement with no new trades is not "nothing new"', () => {
    const s1 = applyImport(withMember(), 'a', 'oct.pdf', cas('2026-10-15'), {});
    expect(s1.imports[0]).toMatchObject({ statementFrom: '2020-04-01', statementTo: '2026-10-15', accounts: ['Folio 1/2'] });
    const s2 = applyImport(s1, 'a', 'nov.pdf', cas('2026-11-15'), {});
    expect(importAddedNothing(s1, s2)).toBe(false);
    expect(importAddedNothing(s2, applyImport(s2, 'a', 'nov (2).pdf', cas('2026-11-15'), {}))).toBe(true);
    // A statement with a gap before it moves no date, so it is still nothing new.
    expect(importAddedNothing(s1, applyImport(s1, 'a', 'gap.pdf', cas('2026-11-15', '2026-11-01'), {}))).toBe(true);
  });

  it('a statement with no period end, or one past today, adds no date to the record', () => {
    for (const r of [cas(), cas('2999-12-31')]) {
      const s = applyImport(withMember(), 'a', 'x.pdf', r, {});
      expect(s.imports[0]).not.toHaveProperty('statementTo');
      expect(s.imports[0]).not.toHaveProperty('accounts');
    }
  });

  it('a backup with a malformed period is loaded without it', () => {
    const rec = { id: 'i', memberId: 'a', fileName: 'x', format: 'f', at: '', txns: 0, prices: 0, warnings: [] };
    const bad = parseBackup(JSON.stringify({ ...withMember(), imports: [{ ...rec, statementFrom: '2020-04-01', statementTo: '2026-11-15', accounts: 5 }, { ...rec, id: 'j', statementFrom: 1, statementTo: '2999-12-31', accounts: ['Folio 1/2'] }] }))!;
    for (const i of bad.imports) for (const k of ['statementFrom', 'statementTo', 'accounts']) expect(i).not.toHaveProperty(k);
    const good = parseBackup(JSON.stringify({ ...withMember(), imports: [{ ...rec, statementFrom: '2020-04-01', statementTo: '2026-11-15', accounts: ['Folio 1/2'] }] }))!;
    expect(good.imports[0]).toMatchObject({ statementTo: '2026-11-15', accounts: ['Folio 1/2'] });
  });
});

describe('a tradebook keeps its own span per account (#225)', () => {
  const tb = (dates: string[]) => ({
    format: 'Trade history (Zerodha)', warnings: [], skipped: 0, prices: [],
    txns: dates.map((date) => ({ isin: 'INE002A01018', name: 'Example', date, side: 'buy' as const, qty: 10_000, amount: 1_000_00 })),
  });

  it('from every row, including ones already held, so the span is the same in either import order', () => {
    const old = tb(['2025-06-01']), full = tb(['2025-06-01', '2026-03-20', '2026-11-20']);
    const a = applyImport(applyImport(withMember(), 'a', 'old.csv', old, { account: 'Zerodha' }), 'a', 'full.csv', full, { account: 'Zerodha' });
    const b = applyImport(applyImport(withMember(), 'a', 'full.csv', full, { account: 'Zerodha' }), 'a', 'old.csv', old, { account: 'Zerodha' });
    const spans = (s: typeof a) => s.imports.map((i) => i.tradeSpans).sort((x, y) => (x![0]!.to < y![0]!.to ? -1 : 1));
    expect(spans(a)).toEqual([[{ account: 'Zerodha', from: '2025-06-01', to: '2025-06-01' }], [{ account: 'Zerodha', from: '2025-06-01', to: '2026-11-20' }]]);
    expect(spans(b)).toEqual(spans(a));
  });

  it('a backup with a malformed span is loaded without it; a good one is kept', () => {
    const rec = { id: 'i', memberId: 'a', fileName: 'x', format: 'Trade history (Zerodha)', at: '', txns: 0, prices: 0, warnings: [] };
    const bad = parseBackup(JSON.stringify({ ...withMember(), imports: [{ ...rec, tradeSpans: [{ account: 'Z', from: '2026-11-20', to: '2026-01-01' }] }, { ...rec, id: 'j', tradeSpans: 'x' }] }))!;
    for (const i of bad.imports) expect(i).not.toHaveProperty('tradeSpans');
    const good = parseBackup(JSON.stringify({ ...withMember(), imports: [{ ...rec, tradeSpans: [{ account: 'Z', from: '2026-01-01', to: '2026-11-20' }] }] }))!;
    expect(good.imports[0]!.tradeSpans).toEqual([{ account: 'Z', from: '2026-01-01', to: '2026-11-20' }]);
  });
});

describe('a broker holdings file read by the generic reader (B3)', () => {
  // Made-up rows as `readHoldings` gives them for an Angel One "Your Holding Details" workbook.
  const angel = {
    format: 'Broker holdings · Angel One', txns: [], warnings: [], skipped: 0,
    prices: [
      { isin: 'INE000A01011', name: 'EXAMPLE INDUSTRIES LTD', price: 2000_00, priceDate: '2026-11-22', qty: 500_0000, ltQty: 500_0000, cost: 5_00_000_00 },
      { isin: 'IN0020230085', name: 'SGB EXAMPLE SERIES I', price: 12_000_00, priceDate: '2026-11-22', qty: 40_0000, cost: 2_40_000_00 },
      { isin: 'INF000A01AB1', name: 'Example Flexi Cap Fund', price: 40_00, priceDate: '2026-11-22', qty: 100_0000, cost: 3_000_00 },
    ],
  };
  const oldBuy = (isin: string, units: number, account = 'Angel One') => ({
    format: 'Trade history · Angel One · x', warnings: [], skipped: 0, prices: [],
    txns: [{ isin, name: isin, date: '2024-01-10', side: 'buy' as const, qty: units * QTY_SCALE, amount: units * 1000_00 }], account,
  });
  // The import screen asks for a buy date for units with none (`openingDate`).
  const at = (s: AppState, file: string, r: ParseResult, account = 'Angel One') => applyImport(s, 'a', file, r, { account, openingDate: '2025-11-22' });
  const fam = (s: AppState) => computeFamily(s, '2026-11-22', FY_2026_27);

  it('its share rows decide what is held, like a Zerodha file: dated long-term units give a usable lot and moves', () => {
    const s = at(withMember(), 'h.xlsx', angel);
    expect(s.positions.filter((p) => p.isin.startsWith('INE')).map((p) => p.canTrim)).toEqual([true]);
    const f = fam(s);
    const share = f.members[0]!.holdings.find((h) => h.isin === 'INE000A01011')!;
    expect(share.lots.map((l) => l.certain || l.approx)).toEqual([true]);
    expect(f.moves.some((m) => m.kind === 'harvest_gain' && m.isin === 'INE000A01011')).toBe(true);
  });

  it('trims units the trade history holds that the file no longer lists', () => {
    const s = at(at(withMember(), 'tb.xlsx', oldBuy('INE000B01019', 10)), 'h.xlsx', angel);
    const held = fam(s).members[0]!.holdings.find((h) => h.isin === 'INE000B01019');
    expect(held?.lots.reduce((a, l) => a + l.qty, 0) ?? 0).toBe(0);
  });

  it('a gold bond is shown as held with tax type check, and gets no moves', () => {
    const s = at(withMember(), 'h.xlsx', angel);
    expect(s.securities.find((x) => x.isin === 'IN0020230085')).toMatchObject({ taxType: 'check', listed: true });
    const f = fam(s);
    expect(f.members[0]!.holdings.some((h) => h.isin === 'IN0020230085')).toBe(true);
    expect(f.moves.filter((m) => 'isin' in m && m.isin === 'IN0020230085')).toEqual([]);
  });

  it('its fund rows are a snapshot the CAS folios explain: never counted twice', () => {
    const cas = { ...oldBuy('INF000A01AB1', 100, 'Folio 1/1'), format: 'Mutual fund CAS (CAMS / KFintech)' };
    const units = (s: AppState) => fam(s).members[0]!.holdings.find((h) => h.isin === 'INF000A01AB1')!.lots.reduce((a, l) => a + l.qty, 0);
    expect(units(at(at(withMember(), 'cas.pdf', cas, 'Folio 1/1'), 'h.xlsx', angel))).toBe(100 * QTY_SCALE);
    expect(units(at(at(withMember(), 'h.xlsx', angel), 'cas.pdf', cas, 'Folio 1/1'))).toBe(100 * QTY_SCALE);
  });

  it('a fund in a file that also lists shares is kept as held, from the guessed buy date', () => {
    const s = at(withMember(), 'h.xlsx', angel);
    const fund = fam(s).members[0]!.holdings.find((h) => h.isin === 'INF000A01AB1');
    expect(fund?.lots.reduce((a, l) => a + l.qty, 0)).toBe(100 * QTY_SCALE);
    expect(fund!.lots.every((l) => !l.certain)).toBe(true);
  });

  describe('fund rows and the account trim (guardrail review of #81)', () => {
    const ETF = 'INF000E01ET1';
    const etf = (units: number, date = '2026-11-22') => ({ ...angel, prices: [angel.prices[0]!, { isin: ETF, name: 'EXAMPLE NIFTY ETF', price: 300_00, priceDate: date, qty: units * QTY_SCALE, cost: units * 200_00 }] });
    const units = (s: AppState, isin = ETF) => fam(s).members[0]!.holdings.find((h) => h.isin === isin)?.lots.reduce((a, l) => a + l.qty, 0) ?? 0;
    const lotsOf = (s: AppState, isin = ETF) => fam(s).members[0]!.holdings.find((h) => h.isin === isin)?.lots ?? [];

    it('units a tradebook bought that the file no longer lists still leave the account, and no move uses them', () => {
      const s = at(at(withMember(), 'tb.xlsx', oldBuy(ETF, 200)), 'h.xlsx', etf(100));
      expect(units(s)).toBe(100 * QTY_SCALE);
      expect(fam(s).moves.filter((m) => 'isin' in m && m.isin === ETF).every((m) => m.qty <= 100 * QTY_SCALE)).toBe(true);
    });

    it('the file and a tradebook of the same units give the same dated units in either order', () => {
      const a = at(at(withMember(), 'h.xlsx', etf(100)), 'tb.xlsx', oldBuy(ETF, 100));
      const b = at(at(withMember(), 'tb.xlsx', oldBuy(ETF, 100)), 'h.xlsx', etf(100));
      expect(units(a)).toBe(100 * QTY_SCALE);
      expect(units(b)).toBe(100 * QTY_SCALE);
      expect(lotsOf(a).map((l) => l.certain)).toEqual(lotsOf(b).map((l) => l.certain));
      expect(lotsOf(a).every((l) => l.certain)).toBe(true);
    });

    it('a saved Angel One fund statement and the workbook listing the same fund count it once', () => {
      const old = { format: 'Angel One fund holdings', txns: [], warnings: [], skipped: 0, prices: [angel.prices[2]!] };
      for (const s of [at(at(withMember(), 'f.xlsx', old, ''), 'h.xlsx', angel), at(at(withMember(), 'h.xlsx', angel), 'f.xlsx', old, '')]) {
        expect(units(s, 'INF000A01AB1')).toBe(100 * QTY_SCALE);
      }
    });

    it('two workbooks of one account: the newer file decides the funds, whichever was imported last', () => {
      const older = { ...angel, prices: angel.prices.map((p) => ({ ...p, priceDate: '2026-10-01', ...(p.isin === 'INF000A01AB1' ? { qty: 80 * QTY_SCALE } : {}) })) };
      const inOrder = at(at(withMember(), 'old.xlsx', older), 'h.xlsx', angel);
      const outOfOrder = at(at(withMember(), 'h.xlsx', angel), 'old.xlsx', older);
      expect(units(inOrder, 'INF000A01AB1')).toBe(100 * QTY_SCALE);
      expect(units(outOfOrder, 'INF000A01AB1')).toBe(100 * QTY_SCALE);
    });
  });

  describe('fund rows stay a fund snapshot (guardrail review of #81, round 4)', () => {
    const ETF = 'INF000E01ET1';
    const FUND = 'INF000A01AB1';
    const SHARE = 'INE000A01011';
    const etfRow = (units: number, price = 300_00) => ({ isin: ETF, name: 'EXAMPLE NIFTY ETF', price, priceDate: '2026-11-22', qty: units * QTY_SCALE, cost: units * 200_00 });
    const sharesOnly = { ...angel, prices: [angel.prices[0]!] };
    const fundsOnly = (skipped = 0) => ({ ...angel, skipped, prices: [angel.prices[2]!] });
    const held = (s: AppState, isin: string) => fam(s).members[0]!.holdings.find((h) => h.isin === isin)?.lots.reduce((a, l) => a + l.qty, 0) ?? 0;

    it('a share file trims ETF units no file lists, whatever fund file the account has', () => {
      for (const funds of [fundsOnly(), fundsOnly(1)]) {
        const tb = at(withMember(), 'tb.xlsx', oldBuy(ETF, 200));
        expect(held(at(at(tb, 's.xlsx', sharesOnly), 'f.xlsx', funds), ETF)).toBe(0);
        expect(held(at(at(tb, 'f.xlsx', funds), 's.xlsx', sharesOnly), ETF)).toBe(0);
      }
    });

    it('a share export listing an ETF and a separate fund export both count, in either order', () => {
      const shares = { ...angel, prices: [angel.prices[0]!, etfRow(100)] };
      for (const base of [withMember(), at(withMember(), 'tb.xlsx', oldBuy(ETF, 100))]) {
        for (const s of [at(at(base, 's.xlsx', shares), 'f.xlsx', fundsOnly()), at(at(base, 'f.xlsx', fundsOnly()), 's.xlsx', shares)]) {
          expect(held(s, ETF)).toBe(100 * QTY_SCALE);
          expect(held(s, FUND)).toBe(100 * QTY_SCALE);
          expect(held(s, SHARE)).toBe(500 * QTY_SCALE);
        }
      }
    });

    it('a fund row keeps the buy date entered at import', () => {
      const lot = fam(at(withMember(), 'f.xlsx', fundsOnly())).members[0]!.holdings.find((h) => h.isin === FUND)!.lots[0]!;
      expect(lot.date).toBe('2025-11-22');
    });

    // The ETF classified as equity and priced well above cost, so a move on its dated units is possible.
    const equityEtf = (s: AppState): AppState => ({ ...s, securities: s.securities.map((x) => (x.isin === ETF ? { ...x, taxType: 'equity' as const, listed: true } : x)) });
    const etfMoves = (s: AppState) => computeFamily(equityEtf(s), '2026-11-22', FY_2026_27).moves.filter((m) => m.isin === ETF);
    const etfOnly = (row: Omit<ReturnType<typeof etfRow>, 'cost'> & { cost?: number } = etfRow(100, 2000_00)) => ({ ...angel, prices: [row] });

    it('units a workbook lists beyond a tradebook come first, so no move is sized on the dated units behind them', () => {
      const both = (tbLabel: string, wb = etfOnly()) => [
        at(at(withMember(), 'tb.xlsx', oldBuy(ETF, 60, tbLabel), tbLabel), 'h.xlsx', wb),
        at(at(withMember(), 'h.xlsx', wb), 'tb.xlsx', oldBuy(ETF, 60, tbLabel), tbLabel),
      ];
      // The same account label, the label typed differently, and a workbook row with no cost (round 5, findings 1, 2).
      const { cost: _cost, ...noCost } = etfRow(100, 2000_00);
      for (const s of [...both('Angel One'), ...both('angel one'), ...both('Angel One', etfOnly(noCost))]) {
        expect(held(s, ETF)).toBe(100 * QTY_SCALE);
        expect(etfMoves(s)).toEqual([]);
      }
    });

    it('a later fund export never drops the ETF of a workbook that lists no stocks (round 6, finding 1)', () => {
      const workbook = { ...angel, prices: [{ ...etfRow(100, 2000_00), priceDate: '2026-10-01' }, { ...angel.prices[2]!, priceDate: '2026-10-01' }] };
      const funds = { ...angel, prices: [{ ...angel.prices[2]!, priceDate: '2026-11-15' }] };
      const tb = at(withMember(), 'tb.xlsx', oldBuy(ETF, 60));
      for (const s of [at(at(tb, 'w.xlsx', workbook), 'f.xlsx', funds), at(at(tb, 'f.xlsx', funds), 'w.xlsx', workbook)]) {
        expect(held(s, ETF)).toBe(100 * QTY_SCALE);
        expect(etfMoves(s)).toEqual([]);
      }
    });

    it('a share export with an ETF and a fund export on other dates never drop each other (round 5, finding 3)', () => {
      const shares = (date: string) => ({ ...angel, prices: [{ ...angel.prices[0]!, priceDate: date }, { ...etfRow(100), priceDate: date }] });
      const funds = (date: string) => ({ ...angel, prices: [{ ...angel.prices[2]!, priceDate: date }] });
      for (const [a, b] of [[shares('2026-11-22'), funds('2026-11-23')], [funds('2026-11-21'), shares('2026-11-22')]] as const) {
        for (const s of [at(at(withMember(), 'a.xlsx', a), 'b.xlsx', b), at(at(withMember(), 'b.xlsx', b), 'a.xlsx', a)]) {
          expect(held(s, ETF)).toBe(100 * QTY_SCALE);
          expect(held(s, FUND)).toBe(100 * QTY_SCALE);
        }
      }
    });
  });

  describe('fund rows of a broker workbook (guardrail review of #81, round 2)', () => {
    const ETF = 'INF000E01ET1';
    const FUND = 'INF000A01AB1';
    const etf = (units: number, date = '2026-11-22') => ({ ...angel, prices: [angel.prices[0]!, { isin: ETF, name: 'EXAMPLE NIFTY ETF', price: 300_00, priceDate: date, qty: units * QTY_SCALE, cost: units * 200_00 }] });
    const units = (s: AppState, isin = ETF) => fam(s).members[0]!.holdings.find((h) => h.isin === isin)?.lots.reduce((a, l) => a + l.qty, 0) ?? 0;

    it('a demat CAS listing the ETF the workbook lists, on the same date, counts it once in either order', () => {
      const demat = (date: string) => ({ format: 'Demat CAS (NSDL / CDSL)', txns: [], warnings: [], skipped: 0,
        prices: [{ isin: ETF, name: 'EXAMPLE NIFTY ETF', price: 300_00, priceDate: date, qty: 100 * QTY_SCALE, demat: true }] });
      expect(units(at(at(withMember(), 'h.xlsx', etf(100)), 'cas.pdf', demat('2026-11-22'), ''))).toBe(100 * QTY_SCALE);
      expect(units(at(at(withMember(), 'cas.pdf', demat('2026-11-22'), ''), 'h.xlsx', etf(100)))).toBe(100 * QTY_SCALE);
      // An earlier CAS: units the file guesses were bought after it explain none of it (they may sit at another broker).
      expect(units(at(at(withMember(), 'cas.pdf', demat('2026-11-15'), ''), 'h.xlsx', etf(100)))).toBe(200 * QTY_SCALE);
    });

    it('a tradebook of part of the units and the workbook give the same count in either order', () => {
      const a = at(at(withMember(), 'tb.xlsx', oldBuy(ETF, 60)), 'h.xlsx', etf(100));
      const b = at(at(withMember(), 'h.xlsx', etf(100)), 'tb.xlsx', oldBuy(ETF, 60));
      expect(units(a)).toBe(100 * QTY_SCALE);
      expect(units(b)).toBe(100 * QTY_SCALE);
    });

    it('removing the older workbook keeps the funds the newer one lists', () => {
      const older = { ...angel, prices: angel.prices.map((p) => ({ ...p, priceDate: '2026-10-01' })) };
      const s = at(at(withMember(), 'old.xlsx', older), 'h.xlsx', angel);
      const oldId = s.positions.find((p) => p.asOf === '2026-10-01')!.importId!;
      expect(units(removeImport(s, oldId), FUND)).toBe(100 * QTY_SCALE);
    });

    it('a fund the newer workbook no longer lists is no longer held', () => {
      const other = { isin: 'INF000B01CD2', name: 'Example Midcap Fund', price: 50_00, priceDate: '2026-11-22', qty: 10_0000, cost: 400_00 };
      const older = { ...angel, prices: angel.prices.map((p) => ({ ...p, priceDate: '2026-10-01' })) };
      const newer = { ...angel, prices: [...angel.prices.filter((p) => p.isin !== FUND), other] };
      expect(units(at(at(withMember(), 'old.xlsx', older), 'h.xlsx', newer), FUND)).toBe(0);
      expect(units(at(at(withMember(), 'h.xlsx', newer), 'old.xlsx', older), FUND)).toBe(0);
    });

    it('separate share and fund files of one account both count, in either order, and neither trims the other', () => {
      const shares = { ...angel, prices: [angel.prices[0]!] };
      const funds = { ...angel, prices: [{ ...angel.prices[2]!, priceDate: '2026-11-23' }] };
      for (const s of [at(at(withMember(), 's.xlsx', shares), 'f.xlsx', funds), at(at(withMember(), 'f.xlsx', funds), 's.xlsx', shares)]) {
        expect(units(s, 'INE000A01011')).toBe(500 * QTY_SCALE);
        expect(units(s, FUND)).toBe(100 * QTY_SCALE);
      }
      // A fund-only file never trims shares a tradebook holds.
      expect(units(at(at(withMember(), 'tb.xlsx', oldBuy('INE000B01019', 200)), 'f.xlsx', funds), 'INE000B01019')).toBe(200 * QTY_SCALE);
    });

    it('a saved fund-only file with no canTrim never trims', () => {
      const funds = { ...angel, prices: [angel.prices[2]!] };
      const s = at(at(withMember(), 'tb.xlsx', oldBuy(ETF, 200)), 'f.xlsx', funds);
      const saved = { ...s, positions: s.positions.map(({ canTrim: _c, ...p }) => p) };
      expect(units(saved)).toBe(200 * QTY_SCALE);
    });

    it('a fund CAS folio and the workbook count the fund once, and only the rest is guessed', () => {
      const cas = { ...oldBuy(FUND, 60, 'Folio 1/1'), format: 'Mutual fund CAS (CAMS / KFintech)' };
      const s = at(at(withMember(), 'cas.pdf', cas, 'Folio 1/1'), 'h.xlsx', angel);
      const lots = fam(s).members[0]!.holdings.find((h) => h.isin === FUND)!.lots;
      expect(lots.reduce((a, l) => a + l.qty, 0)).toBe(100 * QTY_SCALE);
      expect(lots.filter((l) => !l.certain).reduce((a, l) => a + l.qty, 0)).toBe(40 * QTY_SCALE);
    });

    it('a fund CAS folio and the workbook raise no unit mismatch', () => {
      const cas = { ...oldBuy(FUND, 60, 'Folio 1/1'), format: 'Mutual fund CAS (CAMS / KFintech)' };
      const s = at(at(withMember(), 'cas.pdf', cas, 'Folio 1/1'), 'h.xlsx', angel);
      const f = fam(s);
      const holdings = f.members[0]!.holdings.map((h) => ({ ...h, ltQty: h.lots.filter((l) => l.term === 'lt').reduce((a, l) => a + l.qty, 0) }));
      expect(unitMismatches('a', holdings, s.txns, f.positions).filter((m) => m.isin === FUND)).toEqual([]);
    });
  });

  it('a gold bond named only by its exchange symbol gets tax type check and no moves (guardrail review, round 1)', () => {
    const read = readHoldings([{ sheet: '', rows: [
      ['Holdings as on 22-11-2026'],
      ['Symbol', 'Quantity', 'Avg Cost', 'LTP', 'LTCG Quantity'],
      ['SGBAUG28V', '40', '4500', '12000', '40'],
    ] }]);
    expect(read.confidence).toBe('high');
    if (read.confidence !== 'high') return;
    const s = at(withMember(), 'h.csv', { ...read.result, format: 'Broker holdings · Angel One' });
    expect(s.securities.find((x) => x.isin === 'SYM:SGBAUG28V')).toMatchObject({ taxType: 'check' });
    expect(fam(s).moves.filter((m) => 'isin' in m && m.isin === 'SYM:SGBAUG28V')).toEqual([]);
  });

  it('a long-term gain booked on a partly paid share uses up the room like any share (guardrail review, round 1)', () => {
    const trades = (isin: string) => ({
      format: 'Trade history · Angel One · x', warnings: [], skipped: 0, prices: [],
      txns: [
        { isin, name: 'EXAMPLE PP', date: '2024-05-10', side: 'buy' as const, qty: 100 * QTY_SCALE, amount: 1_00_000_00 },
        { isin, name: 'EXAMPLE PP', date: '2026-06-10', side: 'sell' as const, qty: 100 * QTY_SCALE, amount: 2_00_000_00 },
      ],
    });
    const free = (isin: string) => fam(at(withMember(), 'tb.xlsx', trades(isin))).members[0]!.year.room.free;
    expect(free('IN9000A01013')).toBe(free('INE000C01011'));
    expect(free('IN9000A01013')).toBe(25_000_00);
  });

  it('a fund row with a long-term count is still a snapshot: never added on top of the CAS folio', () => {
    const cas = { ...oldBuy('INF000A01AB1', 100, 'Folio 1/1'), format: 'Mutual fund CAS (CAMS / KFintech)' };
    const read = readHoldings([{ sheet: '', rows: [
      ['Holdings as on 22-11-2026'],
      ['Fund Name', 'ISIN', 'Units', 'Average NAV', 'NAV as on 2026-11-22', 'LTCG Quantity'],
      ['Example Flexi Cap Fund', 'INF000A01AB1', '100', '30', '40', '100'],
    ] }]);
    expect(read.confidence).toBe('high');
    if (read.confidence !== 'high') return;
    const file = { ...read.result, format: 'Broker holdings · Angel One' };
    const units = (s: AppState) => fam(s).members[0]!.holdings.find((h) => h.isin === 'INF000A01AB1')!.lots.reduce((a, l) => a + l.qty, 0);
    expect(units(at(at(withMember(), 'cas.pdf', cas, 'Folio 1/1'), 'h.csv', file))).toBe(100 * QTY_SCALE);
    expect(units(at(at(withMember(), 'h.csv', file), 'cas.pdf', cas, 'Folio 1/1'))).toBe(100 * QTY_SCALE);
  });

  it('a long-term count the history disagrees with is flagged', () => {
    // The history bought all 500 four months ago; the file calls all 500 long-term.
    const recent = { ...oldBuy('INE000A01011', 500), txns: oldBuy('INE000A01011', 500).txns.map((t) => ({ ...t, date: '2026-07-10' })) };
    const s = at(at(withMember(), 'tb.xlsx', recent), 'h.xlsx', angel);
    const f = fam(s);
    const holdings = f.members[0]!.holdings.map((h) => ({ isin: h.isin, qty: h.qty, ltQty: h.lots.filter((l) => l.term === 'lt').reduce((x, l) => x + l.qty, 0), lots: h.lots }));
    expect(unitMismatches('a', holdings, s.txns, f.positions.filter((p) => p.memberId === 'a')).find((m) => m.isin === 'INE000A01011')).toMatchObject({ lt: { statement: 500 * QTY_SCALE, history: 0 } });
  });
});

describe('removing a member', () => {
  it('takes them off any HUF that listed them', () => {
    const s: AppState = { ...emptyState(), members: [
      { id: 'a', name: 'A', relation: 'self', age: 40, regime: 'new' },
      { id: 'b', name: 'B', relation: 'sibling', age: 38, regime: 'new' },
      { id: 'h', name: 'A HUF', relation: 'other', type: 'huf', age: 40, regime: 'new', hufMemberIds: ['a', 'b'] },
    ] };
    expect(removeMember(s, 'b').members.find((m) => m.id === 'h')?.hufMemberIds).toEqual(['a']);
  });
});

describe('gifts within the family (#31)', () => {
  const two = (): AppState => ({ ...emptyState(), members: [
    { id: 'a', name: 'A', relation: 'self', age: 45, regime: 'new' }, { id: 'b', name: 'B', relation: 'parent', age: 70, regime: 'new' },
  ] });
  const row = (side: 'buy' | 'sell', date: string, units: number, rupees: number, isin = 'INE000A01011') => ({ isin, name: 'EXAMPLE', date, side, qty: units * QTY_SCALE, amount: rupees * 100 });
  const tradebook: ParseResult = { format: 'Trade history · x', warnings: [], skipped: 0, prices: [], txns: [
    row('buy', '2022-05-02', 100, 10_000), row('buy', '2022-05-02', 50, 5_000, 'INE000B01019'), row('sell', '2026-06-10', 50, 9_000, 'INE000B01019'),
  ] };
  // The P&L lists the gift of A as an exit; B's sale is in the tradebook too.
  const pnl: ParseResult = { format: 'Zerodha Tax P&L', warnings: [], skipped: 0, prices: [], txns: [
    row('buy', '2022-05-02', 100, 10_000), row('sell', '2026-08-03', 100, 25_000),
    row('buy', '2022-05-02', 50, 5_000, 'INE000B01019'), row('sell', '2026-06-10', 50, 9_000, 'INE000B01019'),
  ] };
  const imported = () => applyImport(applyImport(two(), 'a', 'tb', tradebook, { account: 'Zerodha' }), 'a', 'pnl', pnl, { account: 'zerodha ', checkOnly: true });

  it('a check-only Tax P&L keeps only the exits no tradebook sale explains, apart from the trades', () => {
    const s = imported();
    expect(s.txns).toHaveLength(3);
    expect(s.pnlExits).toMatchObject([{ memberId: 'a', account: 'zerodha ', isin: 'INE000A01011', buyDate: '2022-05-02', date: '2026-08-03', qty: 100 * QTY_SCALE, cost: 10_000_00, amount: 25_000_00 }]);
  });

  it('a Tax P&L imported as trades keeps no separate exits', () => {
    expect(applyImport(two(), 'a', 'pnl', pnl, { account: 'Zerodha' }).pnlExits).toEqual([]);
  });

  it('the same report again adds no second copy, and brings the exits to a family saved before they were kept', () => {
    const s = imported();
    const again = applyImport(s, 'a', 'pnl', pnl, { account: 'zerodha ', checkOnly: true });
    expect(again.pnlExits).toHaveLength(1);
    expect(importAddedNothing(s, again)).toBe(true);
    const before = { ...s, pnlExits: [] };
    expect(importAddedNothing(before, applyImport(before, 'a', 'pnl', pnl, { account: 'zerodha ', checkOnly: true }))).toBe(false);
  });

  it('exits go with their import and their member, and so do the member\u2019s gift answers', () => {
    const s = setGiftAnswer(imported(), { fromId: 'a', fromAccount: 'Zerodha', toId: 'b', isin: 'INE000A01011', qty: 100 * QTY_SCALE, date: '2026-08-03', gift: true });
    expect(removeImport(s, s.pnlExits[0]!.importId).pnlExits).toEqual([]);
    expect(removeMember(s, 'a')).toMatchObject({ pnlExits: [], giftAnswers: [] });
    expect(removeMember(s, 'b').giftAnswers).toEqual([]);
  });

  it('a new answer replaces the earlier one for the same units, and clearing removes it', () => {
    const yes = { fromId: 'a', fromAccount: 'Zerodha', toId: 'b', isin: 'INE000A01011', qty: 100 * QTY_SCALE, date: '2026-08-03', gift: true };
    const no = setGiftAnswer(setGiftAnswer(two(), yes), { ...yes, fromAccount: ' ZERODHA', gift: false });
    expect(no.giftAnswers).toEqual([{ ...yes, fromAccount: ' ZERODHA', gift: false }]);
    expect(setGiftAnswer(no, { ...yes, date: '2026-09-01' }).giftAnswers).toHaveLength(2);
    expect(clearGiftAnswer(no, yes).giftAnswers).toEqual([]);
  });

  it('a family saved before gifts loads with none, and malformed rows are dropped', () => {
    const { giftAnswers: _g, pnlExits: _p, ...old } = two();
    expect(normalizeState(old as AppState)).toMatchObject({ giftAnswers: [], pnlExits: [] });
    const good = { fromId: 'a', fromAccount: '', toId: 'b', isin: 'X', qty: 10, date: '2026-08-03', gift: true };
    const exit = { id: 'e', importId: 'i', memberId: 'a', account: '', isin: 'X', buyDate: '2022-05-02', date: '2026-08-03', qty: 10, cost: 1, amount: 2 };
    const s = normalizeState({ ...two(), giftAnswers: [good, null, { ...good, qty: -1 }, { ...good, date: 'soon' }, { ...good, gift: 'yes' }], pnlExits: [exit, 3, { ...exit, cost: 'x' }] } as unknown as AppState)!;
    expect(s.giftAnswers).toEqual([good]);
    expect(s.pnlExits).toEqual([exit]);
  });
});
