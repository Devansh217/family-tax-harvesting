import { ageOn, inRange } from './dates';
import { basicExemption, incomeTooVagueForRoom, normalIncomeOf, rebateEligible, slabTax, type TaxRules } from './rules';
import type { ISODate, Member, Paise, Realised, Security, TaxType } from './types';

export { normalIncomeOf };

export interface YearSummary {
  stGains: Paise;
  stLosses: Paise;
  ltGains: Paise;
  ltLosses: Paise;
  /** Net gains after this year's and carried-forward set-off. */
  stNet: Paise;
  ltNet: Paise;
  exemptionUsed: Paise;
  stTaxable: Paise;
  ltTaxable: Paise;
  /** Tax on capital gains booked so far, cess included, rounded to the rupee. */
  tax: Paise;
  /** `incomeNeeded`: income too vague to size room by (`incomeTooVagueForRoom`), so none is free and `limit` is what is used. */
  room: { limit: Paise; used: Paise; free: Paise; incomeNeeded?: true };
  business: {
    /** Intraday profit (+) or loss (−) after set-off. */
    speculative: Paise;
    /** F&O profit (+) or loss (−) after set-off. */
    nonSpeculative: Paise;
    /** F&O loss used against this year's capital gains. */
    setOffAgainstGains: Paise;
    /** Extra slab tax (with cess) because of trading profit. */
    tax: Paise;
    /** True when income was not entered or is the open top slab (#205), so trading profit was taxed at the top rate (30% plus surcharge). */
    assumedTopSlab: boolean;
    carryForward: { speculative: Paise; nonSpeculative: Paise };
  };
  /** `basic`: the member's basic exemption itself; `total` is what is left of it after income (after deductions). */
  bonus: { total: Paise; used: Paise; free: Paise; basic: Paise };
  lossCarriedForward: { st: Paise; lt: Paise };
  /** Gains by how they are taxed, after set-off. */
  buckets: GainBuckets;
  /** Gains from funds whose tax type is not yet known: shown in the slab line, taxed the highest way (`typeReadings`). */
  unchecked: Paise;
  /** The set-off order used (the lowest-tax one; whether the law lets the taxpayer choose is open, so it is shown). */
  setOffOrder: { st: StOrder; lt: LtOrder };
}

/** Gains after set-off, by how they are taxed. All ≥ 0. Slab holds short-term non-equity, debt, interest, and check in the slab reading. */
export interface GainBuckets { equitySt: Paise; equityLt: Paise; otherLt: Paise; slab: Paise }
export type StOrder = Array<keyof GainBuckets>;
export type LtOrder = Array<'otherLt' | 'equityLt'>;

export interface TaxBreakdown {
  total: Paise;
  exemptionUsed: Paise;
  /** Unused basic exemption set against special-rate gains (residents). */
  basicGapUsed: Paise;
  rebate: Paise;
  marginalRelief: Paise;
  /** Tax including cess, rounded to the rupee. */
  tax: Paise;
}

const roundRupee = (p: Paise) => Math.round(p / 100) * 100;
const L = 1_00_000_00;
const NONE: GainBuckets = { equitySt: 0, equityLt: 0, otherLt: 0, slab: 0 };

/** Debt-fund lots bought before the specified-fund cutoff (s.76) are taxed as other long-term assets. */
export function lotTaxType(sec: Pick<Security, 'taxType'>, buyDate: ISODate, r: TaxRules): TaxType {
  return sec.taxType === 'slab' && buyDate < r.specifiedFundCutoff ? 'other_lt' : sec.taxType;
}

/** Months to become long-term, or null when the type is never long-term (slab-taxed whatever the holding). */
export function longTermMonthsFor(t: TaxType, listed: boolean, r: TaxRules): number | null {
  // `check` (type not yet known) gets the equity holding period for sales, so their terms match the broker's Tax P&L
  // (a mismatch would book a broker adjustment); its gains are taxed the highest way (`typeReadings`). Held lots use shownLongTermMonths.
  if (t === 'equity' || t === 'check') return r.longTermMonths;
  if (t === 'other_lt') return listed ? r.longTermMonths : r.otherLongTermMonths;
  return null;
}

