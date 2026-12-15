import { describe, expect, it } from 'vitest';
import { computeFamily } from '../engine/family';
import { FY_2026_27 } from '../engine/rules';
import type { Member, Security, Txn } from '../engine/types';
import type { FamilyState, Move } from '../engine/family';
import { statusRecord } from '../engine/records';
import { answerGain, checkGaps, gapBenefit, gapMemory, shareQuestion, heldAnswers } from './plan';
import type { UndatedShare } from '../engine/openingLots';
import { addsUp, basketLevel, cushionNudge, datePickerBounds, dateVerb, directPlanLine, doneToast, exitLoadLine, waitRoomLine, harvestDone, harvestDoneToast, importHref, importMemberOf, nameList, planGaps, planView, shareLine, sleepOnIt, whatsLeft, homeHeadline, homeMoves, movesNotDone } from './plan';

describe('date picker (m2, m4)', () => {
  it('max is the last safe day, or the end of the tax year when the holiday list is not out; min is today', () => {
    expect(datePickerBounds('2026-11-17', '2027-03-31', '2027-03-26')).toEqual({ min: '2026-11-17', max: '2027-03-26' });
    expect(datePickerBounds('2026-11-17', '2028-03-31', null)).toEqual({ min: '2026-11-17', max: '2028-03-31' });
  });
  it('a gift is gifted and sold on the day, a switch switched, anything else sold', () => {
    expect(dateVerb('gift')).toBe('Gift and sell on');
    expect(dateVerb('switch_direct')).toBe('Switch on');
    expect(dateVerb('harvest_gain')).toBe('Sell on');
  });
});

