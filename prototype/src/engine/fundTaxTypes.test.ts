import { describe, expect, it } from 'vitest';
import { classifyFund, overrideIsStale } from './categories';
import overrides from './fund-overrides.json';
import { buildLedger } from './ledger';
import { newlyKnownFunds, withFunds, type FundsFile } from './market';
import { FY_2026_27 as R } from './rules';
import { longTermMonthsFor, normalIncomeOf, shownLongTermMonths, taxForYear, type GainBuckets } from './tax';
import { computeFamily, simulateSale, type FamilyState } from './family';
import { QTY_SCALE, type Member, type Security } from './types';

// D1a (#40): category defaults, curated overrides and the unlisted `check` term.
// Design: docs/superpowers/specs/2026-11-28-fund-tax-types-design.md §2, §3, §7. Fund names are real AMFI names
// (NAVAll.txt, 29 Nov 2026) unless a test says otherwise.

const t = (category: string, name: string) => classifyFund(category, name);
const OLD_INDEX = 'Other Scheme - Index Funds';
const NEW_INDEX = 'Index Funds - Equity Funds';
const OTHER_ETF = 'Other Scheme - Other  ETFs';
const EQUITY_ETF = 'Exchange Traded Funds (ETFs) - Equity ETF';
const OLD_FOF = 'Other Scheme - FoF Domestic';
const NEW_FOF = 'Fund of Funds Scheme (Domestic) - Fund of Funds Scheme (Domestic)';

describe('§2 index funds and ETFs that are not domestic equity', () => {
  it('overseas index funds are long-term other, unlisted', () => {
    expect(t(OLD_INDEX, 'Motilal Oswal S&P 500 Index Fund - Direct Plan')).toMatchObject({ taxType: 'other_lt', listed: false });
    expect(t(OLD_INDEX, 'ICICI Prudential NASDAQ 100 Index Fund - Growth')).toMatchObject({ taxType: 'other_lt', listed: false });
  });

  it('gold, silver and overseas ETFs filed as equity or other ETFs are long-term other, listed', () => {
    expect(t(EQUITY_ETF, 'Aditya Birla Sun Life Gold ETF')).toMatchObject({ taxType: 'other_lt', listed: true });
    expect(t(EQUITY_ETF, 'Aditya Birla Sun Life Silver ETF')).toMatchObject({ taxType: 'other_lt', listed: true });
    expect(t(OTHER_ETF, 'Motilal Oswal Nasdaq 100 ETF')).toMatchObject({ taxType: 'other_lt', listed: true });
    expect(t(OTHER_ETF, 'Nippon India ETF Hang Seng BeES')).toMatchObject({ taxType: 'other_lt', listed: true });
  });

  it('debt index funds and ETFs are slab, even when the index is a Nifty or BSE debt index', () => {
    expect(t(OLD_INDEX, 'Aditya Birla Sun Life CRISIL IBX SDL Jun 2032 Index Fund')).toMatchObject({ taxType: 'slab', listed: false });
    expect(t(OLD_INDEX, 'ICICI Prudential Nifty SDL Dec 2028 Index Fund')).toMatchObject({ taxType: 'slab', listed: false });
    expect(t(OLD_INDEX, 'Nippon India Nifty SDL Plus G-Sec - Jun 2028 Maturity 70:30 Index Fund')).toMatchObject({ taxType: 'slab' });
    expect(t(OTHER_ETF, 'Bharat Bond ETF - April 2030')).toMatchObject({ taxType: 'slab', listed: true });
    expect(t(OTHER_ETF, 'Nippon India ETF Nifty 1D Rate Liquid BeES')).toMatchObject({ taxType: 'slab', listed: true });
    expect(t(OTHER_ETF, 'DSP BSE Liquid Rate ETF')).toMatchObject({ taxType: 'slab', listed: true });
  });

  it('an equity index next to a debt index stays check (G-Sec 70:30 equity index fund)', () => {
    expect(t(OLD_INDEX, 'Edelweiss Nifty LargeMidcap250 Plus 8-13yr G-Sec 70:30 Index Fund').taxType).toBe('check');
  });

  it('G-Sec and PSU alone are not debt words, so these stay check', () => {
    expect(t(OTHER_ETF, 'SBI Nifty 10 yr Benchmark G-Sec ETF').taxType).toBe('check');
    expect(t(EQUITY_ETF, 'Kotak Nifty PSU Bank ETF').taxType).toBe('check');
    expect(t(OTHER_ETF, 'CPSE ETF').taxType).toBe('check');
  });

  it('a name that mixes India and the world stays check', () => {
    expect(t(OLD_INDEX, 'Edelweiss MSCI India Domestic & World Healthcare 45 Index Fund').taxType).toBe('check');
  });

  it('a name with both a debt word and a commodity or overseas word stays check (made-up names: AMFI has none)', () => {
    expect(t(OLD_INDEX, 'Example Gold and Gilt Index Fund').taxType).toBe('check');
    expect(t(OTHER_ETF, 'Example US Treasury Bond ETF').taxType).toBe('check');
  });

  it('domestic equity index funds and ETFs are unchanged', () => {
    expect(t(NEW_INDEX, 'UTI Nifty 50 Index Fund')).toMatchObject({ taxType: 'equity', listed: false });
    expect(t(EQUITY_ETF, 'Nippon India ETF Nifty BeES')).toMatchObject({ taxType: 'equity', listed: true });
  });
});