/** Months shown for a held lot: an unlisted `check` fund takes the longer non-equity period, so it is never shown as long-term early. */
export function shownLongTermMonths(t: TaxType, listed: boolean, r: TaxRules): number | null {
  return t === 'check' && !listed ? r.otherLongTermMonths : longTermMonthsFor(t, listed, r);
}

const bucketOf = (x: Pick<Realised, 'taxType' | 'term'>): keyof GainBuckets =>
  x.taxType === 'equity' ? (x.term === 'lt' ? 'equityLt' : 'equitySt') : x.taxType === 'other_lt' && x.term === 'lt' ? 'otherLt' : 'slab';

/**
 * Capital loss set-off (s.108, s.111): short-term losses against any capital gain, in `order.st`; long-term losses
 * only against long-term gains, in `order.lt`. This year's losses first, then carried-forward ones under the same
 * rules. Long-term losses go first because they have fewer places to go. `exempt` sales are ignored.
 */
export function setOff(realised: Realised[], carried: { st: Paise; lt: Paise }, order: { st: StOrder; lt: LtOrder }) {
  return setOffTally(tally(realised), carried, order);
}

interface Tally { net: GainBuckets; stLoss: Paise; ltLoss: Paise; unchecked: Paise }

/** Gains by bucket and losses by term: the part of the set-off that no order changes, so it is added up once (#198). */
function tally(realised: Realised[]): Tally {
  const net: GainBuckets = { ...NONE };
  let stLoss = 0, ltLoss = 0, unchecked = 0;
  for (const x of realised) {
    if (x.taxType === 'exempt') continue;
    if (x.gain >= 0) {
      net[bucketOf(x)] += x.gain;
      if (x.taxType === 'check') unchecked += x.gain;
    } else if (bucketOf(x) === 'equityLt' || bucketOf(x) === 'otherLt') ltLoss -= x.gain;
    else stLoss -= x.gain;
  }
  return { net, stLoss, ltLoss, unchecked };
}

function setOffTally(t: Tally, carried: { st: Paise; lt: Paise }, order: { st: StOrder; lt: LtOrder }) {
  const net: GainBuckets = { ...t.net };
  const apply = (loss: Paise, buckets: Array<keyof GainBuckets>) => {
    for (const k of buckets) { const u = Math.min(loss, net[k]); net[k] -= u; loss -= u; }
    return loss;
  };
  const ltLoss = apply(t.ltLoss, order.lt);
  const stLoss = apply(t.stLoss, order.st);
  const cfLt = apply(carried.lt, order.lt);
  const cfSt = apply(carried.st, order.st);
  return { net, carryForward: { st: stLoss + cfSt, lt: ltLoss + cfLt }, unchecked: t.unchecked };
}

function permutations<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
}
const DEFAULT_ST: StOrder = ['slab', 'equitySt', 'otherLt', 'equityLt'];
const DEFAULT_LT: LtOrder = ['otherLt', 'equityLt'];
const ST_ORDERS = permutations(DEFAULT_ST);
const LT_ORDERS: LtOrder[] = [DEFAULT_LT, ['equityLt', 'otherLt']];

/** Tries every legal order and keeps the one with the lowest tax; ties keep the default order. */
export function bestSetOff(realised: Realised[], carried: { st: Paise; lt: Paise }, m: Member, normal: Paise, r: TaxRules, asOf: ISODate) {
  let best: (ReturnType<typeof setOff> & { order: { st: StOrder; lt: LtOrder } }) | null = null;
  let bestTax = Infinity;
  const sums = tally(realised);
  for (const lt of LT_ORDERS) for (const st of ST_ORDERS) {
    const res = setOffTally(sums, carried, { st, lt });
    const t = taxForYear(m, normal, res.net, r, asOf).tax;
    if (t < bestTax) { bestTax = t; best = { ...res, order: { st, lt } }; }
  }
  return best!;
}