describe('what the plan is missing', () => {
  const m = (id: string): Member => ({ id, name: id === 'd' ? 'Devansh' : 'Rekha', relation: 'self', age: 40, regime: 'new', income: [] });
  const secs: Security[] = [
    { isin: 'INE1', name: 'Share', taxType: 'equity', listed: true, price: 100_00 },
    { isin: 'INF1', name: 'Fund A', taxType: 'equity', listed: false, price: 100_00 },
    { isin: 'INF2', name: 'Fund B', taxType: 'check', listed: false, price: 100_00 },
  ];
  const lot = (memberId: string, isin: string, units: number): Txn => ({
    id: `${memberId}${isin}`, memberId, isin, date: '2025-01-01', side: 'buy', qty: units * 10_000, amount: units * 50_00, source: 'x', estimated: true,
  });
  const fam = computeFamily({ members: [m('d'), m('r')], securities: secs, txns: [lot('d', 'INF1', 1000), lot('d', 'INF2', 10), lot('r', 'INE1', 50)] }, '2026-11-22', FY_2026_27);

  it('a gold bond to check asks for no fund pick: it has no tax type to pick yet, and no moves either way', () => {
    const sgb: Security = { isin: 'IN0020230085', name: 'SGB EXAMPLE', taxType: 'check', listed: true, price: 12_000_00 };
    const f = computeFamily({ members: [m('d')], securities: [sgb], txns: [lot('d', 'IN0020230085', 4)] }, '2026-11-22', FY_2026_27);
    expect(planGaps(f, []).map((g) => g.key)).not.toContain('funds_to_check');
  });

  it('names each member’s gaps with the file that fixes it', () => {
    const gaps = planGaps(fam, [{ memberId: 'r', isin: 'INE1', qty: 50 * 10_000, ltQty: 50 * 10_000, source: 'Zerodha holdings' }]);
    const d = gaps.filter((g) => g.memberId === 'd').map((g) => g.key);
    expect(d).toEqual(['funds_no_dates', 'funds_to_check']);
    expect(gaps.find((g) => g.key === 'funds_no_dates')!.text).toMatch(/₹1,01,000 in mutual funds.*CAS/);
    // Rekha's holdings file was read before it kept cost: importing it again fills the dates.
    expect(gaps.find((g) => g.memberId === 'r')).toMatchObject({ key: 'shares_no_dates' });
    expect(gaps.find((g) => g.memberId === 'r')!.text).toMatch(/holdings file again/);
    // That gap already asks for the file again, so the undated-file gap isn't added too.
    expect(gaps.filter((g) => g.memberId === 'r').map((g) => g.key)).toEqual(['shares_no_dates']);
  });

  it('counts fund units the holdings file shows but the history does not explain', () => {
    // Devansh holds 3,000 units of Fund A per the holdings file; the history explains 1,000 (all guessed here).
    const gaps = planGaps(fam, [{ memberId: 'd', isin: 'INF1', qty: 3000 * 10_000, source: 'Zerodha holdings' }]);
    expect(gaps.find((g) => g.key === 'funds_no_dates')!.text).toMatch(/₹3,01,000 in mutual funds/);
  });

  it('planGaps asks to re-import holdings when positions have no asOf', () => {
    const undated = { memberId: 'd', isin: 'INF1', qty: 1000 * 10_000, source: 'Zerodha holdings', account: 'Zerodha' };
    const gap = planGaps(fam, [undated]).find((g) => g.key === 'holdings_no_date');
    expect(gap).toMatchObject({ memberId: 'd', href: '#import-d', action: 'Import', text: "Import Devansh's holdings file again so sold or moved shares drop out." });
    // A dated file for the same account decides instead, so the old undated rows don't matter.
    const dated = { ...undated, asOf: '2026-11-01', account: ' zerodha ' };
    expect(planGaps(fam, [undated, dated]).find((g) => g.key === 'holdings_no_date')).toBeUndefined();
    // Other statements never trim, so their missing date asks for nothing.
    expect(planGaps(fam, [{ ...undated, source: 'Demat CAS (NSDL / CDSL)' }]).find((g) => g.key === 'holdings_no_date')).toBeUndefined();
  });

  it('planGaps adds the buyback gap when an account has trimmed units and no current-year Tax P&L', () => {
    // Rekha bought 10 of a share in 2025; her Zerodha holdings file of 1 Nov 2026 doesn't list it, so it is trimmed.
    const positions = [{ memberId: 'r', isin: 'INF1', qty: 10 * 10_000, source: 'Zerodha holdings', account: 'Zerodha', asOf: '2026-11-01', importId: 'h1', canTrim: true }];
    const buy: Txn = { id: 'rb', memberId: 'r', isin: 'INE1', date: '2025-01-10', side: 'buy', qty: 10 * 10_000, amount: 1_000_00, source: 'Trade history (Zerodha)', account: 'Zerodha' };
    const trimmed = computeFamily({ members: [m('r')], securities: secs, txns: [buy], positions }, '2026-11-22', FY_2026_27);
    expect(trimmed.holdingsNotes.trimmed).toMatchObject([{ memberId: 'r', isins: ['INE1'] }]);
    const gap = planGaps(trimmed, positions).find((g) => g.key === 'buyback_pnl');
    expect(gap).toMatchObject({ memberId: 'r', href: '#import-r', action: 'Import' });
    expect(gap!.text).toBe("Rekha: if any shares left Zerodha in a buyback this year, that gain counts. Import Zerodha's tax P&L.");
    // A Tax P&L for this year in that account closes the gap; one for last year doesn't.
    const pnl = (from: string, to: string) => [{ memberId: 'r', account: 'Zerodha', summary: { broker: 'Zerodha', from, to } }];
    expect(planGaps(trimmed, positions, pnl('2026-04-01', '2026-10-31')).find((g) => g.key === 'buyback_pnl')).toBeUndefined();
    expect(planGaps(trimmed, positions, pnl('2025-04-01', '2026-03-31')).find((g) => g.key === 'buyback_pnl')).toBeDefined();
  });

  it('a Tax P&L for this year read before buybacks counted asks to be imported again, and closes no buyback gap', () => {
    const positions = [{ memberId: 'r', isin: 'INF1', qty: 10 * 10_000, source: 'Zerodha holdings', account: 'Zerodha', asOf: '2026-11-01', importId: 'h1', canTrim: true }];
    const buy: Txn = { id: 'rb', memberId: 'r', isin: 'INE1', date: '2025-01-10', side: 'buy', qty: 10 * 10_000, amount: 1_000_00, source: 'Trade history (Zerodha)', account: 'Zerodha' };
    const trimmed = computeFamily({ members: [m('r')], securities: secs, txns: [buy], positions }, '2026-11-22', FY_2026_27);
    const summaries = [{ importId: 'p1', memberId: 'r', account: 'Zerodha', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-10-31' } }];
    // The warning the parser gave before buybacks from 1 Apr 2026 counted as capital gains.
    const old = [{ id: 'p1', memberId: 'r', format: 'Zerodha Tax P&L · 2026-04-01 to 2026-10-31', warnings: ['1 buyback exits were left out: since Oct 2024 buyback money is taxed as dividend income, not capital gains.'] }];
    const gaps = planGaps(trimmed, positions, summaries, old).filter((g) => g.memberId === 'r');
    expect(gaps.find((g) => g.key === 'pnl_again')).toMatchObject({
      href: '#import-r', action: 'Import',
      text: "Rekha: import Zerodha's tax P&L for FY 2026-27 again. It was read before buybacks from 1 Apr 2026 counted as capital gains.",
    });
    // The buyback gap isn't repeated for that account: importing the P&L again closes both.
    expect(gaps.find((g) => g.key === 'buyback_pnl')).toBeUndefined();
    // Imported again: a newer P&L for that account and period, with no old warning, closes the ask (the old one stays
    // stored but counts for nothing), and the buyback gap stays closed by the new one.
    const again = [...summaries, { importId: 'p2', memberId: 'r', account: 'Zerodha', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-20' } }];
    const both = [...old, { id: 'p2', memberId: 'r', format: 'Zerodha Tax P&L · 2026-04-01 to 2026-11-20', warnings: [] }];
    const after = planGaps(trimmed, positions, again, both).filter((g) => g.memberId === 'r').map((g) => g.key);
    expect(after).not.toContain('pnl_again');
    expect(after).not.toContain('buyback_pnl');
    // A newer P&L for another account doesn't hide the old one.
    const other = [...summaries, { importId: 'p3', memberId: 'r', account: 'Zerodha 2', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-20' } }];
    const otherImports = [...old, { id: 'p3', memberId: 'r', format: 'Zerodha Tax P&L · 2026-04-01 to 2026-11-20', warnings: [] }];
    expect(planGaps(trimmed, positions, other, otherImports).find((g) => g.key === 'pnl_again')).toBeDefined();
    // A P&L for last year with the old warning asks nothing: buybacks then were dividends.
    const lastYear = [{ ...summaries[0]!, summary: { broker: 'Zerodha', from: '2025-04-01', to: '2026-03-31' } }];
    expect(planGaps(trimmed, positions, lastYear, old).find((g) => g.key === 'pnl_again')).toBeUndefined();
  });

  it('says when a member has nothing imported yet', () => {
    const empty = computeFamily({ members: [m('d')], securities: [], txns: [] }, '2026-11-22', FY_2026_27);
    expect(planGaps(empty, [])).toMatchObject([{ memberId: 'd', key: 'no_holdings' }]);
  });

  it('says nothing for a member answered "Nothing to import", until a file is added for them', () => {
    const none = computeFamily({ members: [{ ...m('d'), noFiles: true }], securities: [], txns: [] }, '2026-11-22', FY_2026_27);
    expect(planGaps(none, [])).toEqual([]);
    // A file for them after all: the answer is ignored and the gaps are worked out as usual.
    const held = [{ memberId: 'd', isin: 'INE009A01021', qty: 10, source: 'Broker holdings', account: 'Groww' }];
    expect(planGaps(none, held as never).some((g) => g.key === 'no_holdings')).toBe(true);
  });
});

describe('a tax P&L sale the saved trade history lacks (#62 part 1)', () => {
  const me: Member = { id: 'a', name: 'Asha', relation: 'self', age: 40, regime: 'new', type: 'person' } as Member;
  const sec: Security = { isin: 'INE000EXM001', name: 'Example', taxType: 'equity', listed: true, price: 150_00 };
  const row = (id: string, source: string, date: string, side: 'buy' | 'sell'): Txn => ({ id, memberId: 'a', isin: sec.isin, date, side, qty: 100 * 10_000, amount: 1_00_000_00, source, account: 'Zerodha' });
  it('asks for the trade history again, naming the account; not once the tradebook holds the sale', () => {
    const missing = computeFamily({ members: [me], securities: [sec], txns: [row('1', 'Zerodha Tax P&L (Equity)', '2026-06-01', 'sell'), row('2', 'Trade history (Zerodha)', '2024-01-01', 'buy'), row('3', 'Trade history (Zerodha)', '2026-09-01', 'buy')] }, '2026-11-22', FY_2026_27);
    const g = planGaps(missing, []).find((x) => x.key === 'tradebook_again');
    expect(g?.text).toMatch(/^Asha: import Zerodha's trade history again\./);
    const fixed = computeFamily({ members: [me], securities: [sec], txns: [row('1', 'Zerodha Tax P&L (Equity)', '2026-06-01', 'sell'), row('2', 'Trade history (Zerodha)', '2024-01-01', 'buy'), row('4', 'Trade history (Zerodha)', '2026-06-01', 'sell')] }, '2026-11-22', FY_2026_27);
    expect(planGaps(fixed, []).map((x) => x.key)).not.toContain('tradebook_again');
  });
});

describe('import links for one member', () => {
  it('open Import with that member picked, and read back from the route', () => {
    expect(importHref('mmwk1')).toBe('#import-mmwk1');
    expect(importMemberOf('import-mmwk1')).toBe('mmwk1');
    expect(importMemberOf('import')).toBeUndefined();
    expect(importMemberOf('plan')).toBeUndefined();
  });
  it('gap links go to the member they are about', () => {
    const empty = computeFamily({ members: [{ id: 'd', name: 'D', relation: 'self', age: 40, regime: 'new' }], securities: [], txns: [] }, '2026-11-22', FY_2026_27);
    expect(planGaps(empty, [])[0]!.href).toBe('#import-d');
  });
});

describe('nudge to recover the cushion', () => {
  const member: Member = { id: 'd', name: 'Devansh', relation: 'self', age: 40, regime: 'new', income: [] };
  const sec: Security = { isin: 'INE1', name: 'Share', taxType: 'equity', listed: true, price: 100_00 };
  const tb = (date: string, account: string): Txn => ({ id: `${date}${account}`, memberId: 'd', isin: 'INE1', date, side: 'buy', qty: 10 * 10_000, amount: 500_00, source: 'Trade history · Zerodha', account });
  const fam = computeFamily({ members: [member], securities: [sec], txns: [tb('2025-03-10', 'Zerodha'), tb('2024-05-02', 'Zerodha'), tb('2020-01-01', 'Angel One')] }, '2026-11-22', FY_2026_27);
  const move = (gain: number, over: Partial<Move> = {}) => ({ kind: 'harvest_gain', id: 'x', memberId: 'd', isin: 'INE1', name: 'Share', account: 'Zerodha', gain: gain * 100, approx: true, ...over }) as unknown as Move;

  it('an approx move names the tax year before the oldest tradebook and the room left spare', () => {
    expect(cushionNudge(move(56_400), fam)).toEqual({ fy: 'FY 2023-24', rupees: 5_600_00 });
    // An account label differing in case or spaces is the same account; a January date is in the year before it starts.
    expect(cushionNudge(move(56_400, { account: ' zerodha ' }), fam)!.fy).toBe('FY 2023-24');
    expect(cushionNudge(move(56_400, { account: 'Angel One' }), fam)!.fy).toBe('FY 2018-19');
  });
  it('has no year when the account has no tradebook', () => {
    expect(cushionNudge(move(56_400, { account: 'Groww' }), fam)).toEqual({ fy: null, rupees: 5_600_00 });
  });
  it('exact moves and small amounts give nothing', () => {
    expect(cushionNudge(move(56_400, { approx: false }), fam)).toBeNull();
    expect(cushionNudge(move(8_000), fam)).toBeNull();
    // 9,400 x 10% = 940 rounds to 900: under the 1,000 threshold. 9,600 rounds to 1,000: shown.
    expect(cushionNudge(move(9_400 * 1), fam)).toBeNull();
    expect(cushionNudge(move(9_600 * 1), fam)).not.toBeNull();
  });
});

describe('old-data marks (plan)', () => {
  const harvest = (id: string, gain: number, extra: Partial<Move> = {}) =>
    ({ id: `FY 2026-27|${id}`, kind: 'harvest_gain', gain, saving: gain / 10, taxFreeGain: gain, noRoom: false, ...extra }) as unknown as Move;

  it('planView leaves marked open moves out of the headline', () => {
    const a = harvest('a', 10_000_00);
    const b = harvest('b', 5_000_00, { oldData: '2026-03-31' });
    const c = harvest('c', 3_000_00, { roomMayBeSmaller: '2026-03-31' });
    const fam = { moves: [a, b, c], rules: FY_2026_27 };
    const v = planView(fam, []);
    expect(v.gainTotal).toBe(10_000_00);
    expect(v.laterSaving).toBe(1_000_00);
    // A marked move ticked done stays out too: the tick doesn't turn old data into a counted gain (GUARDRAILS §1).
    const done = planView(fam, [statusRecord(b, 'done', '2026-11-25T00:00:00Z')]);
    expect(done.gainDone).toBe(0);
    expect(done.gainTotal).toBe(10_000_00);
    expect(done.laterSaving).toBe(1_000_00);
  });

  it('planView leaves a marked done move out of the headline and the counts, and says why', () => {
    const fresh = harvest('a', 10_000_00);
    const old = harvest('b', 5_000_00, { oldData: '2026-03-31' });
    const room = harvest('c', 3_000_00, { roomMayBeSmaller: '2026-04-15' });
    const at = '2026-11-25T00:00:00Z';
    const v = planView({ moves: [], rules: FY_2026_27 }, [statusRecord(fresh, 'done', at), statusRecord(old, 'done', at), statusRecord(room, 'detected_done', at)]);
    expect(v.gainDone).toBe(10_000_00);
    expect(v.gainTotal).toBe(10_000_00);
    expect(v.nowDone).toBe(0);
    expect(v.doneCount).toBe(1);
    expect(v.liveCount).toBe(1);
    // All three stay listed under Done this season, so no tick is lost.
    expect(v.done.map((d) => d.label)).toEqual(['Marked done', 'Done, not counted', 'Seen in your statement, not counted']);
    expect(v.done.map((d) => d.note)).toEqual([
      undefined,
      'Left out of the totals: it was based on data from 31 Mar 2026.',
      "Left out of the totals: gains booked since 15 Apr 2026 may not have been counted, so the tax-free room may have been smaller.",
    ]);
  });

  it('planView gives the same headline whichever file comes first: a fresh detected_done after a marked tick stays uncounted', () => {
    const fresh = harvest('a', 10_000_00);
    const marked = harvest('a', 10_000_00, { roomMayBeSmaller: '2026-04-15' });
    const tick = statusRecord(marked, 'done', '2026-11-20T00:00:00Z');
    // Old account's P&L first (move recomputes unmarked), then the sale is seen: detected_done holds the fresh snapshot.
    const pnlFirst = planView({ moves: [], rules: FY_2026_27 }, [tick, statusRecord(fresh, 'detected_done', '2026-11-25T00:00:00Z')]);
    // Sale seen first: detected_done holds the marked snapshot.
    const saleFirst = planView({ moves: [], rules: FY_2026_27 }, [tick, statusRecord(marked, 'detected_done', '2026-11-25T00:00:00Z')]);
    for (const v of [pnlFirst, saleFirst]) {
      expect(v.gainDone).toBe(0);
      expect(v.doneCount).toBe(0);
      expect(v.done[0]).toMatchObject({ label: 'Seen in your statement, not counted' });
      expect(v.done[0]!.note).toContain('15 Apr 2026');
    }
  });

  it('planView counts a move ticked again on fresh data after "Not done"', () => {
    const fresh = harvest('a', 10_000_00);
    const marked = harvest('a', 10_000_00, { oldData: '2026-03-31' });
    const v = planView({ moves: [], rules: FY_2026_27 }, [
      statusRecord(marked, 'done', '2026-11-20T00:00:00Z'), statusRecord(marked, 'undone', '2026-11-21T00:00:00Z'), statusRecord(fresh, 'done', '2026-11-25T00:00:00Z'),
    ]);
    expect(v.gainDone).toBe(10_000_00);
    expect(v.done[0]).toMatchObject({ label: 'Marked done', note: undefined });
  });

  it('planView still counts a fresh move marked done', () => {
    const fresh = harvest('a', 10_000_00);
    const open = harvest('b', 4_000_00);
    const v = planView({ moves: [fresh, open], rules: FY_2026_27 }, [statusRecord(fresh, 'done', '2026-11-25T00:00:00Z')]);
    expect(v.gainDone).toBe(10_000_00);
    expect(v.gainTotal).toBe(14_000_00);
    expect(v.doneCount).toBe(1);
    expect(v.liveCount).toBe(2);
    expect(v.done[0]).toMatchObject({ label: 'Marked done', note: undefined });
  });

  it('planGaps adds one old_data line per old account', () => {
    const f = computeFamily({ members: [{ id: 'a', name: 'Asha', relation: 'self', age: 40, regime: 'new', income: [] }], securities: [{ isin: 'INE1', name: 'S', taxType: 'equity', listed: true, price: 100_00 }], txns: [{ id: 't', memberId: 'a', isin: 'INE1', date: '2025-01-01', side: 'buy', qty: 10_000, amount: 50_00, source: 'x', estimated: false }] }, '2026-11-22', FY_2026_27);
    const gaps = planGaps({ ...f, oldAccounts: [{ memberId: 'a', account: 'Zerodha', newest: '2026-03-31' }] }, []);
    expect(gaps.find((g) => g.key === 'old_data')).toMatchObject({
      memberId: 'a', href: '#import-a', action: 'Import',
      text: "Asha's Zerodha: newest data from 31 Mar 2026, so its moves may be out of date. Import today's holdings file.",
    });
  });

  it('planView laterSaving leaves out a marked gift and a marked switch, keeps unmarked ones', () => {
    const gift = (id: string, extra: Partial<Move> = {}) =>
      ({ id: `FY 2026-27|gift|${id}`, kind: 'gift', fromId: 'a', toId: 'p', gain: 1_000_00, saving: 100_00, taxAvoided: 100_00, noRoom: false, ...extra }) as unknown as Move;
    const sw = (id: string, extra: Partial<Move> = {}) =>
      ({ id: `FY 2026-27|switch_direct|${id}`, kind: 'switch_direct', memberId: 'a', gain: 0, taxFreeGain: 0, taxAvoided: 20_00, saving: 0, feeSavedPerYear: 5_00, noRoom: false, ...extra }) as unknown as Move;
    const v = planView({ moves: [gift('g1'), gift('g2', { roomMayBeSmaller: '2026-03-31' }), sw('s1'), sw('s2', { oldData: '2026-03-31' })], rules: FY_2026_27 }, []);
    expect(v.laterSaving).toBe(100_00 + 20_00);
  });

  it('planView nowTotal leaves out a marked harvest_loss', () => {
    const loss = (id: string, extra: Partial<Move> = {}) =>
      ({ id: `FY 2026-27|harvest_loss|${id}`, kind: 'harvest_loss', memberId: 'a', loss: 1_000_00, term: 'st', saving: 200_00, taxAvoided: 200_00, noRoom: false, ...extra }) as unknown as Move;
    const v = planView({ moves: [loss('l1'), loss('l2', { oldData: '2026-03-31' })], rules: FY_2026_27 }, []);
    expect(v.nowTotal).toBe(200_00);
  });

  it('planView keeps a done placement move out of Done this season and the counts', () => {
    const place = { id: 'FY 2026-27|place_sip|a>p|INF1|', kind: 'place_sip', fromId: 'a', toId: 'p', isin: 'INF1', account: '', qty: 0, value: 1_20_000_00, monthly: 10_000_00, yearlyGift: 1_20_000_00, savingPerYear: 20_000_00, saving10y: 2_00_000_00, saving: 20_000_00, taxAvoided: 20_000_00, costs: 0, reasons: [] } as unknown as Move;
    const v = planView({ moves: [], rules: FY_2026_27 }, [statusRecord(place, 'done', '2026-11-25T00:00:00Z')]);
    expect(v.done).toEqual([]);
    expect(v.doneCount).toBe(0);
    expect(v.liveCount).toBe(0);
  });

  it('sleepOnIt asks first only for a placement gift over ₹5 L', () => {
    const sip = (value: number) => ({ kind: 'place_sip', value }) as unknown as Move;
    const holding = (value: number) => ({ kind: 'place_holding', value }) as unknown as Move;
    expect(sleepOnIt(sip(5_00_000_00))).toBe(false);
    expect(sleepOnIt(sip(5_00_000_01))).toBe(true);
    expect(sleepOnIt(holding(6_00_000_00))).toBe(true);
    expect(sleepOnIt({ kind: 'gift', value: 9_00_000_00 } as unknown as Move)).toBe(false);
  });

  it('nameList joins names in plain English', () => {
    expect(nameList(['Hari'])).toBe('Hari');
    expect(nameList(['Hari', 'Kabir'])).toBe('Hari and Kabir');
    expect(nameList(['Hari', 'Kabir', 'Meera'])).toBe('Hari, Kabir and Meera');
  });

  it('planGaps asks for income a member with holdings needs for harvest room (#193)', () => {
    const asha = (income: Member['income']): Member => ({ id: 'a', name: 'Asha', relation: 'self', age: 40, regime: 'new', income });
    const run = (income: Member['income']) => planGaps(computeFamily({ members: [asha(income)], securities: [{ isin: 'INE1', name: 'S', taxType: 'equity', listed: true, price: 100_00 }], txns: [{ id: 't', memberId: 'a', isin: 'INE1', date: '2025-01-01', side: 'buy', qty: 10_000, amount: 50_00, source: 'x', estimated: false }] }, '2026-11-22', FY_2026_27), []);
    expect(run(undefined).find((g) => g.key === 'income_needed')).toEqual({
      memberId: 'a', key: 'income_needed', href: '#family', action: 'Add income',
      text: "Add Asha's income to see their harvest room. Until then no harvest or fund switch is suggested: near ₹12 L or ₹50 L of income, either can cost tax.",
    });
    expect(run([{ kind: 'other', amount: 24_00_000_00, from: 'band', band: 'Above ₹24 L (30%)' }]).find((g) => g.key === 'income_needed')?.text)
      .toBe("Add Asha's income as amounts to see their harvest room. The top tax slab doesn't say how near ₹50 L of income it is, where a harvest can cost tax.");
    expect(run([]).map((g) => g.key)).not.toContain('income_needed');
    const you = computeFamily({ members: [{ ...asha(undefined), name: 'You' }], securities: [{ isin: 'INE1', name: 'S', taxType: 'equity', listed: true, price: 100_00 }], txns: [{ id: 't', memberId: 'a', isin: 'INE1', date: '2025-01-01', side: 'buy', qty: 10_000, amount: 50_00, source: 'x', estimated: false }] }, '2026-11-22', FY_2026_27);
    expect(planGaps(you, []).find((g) => g.key === 'income_needed')?.text).toMatch(/^Add your income to see your harvest room\./);
  });

  it('planGaps names a broker sale of unknown kind, one card per account, with the file that settles it (#190)', () => {
    const asha: Member = { id: 'a', name: 'Asha', relation: 'self', age: 40, regime: 'new', income: [{ kind: 'salary', amount: 20_00_000_00, from: 'manual' }] };
    const f = computeFamily({ members: [asha], securities: [{ isin: 'INE1', name: 'S', taxType: 'equity', listed: true, price: 100_00 }], txns: [{ id: 't', memberId: 'a', isin: 'INE1', date: '2025-01-01', side: 'buy', qty: 10_000, amount: 50_00, source: 'x', account: 'Z', estimated: false }],
      brokerSummaries: [{ memberId: 'a', account: 'Z', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-20', equityShortTerm: null, equityLongTerm: null, mfShortTerm: null, mfLongTerm: 50_000_00 } }] } as unknown as FamilyState, '2026-11-22', FY_2026_27);
    const cards = planGaps(f, []).filter((g) => g.key === 'sale_type_unknown');
    expect(cards).toEqual([{
      memberId: 'a', key: 'sale_type_unknown', href: '#import-a', action: 'Import',
      text: "Asha: Zerodha's tax P&L has sales the trade history doesn't show, so we can't tell what kind of holding they were. Until then only sell-and-buy-back moves are suggested, sized as if those sales used the tax-free room. Import the fund tradebook for Z (or the detailed CAS) covering this year's sales.",
    }]);
  });

  it('a shares sale of unknown kind also asks for the tax P&L again, for a buyback saved before #203', () => {
    const asha: Member = { id: 'a', name: 'Asha', relation: 'self', age: 40, regime: 'new', income: [{ kind: 'salary', amount: 20_00_000_00, from: 'manual' }] };
    // A gold ETF sold in the account this year makes a Shares correction of unknown kind.
    const f = computeFamily({ members: [asha], securities: [{ isin: 'INF000GLD099', name: 'Gold ETF', taxType: 'other_lt', listed: true, price: 100_00 }, { isin: 'INE1', name: 'S', taxType: 'equity', listed: true, price: 100_00 }],
      txns: [{ id: 't', memberId: 'a', isin: 'INE1', date: '2025-01-01', side: 'buy', qty: 10_000, amount: 50_00, source: 'x', account: 'Z' }, { id: 'b', memberId: 'a', isin: 'INF000GLD099', date: '2024-01-01', side: 'buy', qty: 10_000, amount: 50_00, source: 'x', account: 'Z' }, { id: 's', memberId: 'a', isin: 'INF000GLD099', date: '2026-06-01', side: 'sell', qty: 10_000, amount: 80_00, source: 'x', account: 'Z' }],
      brokerSummaries: [{ memberId: 'a', account: 'Z', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-20', equityShortTerm: null, equityLongTerm: 5_030_00, mfShortTerm: null, mfLongTerm: null } }] } as unknown as FamilyState, '2026-11-22', FY_2026_27);
    expect(planGaps(f, []).find((g) => g.key === 'sale_type_unknown')?.text).toMatch(/Import Z's tradebooks going back to when the sold units were bought\. If shares left Z in a buyback this year, import Zerodha's tax P&L again too\.$/);
  });

  it('planGaps adds one old_room line per member, after their old_data lines', () => {
    const f = computeFamily({ members: [{ id: 'a', name: 'Asha', relation: 'self', age: 40, regime: 'new', income: [] }], securities: [{ isin: 'INE1', name: 'S', taxType: 'equity', listed: true, price: 100_00 }], txns: [{ id: 't', memberId: 'a', isin: 'INE1', date: '2025-01-01', side: 'buy', qty: 10_000, amount: 50_00, source: 'x', estimated: false }] }, '2026-11-22', FY_2026_27);
    const gaps = planGaps({ ...f, oldAccounts: [{ memberId: 'a', account: 'Zerodha', newest: '2026-03-31' }], oldRoom: [{ memberId: 'a', since: '2026-03-31' }] }, []);
    const keys = gaps.map((g) => g.key);
    expect(keys.filter((k) => k === 'old_room')).toHaveLength(1);
    expect(keys.indexOf('old_room')).toBe(keys.indexOf('old_data') + 1);
    expect(gaps.find((g) => g.key === 'old_room')).toMatchObject({
      memberId: 'a', href: '#import-a', action: 'Import',
      text: "Asha's tax-free room: gains booked since 31 Mar 2026 may not be counted. Import this year's tax P&L.",
    });
  });
});

describe('switch and loss card lines (#76, #115)', () => {
  const base = { id: 'm', isin: 'INF000X01RG1', name: 'Example Fund', account: '', qty: 1, value: 1, taxAvoided: 0, costs: 0, saving: 0, reasons: [] };
  const sw = (o: object = {}) => ({ ...base, kind: 'switch_direct', memberId: 'a', gain: 0, tax: 0, feeSavedPerYear: 0, taxFreeGain: 0, when: 'now', ...o }) as Move;
  const loss = (o: object = {}) => ({ ...base, kind: 'harvest_loss', memberId: 'a', loss: 1, term: 'st', ...o }) as Move;

  it('a switch with a direct twin names it and gives its ISIN; without one, no line (the card says to find it at the fund house)', () => {
    expect(directPlanLine(sw({ toIsin: 'INF000X01DG1', toName: 'Example Fund - Direct Plan - Growth' })))
      .toBe('Direct plan to buy: Example Fund - Direct Plan - Growth · ISIN INF000X01DG1');
    expect(directPlanLine(sw({ toIsin: 'INF000X01DG1' }))).toBe('Direct plan to buy: ISIN INF000X01DG1');
    expect(directPlanLine(sw())).toBeNull();
    expect(directPlanLine({ name: 'Example Fund - Regular Plan', toIsin: 'INF000X01DG1', toName: 'Example Fund - Direct Plan' })).toBe('Direct plan to buy: Example Fund - Direct Plan · ISIN INF000X01DG1');
    // Same scheme name as the held fund (a current funds file): the ISIN alone.
    expect(directPlanLine(sw({ toIsin: 'INF000X01DG1', toName: 'Example Fund' }))).toBe('Direct plan to buy: ISIN INF000X01DG1');
  });

  it('a loss on an unlisted fund says to check the exit load; a listed share\'s loss and other moves do not', () => {
    expect(exitLoadLine(loss({ exitLoadCheck: true }))).toBe('Check the exit load in your fund statement before selling. Any exit load is not in the figures here.');
    expect(exitLoadLine(loss())).toBeNull();
    expect(exitLoadLine(sw())).toBeNull();
  });
});

describe('wait card room line (#149)', () => {
  const wait = (o: object = {}) => ({ id: 'w', isin: 'INE000X01011', name: 'H Ltd', account: '', qty: 1_000_000, value: 1, taxAvoided: 0, costs: 0, saving: 0, reasons: [],
    kind: 'wait', memberId: 'a', gain: 40_000_00, until: '2026-12-07', days: 23, ...o }) as Move;
  const nameOf = (id: string) => (id === 'a' ? 'Asha' : 'You');

  it('says the gain can be made tax-free inside the member\'s room once it turns long-term', () => {
    expect(waitRoomLine(wait({ harvestRoom: 40_000_00, harvestQty: 1_000_000 }), nameOf)).toBe("After 7 Dec this gain (₹40,000 at today's price) can be made tax-free inside Asha's room: sell and buy back before 31 Mar. Check the figures again on the day.");
  });
  it('names the part that fits when the room left is smaller than the gain', () => {
    expect(waitRoomLine(wait({ harvestRoom: 9_900_00, harvestQty: 330_000, until: '2027-01-11' }), nameOf)).toBe("After 11 Jan, 33 shares (₹9,900 of gain at today's price) can be made tax-free inside Asha's room: sell and buy back before 31 Mar. Check the figures again on the day.");
  });
  it('reads "your room" for You, and has no line without room or on other moves', () => {
    expect(waitRoomLine(wait({ memberId: 'me', harvestRoom: 40_000_00, harvestQty: 1_000_000 }), nameOf)).toBe("After 7 Dec this gain (₹40,000 at today's price) can be made tax-free inside your room: sell and buy back before 31 Mar. Check the figures again on the day.");
    expect(waitRoomLine(wait(), nameOf)).toBeNull();
    expect(waitRoomLine({ ...wait(), kind: 'harvest_gain' } as Move, nameOf)).toBeNull();
  });
});

describe('the savings moment (#108)', () => {
  const at = '2026-11-25T00:00:00Z';
  const base = { account: '', qty: 1, value: 0, taxAvoided: 0, costs: 0, saving: 0, reasons: [] };
  const harvest = (id: string, gain: number, extra: Partial<Move> = {}) =>
    ({ ...base, id: `FY 2026-27|${id}`, kind: 'harvest_gain', memberId: 'a', isin: `INE${id}`, name: `Share ${id}`, gain, saving: gain / 10, ...extra }) as Move;
  const loss = (id: string): Move => ({ ...base, id: `FY 2026-27|${id}`, kind: 'harvest_loss', memberId: 'a', isin: `INE${id}`, name: `Share ${id}`, loss: 5_000_00, term: 'lt', saving: 600_00 });
  const wait = (id: string): Move => ({ ...base, id: `FY 2026-27|${id}`, kind: 'wait', memberId: 'a', isin: `INE${id}`, name: `Share ${id}`, until: '2027-01-10', days: 40, gain: 4_000_00, saving: 300_00 }) as Move;
  const sw = (id: string, when: 'now' | 'wait' | 'next_year', taxFreeGain = 2_000_00): Move =>
    ({ ...base, id: `FY 2026-27|${id}`, kind: 'switch_direct', memberId: 'a', isin: `INF${id}`, name: `Fund ${id}`, gain: taxFreeGain, tax: 0, feeSavedPerYear: 900_00, taxFreeGain, when });
  const view = (moves: Move[], records: Parameters<typeof planView>[1] = []) => planView({ moves, rules: FY_2026_27 }, records);

  describe('Harvest done (C-3)', () => {
    it('needs every move that can be done now done, and at least one', () => {
      expect(harvestDone(view([]))).toBe(false);
      const a = harvest('1', 10_000_00);
      expect(harvestDone(view([a]))).toBe(false);
      expect(harvestDone(view([], [statusRecord(a, 'done', at)]))).toBe(true);
    });

    it('leaves out switches not yet due, so no one has to tick a switch they cannot make', () => {
      const a = harvest('1', 10_000_00);
      const later = sw('2', 'next_year');
      expect(harvestDone(view([later], [statusRecord(a, 'done', at)]))).toBe(true);
      // A switch due now still has to be ticked.
      expect(harvestDone(view([sw('3', 'now')], [statusRecord(a, 'done', at)]))).toBe(false);
      // Only a not-yet-due switch left, nothing done: not harvest done.
      expect(harvestDone(view([later]))).toBe(false);
    });

    it('is not "basket full": a loss or wait move still to tick keeps it open, and a flagged open move does too', () => {
      const a = harvest('1', 10_000_00);
      const done = [statusRecord(a, 'done', at)];
      expect(harvestDone(view([loss('2')], done))).toBe(false);
      expect(harvestDone(view([wait('3')], done))).toBe(false);
      expect(harvestDone(view([harvest('4', 1_000_00, { oldData: '2026-03-31' })], done))).toBe(false);
    });
  });

  it('basket level is gainDone / gainTotal, 0 with nothing to fill; new gains lower it', () => {
    const a = harvest('1', 10_000_00);
    const b = harvest('2', 30_000_00);
    expect(basketLevel(view([a, b]))).toBe(0);
    expect(basketLevel(view([b], [statusRecord(a, 'done', at)]))).toBe(0.25);
    expect(basketLevel(view([], [statusRecord(a, 'done', at)]))).toBe(1);
    expect(basketLevel(view([loss('3')]))).toBe(0);
    // A flagged done move never fills it.
    const old = harvest('4', 10_000_00, { oldData: '2026-03-31' });
    expect(basketLevel(view([b], [statusRecord(old, 'done', at)]))).toBe(0);
  });

  it('"How it adds up": one counted row per move with a tax-free gain, summing to gainTotal; flagged rows not counted', () => {
    const a = harvest('1', 10_000_00);
    const b = harvest('2', 30_000_00);
    const old = harvest('3', 5_000_00, { oldData: '2026-03-31' });
    const room = harvest('4', 7_000_00, { roomMayBeSmaller: '2026-04-15' });
    const v = view([b, old, loss('5'), wait('6'), sw('7', 'next_year', 0), sw('8', 'now', 2_500_00)], [statusRecord(a, 'done', at), statusRecord(room, 'done', at)]);
    const rows = addsUp(v);
    expect(rows.filter((r) => r.counted).map((r) => [r.move.isin.slice(3), r.gain, r.done])).toEqual([['1', 10_000_00, true], ['2', 30_000_00, false], ['8', 2_500_00, false]]);
    expect(rows.filter((r) => r.counted).reduce((x, r) => x + r.gain, 0)).toBe(v.gainTotal);
    expect(rows.filter((r) => !r.counted).map((r) => [r.move.isin.slice(3), r.reason])).toEqual([
      ['4', "gains booked since 15 Apr 2026 may not have been counted, so the tax-free room may have been smaller"],
      ['3', 'it was based on data from 31 Mar 2026'],
    ]);
  });

  describe("Home's headline (#141)", () => {
    const o = { family: 'Mehta family', isSample: true, rules: FY_2026_27, ended: false };
    const text = (h: ReturnType<typeof homeHeadline>) => h && `${h.lead}${h.figure}${h.tail}`;

    it('before done: can make the whole figure before the year ends, estimated', () => {
      const h = homeHeadline(view([harvest('1', 10_000_00), harvest('2', 5_000_00)]), o)!;
      expect(text(h)).toBe('The Mehta family can make 1500000 of gains tax\u2011free before 31 March, estimated.');
      expect(h.say).toMatch(/estimated$/);
    });

    it('after Harvest done: made the done figure this season, estimated; "Your family" has no "The"', () => {
      const a = harvest('1', 10_000_00);
      const h = homeHeadline(view([a], [statusRecord(a, 'done', at)]), { ...o, family: 'Your family', isSample: false })!;
      expect(text(h)).toBe('Your family made 1000000 of gains tax\u2011free this season, estimated.');
    });

    it('after the year ends with moves open: only what was done, named by the year, never "before 31 March"', () => {
      const a = harvest('1', 10_000_00), b = harvest('2', 5_000_00);
      const h = homeHeadline(view([a, b], [statusRecord(a, 'done', at)]), { ...o, ended: true })!;
      expect(text(h)).toBe(`The Mehta family made 1000000 of gains tax\u2011free in ${FY_2026_27.label}, estimated.`);
      expect(homeHeadline(view([a, b]), { ...o, ended: true })).toBeNull();
    });

    it('says "about" only when a counted approximate move is in the figure, and nothing in the zero state', () => {
      expect(homeHeadline(view([harvest('1', 10_000_00, { approx: true } as Partial<Move>)]), o)!.about).toBe(true);
      expect(homeHeadline(view([harvest('1', 10_000_00)]), o)!.about).toBe(false);
      expect(homeHeadline(view([loss('1')]), o)).toBeNull();
    });
  });

  describe('"What\'s left" after Harvest done (#141)', () => {
    const names: Record<string, string> = { a: 'Meera', b: 'You' };
    const nameOf = (id: string) => names[id] ?? id;
    const gap = (memberId: string, key: string) => ({ memberId, key, href: `#import-${memberId}` }) as Parameters<typeof whatsLeft>[1][number];

    it('asks for each missing import in a short line, once per member and file, with the link that fixes it', () => {
      const v = view([], [statusRecord(harvest('1', 1_000_00), 'detected_done', at)]);
      const lines = whatsLeft(v, [gap('a', 'old_room'), gap('a', 'pnl_again'), gap('b', 'no_holdings'), gap('a', 'funds_no_dates'), gap('a', 'funds_to_check')], nameOf, FY_2026_27);
      expect(lines.map((l) => [l.text, l.href])).toEqual([
        ["Import Meera's tax P&L for this year.", '#import-a'],
        ['Import your holdings file.', '#import-b'],
        ["Import Meera's detailed CAS.", '#import-a'],
        ["Pick a tax type for Meera's funds to check.", '#import-a'],
        ['The tax-free room resets on 1 Apr 2027.', undefined],
      ]);
    });

    it('a flagged done move asks for its import and never promises it will count later', () => {
      const room = harvest('1', 90_000_00, { roomMayBeSmaller: '2026-04-01' });
      const lines = whatsLeft(view([], [statusRecord(room, 'done', at)]), [gap('a', 'old_room')], nameOf, FY_2026_27).map((l) => l.text);
      expect(lines).toContain("Import Meera's tax P&L for this year.");
      expect(lines.join(' ')).not.toMatch(/counts? once|will count|count it/i);
    });

    it('moves marked done by hand ask for a settle check and the new statements; detected ones and waits do not', () => {
      const marked = whatsLeft(view([], [statusRecord(harvest('1', 1_000_00), 'done', at)]), [], nameOf, FY_2026_27).map((l) => l.text);
      expect(marked).toEqual([
        "Check each sale in your broker's tax P&L once it settles.",
        'Import the new statements so next year starts from the new buy prices.',
        'The tax-free room resets on 1 Apr 2027.',
      ]);
      expect(whatsLeft(view([], [statusRecord(harvest('1', 1_000_00), 'detected_done', at)]), [], nameOf, FY_2026_27).map((l) => l.text))
        .toEqual(['The tax-free room resets on 1 Apr 2027.']);
      // A wait is a sale on a later day; it buys nothing back, so it asks only for the settle check.
      expect(whatsLeft(view([], [statusRecord(wait('2'), 'done', at)]), [], nameOf, FY_2026_27).map((l) => l.text))
        .toEqual(["Check each sale in your broker's tax P&L once it settles.", 'The tax-free room resets on 1 Apr 2027.']);
    });

    it('the reset line is always last and muted', () => {
      const lines = whatsLeft(view([]), [], nameOf, FY_2026_27);
      expect(lines.at(-1)).toEqual({ text: 'The tax-free room resets on 1 Apr 2027.', muted: true });
    });
  });

  describe('share line (C-5)', () => {
    it('says "made" only for gainDone, "can be made" for gainTotal before anything is done, and always "estimated"', () => {
      const a = harvest('1', 2_38_636_00);
      expect(shareLine(view([a]))).toBe('₹2,38,636 of family gains can be made tax-free this year (estimated, via Harvesting)');
      expect(shareLine(view([harvest('2', 1_000_00)], [statusRecord(a, 'done', at)]))).toBe('₹2,38,636 of family gains made tax-free this year (estimated, via Harvesting)');
    });

    it('uses "about" when an approximate-cost move counts toward the shared figure', () => {
      const approx = harvest('1', 50_000_00, { approx: true });
      const exact = harvest('2', 10_000_00);
      expect(shareLine(view([approx, exact]))).toBe('About ₹60,000 of family gains can be made tax-free this year (estimated, via Harvesting)');
      // Once something is done, only the done moves decide.
      expect(shareLine(view([approx], [statusRecord(exact, 'done', at)]))).toBe('₹10,000 of family gains made tax-free this year (estimated, via Harvesting)');
      // A flagged approx move doesn't count, so it doesn't make the line "about".
      expect(shareLine(view([exact, harvest('3', 1_000_00, { approx: true, oldData: '2026-03-31' })]))).toMatch(/^₹10,000/);
    });

    it('is null in the zero state', () => {
      expect(shareLine(view([loss('1')]))).toBeNull();
    });
  });

  it('toasts: a flagged tick gives its reason and never promises a later count; Harvest done says estimated or about', () => {
    expect(doneToast(harvest('1', 1_000_00))).toBe('Marked done.');
    expect(doneToast(harvest('1', 1_000_00, { oldData: '2026-03-31' }))).toBe('Marked done. Not counted: it was based on data from 31 Mar 2026.');
    expect(harvestDoneToast(view([], [statusRecord(harvest('1', 2_38_636_00), 'done', at)]))).toBe('₹2,38,636 of gains made tax-free this season, estimated. See you next March.');
    expect(harvestDoneToast(view([], [statusRecord(harvest('1', 2_38_636_00, { approx: true }), 'done', at)]))).toBe('About ₹2,38,636 of gains made tax-free this season, estimated. See you next March.');
  });
});

describe("Home's top three moves (#148)", () => {
  const mv = (id: string, kind: Move['kind'], saving: number, extra: object = {}) =>
    ({ id, kind, memberId: 'a', isin: 'INE000X01011', name: id, account: '', qty: 1, value: 1, taxAvoided: saving, costs: 0, saving, reasons: [], ...extra }) as unknown as Move;
  const ids = (ms: Move[]) => ms.map((m) => m.id);

  it('takes the biggest move of each kind before filling by size, so a loss move is never hidden', () => {
    const moves = [
      mv('g1', 'harvest_gain', 16_000_00), mv('g2', 'harvest_gain', 9_000_00), mv('gift', 'gift', 12_000_00),
      mv('w1', 'wait', 3_900_00), mv('w2', 'wait', 5_000_00), mv('l1', 'harvest_loss', 800_00), mv('l2', 'harvest_loss', 850_00),
    ];
    // Biggest tax-free (g1), loss (l2) and wait (w2), shown in the plan's order.
    expect(ids(homeMoves(moves))).toEqual(['g1', 'w2', 'l2']);
  });

  it('fills free slots by size when a kind is missing, and keeps the plan order', () => {
    const moves = [mv('g1', 'harvest_gain', 16_000_00), mv('g2', 'harvest_gain', 9_000_00), mv('s1', 'switch_direct', 12_000_00), mv('w1', 'wait', 3_900_00)];
    expect(ids(homeMoves(moves))).toEqual(['g1', 's1', 'w1']);
    expect(ids(homeMoves(moves.slice(0, 2)))).toEqual(['g1', 'g2']);
  });

  it('a move with nothing left to do is picked only to fill a slot', () => {
    const moves = [mv('l0', 'harvest_loss', 0, { noRoom: true }), mv('g1', 'harvest_gain', 16_000_00), mv('l1', 'harvest_loss', 800_00), mv('w1', 'wait', 3_900_00), mv('g2', 'harvest_gain', 9_000_00)];
    expect(ids(homeMoves(moves))).toEqual(['g1', 'l1', 'w1']);
    expect(ids(homeMoves(moves, 4))).toEqual(['g1', 'l1', 'w1', 'g2']);
  });
});

describe('moves left to do agree with the Plan screen (#154)', () => {
  const mv = (id: string) => ({ id, kind: 'harvest_gain', gain: 1_000_00, saving: 100_00, noRoom: false }) as unknown as Move;
  const [a, b, c] = [mv('a'), mv('b'), mv('c')];
  // Plan's done list counts only this year's moves, so the agreement test uses this year's ids.
  const fy = (id: string) => mv(`FY 2026-27|harvest_gain|${id}`);

  it('leaves out a move seen as done in a statement, which never sets the tick', () => {
    const records = [statusRecord(b, 'detected_done', 't1')];
    expect(movesNotDone([a, b, c], {}, records).map((m) => m.id)).toEqual(['a', 'c']);
  });

  it('leaves out a move ticked done by hand, and brings back one ticked and then unticked', () => {
    expect(movesNotDone([a, b, c], { a: true, c: false }, []).map((m) => m.id)).toEqual(['b', 'c']);
  });

  it('keeps a move whose only record is shown or done-then-undone', () => {
    const records = [statusRecord(a, 'shown', 't1'), statusRecord(b, 'done', 't1'), statusRecord(b, 'undone', 't2')];
    expect(movesNotDone([a, b], { b: false }, records).map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('gives the same open moves as the Plan screen for a mixed history', () => {
    // a ticked; b seen in a statement; c ticked then unticked; d ticked then seen in a statement; e untouched.
    const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map(fy) as [Move, Move, Move, Move, Move];
    const records = [
      statusRecord(a, 'done', 't1'), statusRecord(b, 'detected_done', 't1'),
      statusRecord(c, 'done', 't1'), statusRecord(c, 'undone', 't2'),
      statusRecord(d, 'done', 't1'), statusRecord(d, 'detected_done', 't2'),
    ];
    const fam = computeFamily({ members: [], securities: [], txns: [] }, '2026-12-04', FY_2026_27);
    const all = { ...fam, moves: [a, b, c, d, e] };
    const ids = (ms: Move[]) => ms.map((m) => m.id);
    expect(ids(movesNotDone(all.moves, { [a.id]: true, [c.id]: false, [d.id]: true }, records))).toEqual([c.id, e.id]);
    expect(ids(planView(all, records).open)).toEqual([c.id, e.id]);
  });
});

describe('the share date question (#180)', () => {
  const u = (over: Partial<UndatedShare> = {}): UndatedShare => ({ memberId: 'a', isin: 'X', account: 'Zerodha', qty: 150 * 10_000, ref: '2026-03-31', before: '2026-01-14', fileSaysShort: true, ...over });
  const fam = (undatedShares: UndatedShare[]) => ({
    asOf: '2026-11-22', holdingsNotes: { trimmed: [], staleFiles: [], corporateActions: [], undatedShares },
    tradebookFrom: { 'a|zerodha': '2026-01-15' },
    securities: new Map([['X', { isin: 'X', name: 'X Ltd', taxType: 'equity' as const, listed: true, price: 2000_00 }], ['Y', { isin: 'Y', name: 'Y Ltd', taxType: 'equity' as const, listed: true, price: 100_00 }]]),
  });

  it('asks about the shares a yes can count, dated today less 12 months, with their value and the tradebook dates to fetch', () => {
    const today = u({ isin: 'Y', ref: '2026-11-22' }); // a file of today already says these are short-term
    const q = shareQuestion(fam([u(), today, u({ memberId: 'b' })]), 'a')!;
    expect(q).toMatchObject({ asked: '2025-11-22', value: 3_00_000_00, from: '2025-01-15', to: '2026-01-14', account: 'Zerodha' });
    expect(q.shares.map((s) => s.name)).toEqual(['X Ltd']);
    expect(shareQuestion(fam([today]), 'a')).toBeNull();
  });

  it('lists answers already given, and asks nothing about those shares', () => {
    const f = fam([u({ answered: '2025-11-20' })]);
    expect(shareQuestion(f, 'a')).toBeNull();
    expect(heldAnswers(f, 'a')).toMatchObject([{ isin: 'X', answered: '2025-11-20' }]);
  });
});

describe('what each gap card could unlock, and the check that it did (#180)', () => {
  const me = (id: string, name: string): Member => ({ id, name, relation: 'self', age: 40, regime: 'new', income: [{ kind: 'other', amount: 20_00_000_00, from: 'manual' }] });
  const secs: Security[] = [
    { isin: 'X', name: 'X Ltd', taxType: 'equity', listed: true, price: 2000_00 },
    { isin: 'INF1', name: 'Fund A', taxType: 'equity', listed: false, price: 100_00 },
    { isin: 'INF2', name: 'Fund B', taxType: 'slab', listed: false, price: 100_00 },
  ];
  const guess = (isin: string, units: number, costRs: number): Txn => ({ id: `g${isin}`, memberId: 'a', isin, date: '2025-01-01', side: 'buy', qty: units * 10_000, amount: units * costRs * 100, source: 'x', estimated: true, account: 'Folio' });

  it('funds with no dates: up to their unsold equity gain, within the room; slab funds use no room', () => {
    // Fund A: 1,000 units, ₹50 cost, ₹100 now → ₹50,000 of gain. Fund B is slab-taxed: no room, no figure.
    const fam = computeFamily({ members: [me('a', 'Asha')], securities: secs, txns: [guess('INF1', 1000, 50), guess('INF2', 1000, 50)] }, '2026-11-22', FY_2026_27);
    const gap = planGaps(fam, []).find((g) => g.key === 'funds_no_dates')!;
    expect(gapBenefit(fam, gap)).toEqual({ amount: 50_000_00, upTo: true });
    // 3,000 units: ₹1,50,000 of gain, more than the ₹1,25,000 room.
    const big = computeFamily({ members: [me('a', 'Asha')], securities: secs, txns: [guess('INF1', 3000, 50)] }, '2026-11-22', FY_2026_27);
    expect(gapBenefit(big, planGaps(big, []).find((g) => g.key === 'funds_no_dates')!)).toEqual({ amount: 1_25_000_00, upTo: true });
  });

  it('a member with nothing imported: up to their room; other gaps carry no figure', () => {
    const fam = computeFamily({ members: [me('a', 'Asha'), me('k', 'Kiran')], securities: secs, txns: [guess('INF1', 10, 50)] }, '2026-11-22', FY_2026_27);
    const gaps = planGaps(fam, []);
    expect(gapBenefit(fam, gaps.find((g) => g.key === 'no_holdings')!)).toEqual({ amount: 1_25_000_00, upTo: true });
    expect(gapBenefit(fam, { memberId: 'a', key: 'old_data' })).toBeNull();
  });

  it('shares: the exact gain a yes would make tax-free, from the plan worked out both ways', () => {
    // As in openingLots.test.ts: 150 older units at ₹1,000, worth ₹2,000; 113 fit the room with the 10% cushion.
    const input = {
      members: [me('a', 'Asha')], securities: secs,
      txns: [{ id: 't1', memberId: 'a', isin: 'X', date: '2026-01-15', side: 'buy' as const, qty: 10 * 10_000, amount: 15_000_00, source: 'Trade history · tb', account: 'Zerodha' }],
      positions: [{ memberId: 'a', isin: 'X', account: 'Zerodha', qty: 160 * 10_000, ltQty: 0, cost: 1_65_000_00, asOf: '2026-03-31', source: 'Zerodha holdings' }],
    };
    const fam = computeFamily(input, '2026-11-22', FY_2026_27);
    const q = shareQuestion(fam, 'a')!;
    expect(answerGain(input, fam, 'a', q)).toBe(1_13_000_00);
  });

  it('a gap that goes away is cleared with the tax-free gain it added; one still there after a file that could fix it is still missing', () => {
    const memory = gapMemory();
    const gap = (imports: number) => ({ k: 'a|shares_no_dates|0', memberId: 'a', label: "Asha's shares", imports });
    expect(checkGaps(memory, 'fam1', [gap(1)], 0)).toEqual({ cleared: [], stillMissing: [] });
    // A file that could fix it was imported for Asha, and the gap is still there.
    expect(checkGaps(memory, 'fam1', [gap(2)], 0).stillMissing).toEqual([gap(2).k]);
    expect(checkGaps(memory, 'fam1', [], 1_13_000_00)).toEqual({ cleared: [{ k: gap(2).k, label: "Asha's shares", gained: 1_13_000_00 }], stillMissing: [] });
    // It stays cleared on later renders, and leaves the cleared list if it comes back (an answer taken back).
    expect(checkGaps(memory, 'fam1', [], 1_13_000_00).cleared).toHaveLength(1);
    expect(checkGaps(memory, 'fam1', [gap(2)], 0)).toEqual({ cleared: [], stillMissing: [] });
  });

  it('gaps cleared together share one line, so the gain is counted once', () => {
    const memory = gapMemory();
    const funds = { k: 'r|funds_no_dates|0', memberId: 'r', label: "Ravi's fund buy dates", imports: 0 };
    const old = { k: 'r|old_data|0', memberId: 'r', label: "Ravi's old data", imports: 0 };
    checkGaps(memory, 'fam1', [funds, old], 0);
    expect(checkGaps(memory, 'fam1', [], 50_000_00).cleared).toEqual([{ k: `${funds.k} ${old.k}`, label: "Ravi's fund buy dates and Ravi's old data", gained: 50_000_00 }]);
  });

  it('another family (sign-out, the sample, a restore) starts afresh: nothing of the last one shows as cleared', () => {
    const memory = gapMemory();
    checkGaps(memory, 'fam1', [{ k: 'a|shares_no_dates|0', memberId: 'a', label: "Asha's shares", imports: 0 }], 0);
    expect(checkGaps(memory, 'sample', [], 5_00_000_00)).toEqual({ cleared: [], stillMissing: [] });
  });
});