describe('§2 domestic funds of funds', () => {
  it('gold and silver FoFs are long-term other, unlisted', () => {
    expect(t(OLD_FOF, 'Nippon India Gold Savings Fund - Direct Plan')).toMatchObject({ taxType: 'other_lt', listed: false });
    expect(t(NEW_FOF, 'Axis Gold and Silver Passive FOF')).toMatchObject({ taxType: 'other_lt', listed: false });
    expect(t(NEW_FOF, 'Zerodha CASE Silver ETF FoF')).toMatchObject({ taxType: 'other_lt', listed: false });
  });

  it('debt and liquid FoFs are slab, unlisted', () => {
    expect(t(OLD_FOF, 'Bharat Bond FOF - April 2030')).toMatchObject({ taxType: 'slab', listed: false });
    expect(t(NEW_FOF, 'ALPHAGREP LIQUID OMNI FOF')).toMatchObject({ taxType: 'slab', listed: false });
  });

  it('Income Plus Arbitrage, equity, multi asset and hybrid FoFs stay check', () => {
    expect(t(OLD_FOF, 'HSBC Income Plus Arbitrage Active FOF').taxType).toBe('check');
    expect(t(OLD_FOF, 'Quantum Nifty 50 ETF FOF').taxType).toBe('check');
    expect(t(OLD_FOF, 'Quantum Multi Asset Active FOF').taxType).toBe('check');
    expect(t(OLD_FOF, 'Aditya Birla Sun Life Conservative Hybrid Active FOF').taxType).toBe('check');
    expect(t(NEW_FOF, 'Kotak Diversified Equity All Cap Omni FOF').taxType).toBe('check');
  });

  it('no name word ever makes a fund equity', () => {
    for (const h of [OLD_INDEX, OTHER_ETF, EQUITY_ETF, OLD_FOF, NEW_FOF])
      for (const n of ['Example Gold Fund', 'Example Liquid Fund', 'Example US Fund', 'Example Bond Fund'])
        expect(t(h, n).taxType).not.toBe('equity');
  });
});