/**
 * A member's tax for a tax year (new or old regime). Order matters:
 * 1. Slab income = normal income + slab-taxed gains; total adds the special-rate gains.
 * 2. The ₹1.25 L exemption on long-term equity gains (s.198).
 * 3. Residents: unused basic exemption against short-term equity, then long-term equity, then other long-term gains.
 * 4. Slab tax with the rebate (s.156), which covers slab tax only, tested on total income.
 * 5. Special-rate tax: 20% short-term equity (s.196), 12.5% long-term (s.198 and other long-term assets).
 * 6. New regime above ₹12 L: marginal relief, so tax never exceeds the income above ₹12 L, but only out of the
 *    slab tax (s.156(3)): tax on special-rate gains is always paid in full.
 * 7. Surcharge over ₹50 L (`TaxRules.surcharge`), at most 15% on tax from special-rate gains, with marginal relief:
 *    tax and surcharge never exceed those on income at the band's edge by more than the income over it (#187).
 * 8. Cess, rounded to the rupee.
 */
export function taxForYear(m: Member, normal: Paise, g: GainBuckets, r: TaxRules, asOf: ISODate): TaxBreakdown {
  const b = beforeCess(m, normal, g, r, asOf);
  return { total: b.total, exemptionUsed: b.exemptionUsed, basicGapUsed: b.basicGapUsed, rebate: b.rebate, marginalRelief: b.marginalRelief, tax: roundRupee(b.due * (1 + r.cess)) };
}

function beforeCess(m: Member, normal: Paise, g: GainBuckets, r: TaxRules, asOf: ISODate): Omit<TaxBreakdown, 'tax'> & { due: Paise } {
  const who = { ...m, age: ageOn(m, asOf) };
  const slabIncome = normal + g.slab;
  const total = slabIncome + g.equitySt + g.equityLt + g.otherLt;
  const exemptionUsed = Math.min(g.equityLt, r.ltcgExemption);
  let st = g.equitySt, lt = g.equityLt - exemptionUsed, other = g.otherLt;
  let gap = m.resident === false ? 0 : Math.max(0, basicExemption(who, r) - slabIncome);
  const gapStart = gap;
  for (const take of ['st', 'lt', 'other'] as const) {
    const have = take === 'st' ? st : take === 'lt' ? lt : other;
    const u = Math.min(have, gap); gap -= u;
    if (take === 'st') st -= u; else if (take === 'lt') lt -= u; else other -= u;
  }
  const slabPart = slabTax(slabIncome, total, who, r);
  const rebate = slabTax(slabIncome, Infinity, who, r) - slabPart;
  const special = st * r.stcgRate + lt * r.ltcgRate + other * r.ltcgRate;
  // s.156(2)(b) caps tax at the income over the line; s.156(3) caps that relief at the slab tax, so gains tax is never cut (#49).
  const line = r.rebate.new.limit;
  const marginalRelief = m.regime === 'new' && rebateEligible(m) && total > line ? Math.min(slabPart, Math.max(0, slabPart + special - (total - line))) : 0;
  const slabNet = slabPart - marginalRelief;
  let due = slabNet + special;

  const sc = r.surcharge;
  let rate = 0, edge: (typeof sc.bands)[number] | null = null;
  if (total > sc.bands[0]!.over) for (const band of sc.bands) {
    const bandRate = m.regime === 'new' ? Math.min(band.rate, sc.newRegimeMax) : band.rate;
    if ((band.onOther ? slabIncome : total) > band.over && bandRate > rate) { rate = bandRate; edge = band; }
  }
  const excess = edge ? (edge.onOther ? slabIncome : total) - edge.over : 0;
  const surcharge = slabNet * rate + special * Math.min(rate, sc.gainsMax);
  due += surcharge;
  // Tax before surcharge rises at most 30% of income, so relief can only bite when the surcharge passes half the
  // income over the edge; skipping the check otherwise keeps the placement solver fast.
  if (edge && surcharge > excess / 2) {
    // Marginal relief: the same income cut back to the band's edge. The law doesn't say which part is cut. An `onOther`
    // edge cuts slab income (open CA question). A total-income edge tries cutting gains first and slab income first and
    // keeps the higher tax at the edge, so relief is never more than either reading gives.
    const cutTo = (order: ReadonlyArray<keyof GainBuckets | 'normal'>) => {
      const at = { ...g };
      let n = normal, left = excess;
      for (const k of order) {
        const u = Math.min(left, k === 'normal' ? n : at[k]); left -= u;
        if (k === 'normal') n -= u; else at[k] -= u;
      }
      return beforeCess(m, n, at, r, asOf).due;
    };
    const atEdge = edge.onOther ? cutTo(['normal', 'slab'])
      : Math.max(cutTo(['equityLt', 'otherLt', 'equitySt', 'normal', 'slab']), cutTo(['normal', 'slab', 'equitySt', 'otherLt', 'equityLt']));
    due = Math.min(due, atEdge + excess);
  }
  return { total, exemptionUsed, basicGapUsed: gapStart - gap, rebate, marginalRelief, due };
}

/**
 * The largest extra long-term equity gain, to the rupee, that adds no tax: the exemption left, any unused basic
 * exemption, and never past the ₹12 L line where the rebate is lost. Tax never falls as gains rise, so a binary
 * search works.
 */
export function freeEquityLtRoom(m: Member, normal: Paise, g: GainBuckets, r: TaxRules, asOf: ISODate): Paise {
  const base = taxForYear(m, normal, g, r, asOf).tax;
  const free = (x: Paise) => taxForYear(m, normal, { ...g, equityLt: g.equityLt + x }, r, asOf).tax === base;
  let lo = 0, hi = Math.round((r.ltcgExemption + basicExemption({ ...m, age: ageOn(m, asOf) }, r)) / 100);
  if (free(hi * 100)) return hi * 100;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (free(mid * 100)) lo = mid; else hi = mid - 1;
  }
  return lo * 100;
}

/**
 * Normal income assumed when it was not entered: well above the top surcharge edge (₹5 Cr) and its relief, so no
 * rebate or basic room is assumed and gains carry the highest surcharge rate (#187). Not the most the tax can be: just
 * under a surcharge edge marginal relief takes almost every extra rupee, and just under ₹12 L gains can cost the rebate, so the Member page says so and asks for the
 * income (#223). Taking the highest over such incomes would show about 104% of every gain as tax, and price loss moves
 * by their best case, so it is not done.
 */
const UNKNOWN_INCOME: Paise = 1000 * L;

export interface BusinessIncome { speculative: Paise; nonSpeculative: Paise }

/**
 * The ways a year can be read while some sales' fund type is still to check (#190): short-term ones as slab or equity,
 * long-term ones as slab, equity or other long-term. One reading when there are none. Each reading types every unknown
 * short-term sale alike and every unknown long-term sale alike; two long-term ones of different real types can still
 * fall outside them, which is one reason a member with any unknown sale gets only exemption-room harvests (`computeFamily`).
 */
export function typeReadings(rows: Realised[]): Realised[][] {
  if (!rows.some((x) => x.taxType === 'check')) return [rows];
  const out: Realised[][] = [];
  for (const st of ['slab', 'equity'] as const) for (const lt of ['slab', 'equity', 'other_lt'] as const)
    out.push(rows.map((x) => (x.taxType === 'check' ? { ...x, taxType: x.term === 'st' ? st : lt } : x)));
  return out;
}

/**
 * The member's in-year rows summed into one row per tax type, term and sign (at most 20): `summariseYear` gives the same
 * year for them, since it only adds gains and losses up by those three (exempt ones count in the gain totals). For a
 * fixed base summarised many times with a few rows added, so each call doesn't walk every sale (#198). Other members'
 * rows and rows outside the year drop out.
 */
export function compactRows(member: Member, rows: Realised[], rules: TaxRules): Realised[] {
  const sums = new Map<string, Realised>();
  for (const x of rows) {
    if (x.memberId !== member.id || !inRange(x.sellDate, rules.start, rules.end)) continue;
    const key = `${x.taxType}|${x.term}|${x.gain >= 0 ? '+' : '-'}`;
    const s = sums.get(key);
    if (s) s.gain += x.gain;
    else sums.set(key, { memberId: member.id, isin: '', account: '', buyDate: rules.start, sellDate: rules.start, qty: 0, proceeds: 0, cost: 0, gain: x.gain, term: x.term, taxType: x.taxType });
  }
  return [...sums.values()];
}