describe('§7 unlisted funds whose type is not known yet', () => {
  const rs = (n: number) => Math.round(n * 100);
  const me: Member = { id: 'a', name: 'T', relation: 'self', age: 40, regime: 'new', type: 'person', income: [{ kind: 'salary', amount: rs(20_00_000), from: 'manual' }] };
  const sec: Security = { isin: 'INF000BAF001', name: 'Example Balanced Advantage Fund', taxType: 'check', listed: false, price: rs(150) };
  const buy = { id: 'b', memberId: 'a', isin: sec.isin, date: '2025-02-01', side: 'buy' as const, qty: 1000 * QTY_SCALE, amount: rs(1_00_000), source: 't', account: 'Z' };

  it('show a held lot as long-term after 24 months, listed ones after 12', () => {
    expect(shownLongTermMonths('check', false, R)).toBe(24);
    expect(shownLongTermMonths('check', true, R)).toBe(12);
    const fam = computeFamily({ members: [me], securities: [sec], txns: [buy], positions: [] } as unknown as FamilyState, '2026-11-29', R);
    expect(fam.members[0]!.holdings[0]!.lots[0]).toMatchObject({ term: 'st', longTermOn: '2027-02-02' });
  });

  it("a sale still matches the broker's Tax P&L as before: no adjustment, taxed at slab", () => {
    // Held 18 months: the broker calls it long-term. The sale must keep the 12-month term, or the match books a
    // long-term equity adjustment that moves the gain out of slab (₹13,000 tax would become ₹0).
    expect(longTermMonthsFor('check', false, R)).toBe(12);
    const sell = { ...buy, id: 's', date: '2026-08-01', side: 'sell' as const, amount: rs(1_50_000) };
    const pnl = { memberId: 'a', account: 'Z', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-20', equityShortTerm: null, equityLongTerm: null, mfShortTerm: 0, mfLongTerm: rs(50_000) } };
    const fam = computeFamily({ members: [me], securities: [sec], txns: [buy, sell], positions: [], brokerSummaries: [pnl] } as unknown as FamilyState, '2026-11-29', R);
    expect(fam.brokerAdjustments).toEqual([]);
    expect(fam.members[0]!.year.buckets).toMatchObject({ slab: rs(50_000), equityLt: 0 });
  });

  it("the broker calls the same sale short-term: still no adjustment, the gain stays at slab (#95)", () => {
    // Held 18 months, not equity-oriented: the broker reports it short-term. The match takes the broker's term for a
    // sale whose fund type is still to check, instead of booking −₹50,000 long-term and +₹50,000 short-term as equity.
    const sell = { ...buy, id: 's', date: '2026-08-01', side: 'sell' as const, amount: rs(1_50_000) };
    const pnl = { memberId: 'a', account: 'Z', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-20', equityShortTerm: null, equityLongTerm: null, mfShortTerm: rs(50_000), mfLongTerm: 0 } };
    const fam = computeFamily({ members: [me], securities: [sec], txns: [buy, sell], positions: [], brokerSummaries: [pnl] } as unknown as FamilyState, '2026-11-29', R);
    expect(fam.brokerAdjustments).toEqual([]);
    expect(fam.members[0]!.year.buckets).toMatchObject({ slab: rs(50_000), equityLt: 0, equitySt: 0 });
  });

  it('a real gap beside a check sale is still booked (#95)', () => {
    // The same sale, and the broker also has ₹20,000 of short-term fund gain the history lacks.
    const sell = { ...buy, id: 's', date: '2026-08-01', side: 'sell' as const, amount: rs(1_50_000) };
    const pnl = { memberId: 'a', account: 'Z', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-20', equityShortTerm: null, equityLongTerm: null, mfShortTerm: rs(70_000), mfLongTerm: 0 } };
    const fam = computeFamily({ members: [me], securities: [sec], txns: [buy, sell], positions: [], brokerSummaries: [pnl] } as unknown as FamilyState, '2026-11-29', R);
    expect(fam.brokerAdjustments).toEqual([expect.objectContaining({ label: 'Mutual funds, short-term', term: 'st', gain: rs(20_000) })]);
  });
});

describe('§3 curated overrides file', () => {
  type Entry = (typeof overrides)[number];
  const list = overrides as Entry[];

  it('every entry has the documented shape', () => {
    expect(list.length).toBeGreaterThan(0);
    for (const o of list) {
      expect(Object.keys(o).sort()).toEqual(expect.arrayContaining(['isins', 'note', 'scheme', 'source', 'taxType']));
      expect(o.scheme).not.toMatch(/direct|regular|growth|idcw/i);
      expect(['equity', 'other_lt', 'slab']).toContain(o.taxType);
      expect(o.isins.length).toBeGreaterThan(0);
      for (const i of o.isins) expect(i).toMatch(/^INF[A-Z0-9]{9}$/);
      expect(['SID', 'KIM', 'SAI', 'Factsheet']).toContain(o.source.doc);
      expect(o.source.url).toMatch(/^https:\/\//);
      expect(o.source.section.length).toBeGreaterThan(0);
      expect(o.note.length).toBeGreaterThan(0);
    }
  });

  it('every source.read is a real month, not in the future', () => {
    for (const o of list) {
      expect(o.source.read).toMatch(/^\d{4}-(0[1-9]|1[0-2])$/);
      expect(o.source.read <= '2026-11').toBe(true);
    }
  });

  it('no ISIN appears twice', () => {
    const all = list.flatMap((o) => o.isins);
    expect(new Set(all).size).toBe(all.length);
  });

  it('an equity entry quotes its source saying so, or the equity rates with a 65% equity floor', () => {
    for (const o of list.filter((x) => x.taxType === 'equity')) expect(/equity oriented/i.test(o.note) || (/20%/.test(o.note) && /65-100%|65% or more/.test(o.note))).toBe(true);
  });

  it('an entry read more than 12 months ago is flagged, and still used', () => {
    expect(overrideIsStale({ source: { read: '2025-11' } }, '2026-11-29')).toBe(true);
    expect(overrideIsStale({ source: { read: '2025-12' } }, '2026-11-29')).toBe(false);
    expect(overrideIsStale({ source: { read: '2026-11' } }, '2026-11-29')).toBe(false);
  });
});

describe('§1 precedence: family pick > curated entry > category rule', () => {
  // Tata Multi Sector Passive FOF: its SID taxes it as other than equity oriented (FUNDTAX S12).
  const ISIN = 'INF277KA1EV6';
  const sec: Security = { isin: ISIN, name: 'Tata Multi Sector Passive FOF', taxType: 'check', listed: false };
  const file: FundsFile = { date: '2026-11-28', funds: { [ISIN]: { c: NEW_FOF, n: 'Tata Multi Sector Passive FOF - Direct Plan - Growth' } } };

  it('the category rule alone leaves it check', () => {
    expect(t(NEW_FOF, 'Tata Multi Sector Passive FOF').taxType).toBe('check');
  });
  it('the curated entry beats the category rule', () => {
    expect(withFunds([sec], file, {})[0]).toMatchObject({ taxType: 'other_lt', listed: false, taxTypeSource: 'override' });
    expect(withFunds([sec], null, {})[0]).toMatchObject({ taxType: 'other_lt', taxTypeSource: 'override' });
  });
  it('the family pick beats the curated entry', () => {
    expect(withFunds([sec], file, { [ISIN]: 'slab' })[0]).toMatchObject({ taxType: 'slab', taxTypeSource: 'user' });
  });
});

describe('saved families: a fund that was check gets its true type', () => {
  const rs = (n: number) => Math.round(n * 100);
  const D = '2026-11-29';
  const me: Member = { id: 'p', name: 'P', relation: 'self', age: 40, regime: 'new', type: 'person', income: [{ kind: 'salary', amount: rs(10_00_000), from: 'manual' }] };
  const b = (g: Partial<GainBuckets>): GainBuckets => ({ equitySt: 0, equityLt: 0, otherLt: 0, slab: 0, ...g });
  const tax = (g: Partial<GainBuckets>) => taxForYear(me, normalIncomeOf(me, R, D)!, b(g), R, D).tax;

  // Nippon India Gold Savings Fund, Direct Growth.
  const ISIN = 'INF204K01YC4';
  const saved: Security = { isin: ISIN, name: 'Nippon India Gold Savings Fund', taxType: 'check', listed: false };
  const file: FundsFile = { date: '2026-11-28', funds: { [ISIN]: { c: OLD_FOF, n: 'Nippon India Gold Savings Fund - Direct Plan Growth Option' } } };
  const txn = (id: string, date: string, side: 'buy' | 'sell', rupees: number) => ({ id, memberId: 'p', isin: ISIN, date, side, qty: QTY_SCALE, amount: rs(rupees), source: 't' });

  it('a gold FoF held over 24 months is taxed 12.5% with no exemption, and the rebate no longer hides it', () => {
    const [sec] = withFunds([saved], file, {});
    expect(sec).toMatchObject({ taxType: 'other_lt', listed: false, taxTypeSource: 'amfi' });
    // Bought Mar 2023 for ₹1,00,000, sold Jun 2026 for ₹2,00,000: ₹1,00,000 long-term gain.
    const l = buildLedger([txn('1', '2023-03-01', 'buy', 1_00_000), txn('2', '2026-06-01', 'sell', 2_00_000)], [sec!], R);
    expect(l.realised.map((x) => [x.taxType, x.term, x.gain])).toEqual([['other_lt', 'lt', rs(1_00_000)]]);
    // Salary ₹10 L, new regime: ₹9.25 L after the ₹75,000 standard deduction, under the ₹12 L line, so no tax of its own.
    expect(tax({})).toBe(0);
    // Before: the gain sat in slab income (₹10.25 L) and the s.156 rebate cancelled it. Tax ₹0.
    expect(tax({ slab: rs(1_00_000) })).toBe(0);
    // Now: 12.5% of ₹1,00,000 = ₹12,500, plus 4% cess = ₹13,000. The rebate does not cover special-rate gains.
    expect(tax({ otherLt: rs(1_00_000) })).toBe(rs(13_000));
  });
});

describe('the notice: funds whose type this build now knows', () => {
  const gold = 'INF204K01YC4', tataFof = 'INF277KA1EV6', nifty = 'INF789F01XA0', baf = 'INF000000BAF';
  const file: FundsFile = {
    date: '2026-11-28',
    funds: {
      [gold]: { c: OLD_FOF, n: 'Nippon India Gold Savings Fund - Direct Plan Growth Option' },
      [tataFof]: { c: NEW_FOF, n: 'Tata Multi Sector Passive FOF - Direct Plan - Growth' },
      [nifty]: { c: NEW_INDEX, n: 'UTI Nifty 50 Index Fund - Direct Plan - Growth' },
      [baf]: { c: 'Hybrid Scheme - Dynamic Asset Allocation or Balanced Advantage', n: 'Example Balanced Advantage Fund' },
    },
  };
  const s = (isin: string): Security => ({ isin, name: isin, taxType: 'check', listed: false });
  const secs = withFunds([s(gold), s(tataFof), s(nifty), s(baf)], file, {});

  it('lists funds typed by a name word or a curated entry, not ones typed by heading alone or still check', () => {
    expect(newlyKnownFunds(secs).map((x) => x.isin)).toEqual([gold, tataFof]);
  });
  it('leaves out an equity index fund found by its index name, under the old heading too (#131)', () => {
    // The notice says these funds were taxed at slab with no moves until now. Nifty, Sensex and BSE index funds have
    // been equity by name since the first fund-type build, so naming them would tell every such family something false.
    const taurus = 'INF000TAU001';
    const old = withFunds([s(taurus)], { date: '2026-11-28', funds: { [taurus]: { c: OLD_INDEX, n: 'Taurus Nifty 50 Index Fund' } } }, {});
    expect(old[0]!.taxType).toBe('equity');
    expect(newlyKnownFunds(old)).toEqual([]);
  });
  it('leaves out a fund the family picked itself', () => {
    expect(newlyKnownFunds(withFunds([s(gold), s(tataFof)], file, { [gold]: 'slab' })).map((x) => x.isin)).toEqual([tataFof]);
  });
});

describe('#190 a broker correction to fund gains is equity only when every fund sold there is equity', () => {
  // Made-up: an account sold an equity index fund (₹30,000 long-term gain). The broker's "Mutual funds, long-term"
  // total is ₹80,000, so ₹50,000 of fund sales are missing from the history. ₹20 L salary, so no rebate.
  const rs = (n: number) => Math.round(n * 100);
  const me: Member = { id: 'a', name: 'T', relation: 'self', age: 40, regime: 'new', type: 'person', income: [{ kind: 'salary', amount: rs(20_00_000), from: 'manual' }] };
  const eq: Security = { isin: 'INF000EQX001', name: 'Example Nifty 50 Index Fund', taxType: 'equity', listed: false, price: rs(150) };
  const gold: Security = { isin: 'INF000GLD001', name: 'Example Gold Fund of Fund', taxType: 'other_lt', listed: false, price: rs(150) };
  const trade = (s: Security, side: 'buy' | 'sell', date: string, amount: number) =>
    ({ id: `${s.isin}${side}`, memberId: 'a', isin: s.isin, date, side, qty: 1000 * QTY_SCALE, amount: rs(amount), source: 't', account: 'Z' });
  const pnl = (lt: number) => ({ memberId: 'a', account: 'Z', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-20', equityShortTerm: null, equityLongTerm: null, mfShortTerm: null, mfLongTerm: rs(lt) } });
  const family = (txns: unknown[], lt: number) =>
    computeFamily({ members: [me], securities: [eq, gold], txns, positions: [], brokerSummaries: [pnl(lt)] } as unknown as FamilyState, '2026-11-29', R);
  const eqSale = [trade(eq, 'buy', '2024-01-01', 1_00_000), trade(eq, 'sell', '2026-08-01', 1_30_000)];

  it('all equity: booked as long-term equity and uses the room, as before', () => {
    const fam = family(eqSale, 80_000);
    expect(fam.brokerAdjustments).toEqual([expect.objectContaining({ label: 'Mutual funds, long-term', gain: rs(50_000) })]);
    expect(fam.brokerAdjustments[0]!.fundTypeUnknown).toBeUndefined();
    const y = fam.members[0]!.year;
    expect(y.buckets).toMatchObject({ equityLt: rs(80_000), slab: 0 });
    expect(y.room.free).toBe(rs(45_000));
  });

  it('a gold fund sold there too: the highest tax (slab at this income) and the least room (as if equity)', () => {
    const goldSale = [trade(gold, 'buy', '2024-01-01', 1_00_000), trade(gold, 'sell', '2026-08-01', 1_10_000)];
    const fam = family([...eqSale, ...goldSale], 80_000);
    expect(fam.brokerAdjustments).toEqual([expect.objectContaining({ gain: rs(40_000), fundTypeUnknown: true })]);
    const y = fam.members[0]!.year;
    expect(y.buckets).toMatchObject({ equityLt: rs(30_000), otherLt: rs(10_000), slab: rs(40_000) });
    expect(y.unchecked).toBe(rs(40_000));
    // ₹1.25 L − ₹30,000 equity − ₹40,000 that may have been equity.
    expect(y.room.free).toBe(rs(55_000));
  });

  it('no fund sale in the history: the type is unknown, read every way', () => {
    const fam = family([], 50_000);
    expect(fam.brokerAdjustments[0]).toMatchObject({ gain: rs(50_000), fundTypeUnknown: true });
    expect(fam.members[0]!.year.room.free).toBe(rs(75_000));
  });

  it('low income: the tax is the highest reading (a gold fund pays 12.5%, with no rebate), not slab under the rebate', () => {
    const low: Member = { ...me, income: [{ kind: 'salary', amount: rs(3_00_000), from: 'manual' }] };
    const fam = computeFamily({ members: [low], securities: [eq, gold], txns: [], positions: [], brokerSummaries: [pnl(4_00_000)] } as unknown as FamilyState, '2026-11-29', R);
    // ₹2.25 L after the standard deduction leaves ₹1.75 L of basic exemption; (₹4 L − ₹1.75 L) × 12.5% × 1.04.
    expect(fam.members[0]!.year.tax).toBe(rs(29_250));
  });

  it('near ₹12 L: a short-term correction leaves no room if it was equity (marginal relief would go)', () => {
    const near: Member = { ...me, income: [{ kind: 'salary', amount: rs(11_50_000), from: 'manual' }] };
    const debt: Security = { isin: 'INF000DBT001', name: 'Example Liquid Fund', taxType: 'slab', listed: false, price: rs(150) };
    const st = { memberId: 'a', account: 'Z', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-20', equityShortTerm: null, equityLongTerm: null, mfShortTerm: rs(2_01_000), mfLongTerm: null } };
    const txns = [trade(debt, 'buy', '2026-05-01', 1_00_000), trade(debt, 'sell', '2026-08-01', 1_01_000)];
    const fam = computeFamily({ members: [near], securities: [debt], txns, positions: [], brokerSummaries: [st] } as unknown as FamilyState, '2026-11-29', R);
    expect(fam.brokerAdjustments[0]).toMatchObject({ gain: rs(2_00_000), fundTypeUnknown: true });
    const y = fam.members[0]!.year;
    expect(y.room.free + y.bonus.free).toBe(0);
  });

  it('a fund correction that lowers gains stays equity: a long-term loss can only meet long-term gains', () => {
    const fam = family(eqSale, 10_000);
    expect(fam.brokerAdjustments[0]).toMatchObject({ gain: rs(-20_000) });
    expect(fam.brokerAdjustments[0]!.fundTypeUnknown).toBeUndefined();
  });
});

describe('#190 a member with a gain of unknown fund type gets only their own harvests until it is known', () => {
  // Made-up: ₹20 L salary. A ₹2 L "Mutual funds, long-term" correction with no fund sales in the history, so its type
  // is unknown. The member also holds a share with a ₹50,000 long-term gain. B holds the same share and has no unknown.
  const rs = (n: number) => Math.round(n * 100);
  const salary = [{ kind: 'salary' as const, amount: rs(20_00_000), from: 'manual' as const }];
  const a: Member = { id: 'a', name: 'A', relation: 'self', age: 40, regime: 'new', type: 'person', income: salary };
  const b: Member = { id: 'b', name: 'B', relation: 'spouse', age: 40, regime: 'new', type: 'person', income: salary };
  const share: Security = { isin: 'INE000SHR001', name: 'Example Share', taxType: 'equity', listed: true, price: rs(150) };
  const buy = (m: string) => ({ id: `${m}b`, memberId: m, isin: share.isin, date: '2024-01-01', side: 'buy' as const, qty: 1000 * QTY_SCALE, amount: rs(1_00_000), source: 't', account: 'Z' });
  const family = (lt: number) => computeFamily({ members: [a, b], securities: [share], txns: [buy('a'), buy('b')], positions: [],
    brokerSummaries: [{ memberId: 'a', account: 'Z', summary: { broker: 'Zerodha', from: '2026-04-01', to: '2026-11-20', equityShortTerm: null, equityLongTerm: null, mfShortTerm: null, mfLongTerm: rs(lt) } }] } as unknown as FamilyState, '2026-11-29', R);

  it('only a sell-and-buy-back for that member, inside the room the worst reading leaves; the other member keeps theirs', () => {
    const fam = family(50_000);
    expect(fam.members[0]!.year.room.free).toBe(rs(75_000));
    expect(fam.brokerAdjustments[0]).toMatchObject({ fundTypeUnknown: true });
    const involves = (id: string) => fam.moves.filter((m) => ('fromId' in m ? [m.fromId, m.toId] : [m.memberId]).includes(id));
    // ₹50,000 of gain fits in the ₹75,000 left if the unknown sale was an equity fund.
    expect(involves('a').map((m) => [m.kind, m.kind === 'harvest_gain' && m.gain])).toEqual([['harvest_gain', rs(50_000)]]);
    expect(involves('a')[0]!.reasons.join(' ')).toContain('whatever that sale was');
    expect(involves('b').length).toBeGreaterThan(0);
  });

  it('no move for that member when the worst reading leaves no room', () => {
    const fam = family(2_00_000);
    expect(fam.members[0]!.year.room.free).toBe(0);
    expect(fam.moves.filter((m) => ('fromId' in m ? [m.fromId, m.toId] : [m.memberId]).includes('a'))).toEqual([]);
  });

  it('a harvest is never sized past the worst room, and adds no tax in any reading', () => {
    const fam = family(1_00_000);
    const mine = fam.moves.flatMap((m) => (m.kind === 'harvest_gain' && m.memberId === 'a' ? [m] : []));
    expect(mine.reduce((x, m) => x + m.gain, 0)).toBeLessThanOrEqual(rs(25_000));
    for (const m of mine) {
      const r = simulateSale(fam, 'a', share.isin, m.qty, '2026-11-29', R);
      expect(r.extraTax).toBe(0);
    }
  });

  it('Simulate counts the extra tax of the worst reading: ₹50,000 at 12.5% + cess if the fund was equity', () => {
    const fam = family(2_00_000);
    const r = simulateSale(fam, 'a', share.isin, 1000 * QTY_SCALE, '2026-11-29', R);
    expect(r.gain).toBe(rs(50_000));
    expect(r.extraTax).toBe(rs(6_500));
  });
});

describe('#196 a broker correction to share gains is equity only when every listed holding sold there is equity', () => {
  // Made-up: an account sold a Nifty ETF (₹20,000 long-term gain). The broker's "Shares, long-term" total is ₹70,000,
  // so ₹50,000 of sales are missing from the history. ₹20 L salary.
  const rs = (n: number) => Math.round(n * 100);
  const me: Member = { id: 'a', name: 'T', relation: 'self', age: 40, regime: 'new', type: 'person', income: [{ kind: 'salary', amount: rs(20_00_000), from: 'manual' }] };
  const nifty: Security = { isin: 'INF000NFT001', name: 'Example Nifty 50 ETF', taxType: 'equity', listed: true, price: rs(150) };
  const gold: Security = { isin: 'INF000GLE001', name: 'Example Gold ETF', taxType: 'other_lt', listed: true, price: rs(150) };
  const trade = (s: Security, side: 'buy' | 'sell', date: string, amount: number) =>
    ({ id: `${s.isin}${side}`, memberId: 'a', isin: s.isin, date, side, qty: 1000 * QTY_SCALE, amount: rs(amount), source: 't', account: 'Z' });
  const pnl = (lt: number) => ({ memberId: 'a', account: 'Z', summary: { broker: 'Angel One', from: '2026-04-01', to: '2026-11-20', equityShortTerm: null, equityLongTerm: rs(lt), mfShortTerm: null, mfLongTerm: null } });
  const family = (txns: unknown[], lt: number) =>
    computeFamily({ members: [me], securities: [nifty, gold], txns, positions: [], brokerSummaries: [pnl(lt)] } as unknown as FamilyState, '2026-11-29', R);
  const niftySale = [trade(nifty, 'buy', '2024-01-01', 1_00_000), trade(nifty, 'sell', '2026-08-01', 1_20_000)];

  it('all equity: booked as long-term equity and uses the room, as before', () => {
    const fam = family(niftySale, 70_000);
    expect(fam.brokerAdjustments).toEqual([expect.objectContaining({ label: 'Shares, long-term', gain: rs(50_000) })]);
    expect(fam.brokerAdjustments[0]!.fundTypeUnknown).toBeUndefined();
    expect(fam.heldMembers).toEqual([]);
    expect(fam.members[0]!.year.room.free).toBe(rs(55_000));
  });

  it('a gold ETF sold there too: type unknown, read every way, and no moves for the member', () => {
    const goldSale = [trade(gold, 'buy', '2023-01-01', 1_00_000), trade(gold, 'sell', '2026-08-01', 1_10_000)];
    const fam = family([...niftySale, ...goldSale], 80_000);
    expect(fam.brokerAdjustments).toEqual([expect.objectContaining({ label: 'Shares, long-term', gain: rs(50_000), fundTypeUnknown: true })]);
    expect(fam.heldMembers).toEqual(['a']);
    // ₹1.25 L − ₹20,000 equity − ₹50,000 that may have been equity.
    expect(fam.members[0]!.year.room.free).toBe(rs(55_000));
  });

  it('no listed sale in the history (a buyback beside a tradebook): stays equity, as before', () => {
    const fam = family([], 50_000);
    expect(fam.brokerAdjustments[0]).toMatchObject({ label: 'Shares, long-term', gain: rs(50_000) });
    expect(fam.brokerAdjustments[0]!.fundTypeUnknown).toBeUndefined();
    expect(fam.heldMembers).toEqual([]);
  });

  it('a share correction that lowers gains stays equity', () => {
    const fam = family(niftySale, 5_000);
    expect(fam.brokerAdjustments[0]).toMatchObject({ gain: rs(-15_000) });
    expect(fam.brokerAdjustments[0]!.fundTypeUnknown).toBeUndefined();
  });
});

describe('#202 Zerodha leaves gold, silver, debt and liquid ETFs out of its Equity rows', () => {
  // Made-up: one member, ₹20 L salary, one listed ETF sale in the history, and a Zerodha Tax P&L for the year.
  // Zerodha puts gold, debt and liquid ETFs under Non Equity, but international ETFs under Equity; the engine can't tell
  // these apart (both are taxed as other long-term), so a non-equity listed sale counts against the Equity rows only
  // when that gives the larger (safer) correction: never a gain a Zerodha Equity row may have left out.
  const rs = (n: number) => Math.round(n * 100);
  const me: Member = { id: 'a', name: 'T', relation: 'self', age: 40, regime: 'new', type: 'person', income: [{ kind: 'salary', amount: rs(20_00_000), from: 'manual' }] };
  const etf: Security = { isin: 'INF000GLE002', name: 'Example Gold ETF', taxType: 'other_lt', listed: true, price: rs(150) };
  const trade = (side: 'buy' | 'sell', date: string, amount: number) =>
    ({ id: `e${side}`, memberId: 'a', isin: etf.isin, date, side, qty: 1000 * QTY_SCALE, amount: rs(amount), source: 't', account: 'Z' });
  const pnl = (broker: string, lt: number) => ({ memberId: 'a', account: 'Z', summary: { broker, from: '2026-04-01', to: '2026-11-20', equityShortTerm: null, equityLongTerm: rs(lt), mfShortTerm: null, mfLongTerm: null } });
  const family = (sell: number, broker: string, lt: number) =>
    computeFamily({ members: [me], securities: [etf], txns: [trade('buy', '2023-01-01', 1_00_000), trade('sell', '2026-08-01', sell)], positions: [], brokerSummaries: [pnl(broker, lt)] } as unknown as FamilyState, '2026-11-29', R);

  it('a gold ETF gain that Zerodha keeps out of Equity books no share correction, so the room stays ₹1,25,000', () => {
    const fam = family(1_30_000, 'Zerodha', 0);
    expect(fam.brokerAdjustments).toEqual([]);
    expect(fam.members[0]!.year.room.free).toBe(rs(1_25_000));
  });

  it('an ETF gain that Zerodha counts in Equity (an international ETF) matches the history: no correction, no hold', () => {
    const fam = family(1_30_000, 'Zerodha', 30_000);
    expect(fam.brokerAdjustments).toEqual([]);
    expect(fam.heldMembers).toEqual([]);
  });

  it('with a sale missing as well, the ETF gain is left out of the comparison, so the missing gain is never smaller', () => {
    // Zerodha's ₹50,000 is ₹30,000 of ETF plus ₹20,000 missing, or ₹50,000 missing beside a gold ETF it left out.
    const fam = family(1_30_000, 'Zerodha', 50_000);
    expect(fam.brokerAdjustments).toEqual([expect.objectContaining({ label: 'Shares, long-term', gain: rs(50_000), fundTypeUnknown: true })]);
  });

  it('an ETF loss still counts against the Equity rows, so a loss is never taken twice', () => {
    const fam = family(90_000, 'Zerodha', -10_000);
    expect(fam.brokerAdjustments).toEqual([]);
  });

  it('another broker\'s Shares totals still include every listed sale', () => {
    const fam = family(1_30_000, 'Angel One', 30_000);
    expect(fam.brokerAdjustments).toEqual([]);
  });
});