/**
 * The year so far for one member: set-off, exemption, basic room, tax on gains and trading profit.
 * Trading income (s.43(5)-style rules): an intraday loss only offsets intraday profit and carries forward; an F&O loss
 * offsets intraday profit, then capital gains (short-term equity, slab, other, long-term equity), and carries forward.
 * Trading profit is taxed at slab rates and shrinks the basic exemption left for bonus room. When income was not
 * entered, no basic room is assumed and trading profit is taxed at the top rate (30% plus the top surcharge).
 */
export function summariseYear(member: Member, realised: Realised[], rules: TaxRules, biz: BusinessIncome = { speculative: 0, nonSpeculative: 0 }): YearSummary {
  const mine = realised.filter((x) => x.memberId === member.id && inRange(x.sellDate, rules.start, rules.end));
  const readings = typeReadings(mine).map((rows) => summariseReading(member, rows, rules, biz));
  if (readings.length === 1) return readings[0]!;
  // The year shows the highest tax and the least room of the readings. The rest (nets, set-off, carry-forward) is the
  // slab reading's, where unknown sales sit in their own "check" lines. A move's extra tax is not the difference of two
  // of these: work it out per reading (`extraTaxOf`).
  const top = readings.reduce((a, r) => (r.tax > a.tax ? r : a));
  const least = readings.reduce((a, r) => (r.room.free + r.bonus.free < a.room.free + a.bonus.free ? r : a));
  const unchecked = mine.reduce((a, x) => a + (x.taxType === 'check' && x.gain >= 0 ? x.gain : 0), 0);
  // Carry-forward: the least of each kind, so no reading's later tax is understated.
  const lossCarriedForward = { st: Math.min(...readings.map((r) => r.lossCarriedForward.st)), lt: Math.min(...readings.map((r) => r.lossCarriedForward.lt)) };
  return { ...readings[0]!, tax: top.tax, exemptionUsed: least.exemptionUsed, room: least.room, bonus: least.bonus, lossCarriedForward, unchecked };
}

/** The largest change `f` gives over the type readings for adding `added` to `base` (each reading's own before and after). */
export function worstOverReadings(base: Realised[], added: Realised[], f: (base: Realised[], added: Realised[]) => number): number {
  return Math.max(...typeReadings([...base, ...added]).map((rows) => f(rows.slice(0, base.length), rows.slice(base.length))));
}

/** Tax that adding `added` to `base` creates: the largest increase over the type readings, never a difference of two maxima. */
export function extraTaxOf(member: Member, base: Realised[], added: Realised[], rules: TaxRules, biz: BusinessIncome, taxOf = (rows: Realised[], add: Realised[]) => summariseYear(member, [...rows, ...add], rules, biz).tax): Paise {
  return worstOverReadings(base, added, (b, a) => taxOf(b, a) - summariseYear(member, b, rules, biz).tax);
}

/** Room (exemption and basic) that adding `added` uses: the largest over the type readings. */
export function extraRoomOf(member: Member, base: Realised[], added: Realised[], rules: TaxRules, biz: BusinessIncome): Paise {
  const used = (rows: Realised[]) => { const y = summariseYear(member, rows, rules, biz); return y.exemptionUsed + y.bonus.used; };
  return worstOverReadings(base, added, (b, a) => used([...b, ...a]) - used(b));
}

function summariseReading(member: Member, realised: Realised[], rules: TaxRules, biz: BusinessIncome): YearSummary {
  const asOf = rules.end;
  const mine = realised.filter((x) => x.memberId === member.id && inRange(x.sellDate, rules.start, rules.end));
  let stGains = 0, stLosses = 0, ltGains = 0, ltLosses = 0;
  for (const x of mine) {
    if (x.term === 'st') x.gain >= 0 ? (stGains += x.gain) : (stLosses -= x.gain);
    else x.gain >= 0 ? (ltGains += x.gain) : (ltLosses -= x.gain);
  }

  // The open top slab says only that income is above its edge, maybe past the ₹50 L surcharge line: it is read like an
  // income not entered, at the same very high income (#205, founder 6 Dec 2026: top slab as unknown income; #223).
  const topSlab = member.income != null && incomeTooVagueForRoom(member, rules);
  const known = topSlab ? null : normalIncomeOf(member, rules, asOf);
  const normal = known ?? UNKNOWN_INCOME;
  const carried = { st: member.carriedLoss?.st ?? 0, lt: member.carriedLoss?.lt ?? 0 };
  let spec = biz.speculative, ns = biz.nonSpeculative, u = 0;
  if (ns < 0 && spec > 0) { u = Math.min(-ns, spec); ns += u; spec -= u; }
  // Known before the gains set-off: an F&O loss set against gains never turns into profit.
  const businessProfit = Math.max(0, spec) + Math.max(0, ns);
  const withBiz = normal + businessProfit;

  const best = bestSetOff(mine, carried, member, withBiz, rules, asOf);
  const g = { ...best.net };
  let setOffAgainstGains = 0;
  for (const k of ['equitySt', 'slab', 'otherLt', 'equityLt'] as const) {
    if (ns >= 0) break;
    u = Math.min(-ns, g[k]); g[k] -= u; ns += u; setOffAgainstGains += u;
  }

  const full = taxForYear(member, withBiz, g, rules, asOf);
  const bizOnly = taxForYear(member, withBiz, NONE, rules, asOf).tax;
  const tax = full.tax - bizOnly;
  const bizTax = bizOnly - taxForYear(member, normal, NONE, rules, asOf).tax;

  const basic = basicExemption({ ...member, age: ageOn(member, asOf) }, rules);
  const bonusTotal = known == null || member.resident === false ? 0 : Math.max(0, basic - withBiz);
  const bonusLeftAfterSlab = known == null || member.resident === false ? 0 : Math.max(0, basic - withBiz - g.slab);
  let bonusFree = Math.max(0, bonusLeftAfterSlab - full.basicGapUsed);
  let roomFree = rules.ltcgExemption - full.exemptionUsed;
  // Never call room free past the ₹12 L line: cap the sum at what really adds no tax, taking it from bonus first.
  const reallyFree = freeEquityLtRoom(member, withBiz, g, rules, asOf);
  const over = roomFree + bonusFree - reallyFree;
  if (over > 0) { const fromBonus = Math.min(bonusFree, over); bonusFree -= fromBonus; roomFree -= over - fromBonus; }
  // A harvest near the ₹12 L or ₹50 L line costs tax, and this income can't say how near it is (#193).
  const incomeNeeded = known == null;
  if (incomeNeeded) { roomFree = 0; bonusFree = 0; }

  const stTaxable = Math.max(0, g.equitySt - Math.min(g.equitySt, full.basicGapUsed));
  const ltTaxable = Math.max(0, g.equityLt - full.exemptionUsed - Math.max(0, full.basicGapUsed - g.equitySt));

  return {
    stGains, stLosses, ltGains, ltLosses,
    stNet: g.equitySt, ltNet: g.equityLt,
    exemptionUsed: full.exemptionUsed, stTaxable, ltTaxable, tax,
    room: incomeNeeded ? { limit: full.exemptionUsed, used: full.exemptionUsed, free: 0, incomeNeeded } : { limit: rules.ltcgExemption, used: full.exemptionUsed, free: roomFree },
    bonus: { total: bonusTotal, used: bonusTotal - bonusFree, free: bonusFree, basic },
    lossCarriedForward: best.carryForward,
    business: {
      speculative: spec, nonSpeculative: ns, setOffAgainstGains, tax: bizTax,
      assumedTopSlab: businessProfit > 0 && known == null,
      carryForward: { speculative: Math.max(0, -spec), nonSpeculative: Math.max(0, -ns) },
    },
    buckets: g, unchecked: best.unchecked, setOffOrder: best.order,
  };
}
