import { ageOn } from './dates';
import type { ISODate, Member, Paise, Security } from './types';

/** Tax rules for one tax year. Kept as data so a Budget change is a data change. */
export interface TaxRules {
  label: string;
  start: ISODate;
  end: ISODate;
  ltcgExemption: Paise;
  ltcgRate: number;
  stcgRate: number;
  cess: number;
  longTermMonths: number;
  grandfatherDate: ISODate;
  basicExemptionNew: Paise;
  basicExemptionOld: { below60: Paise; from60: Paise; from80: Paise };
  /** Rebate (s.156): full slab tax up to `max` when total income is at most `limit`. New regime has marginal relief above `limit`. */
  rebate: { new: { limit: Paise; max: Paise }; old: { limit: Paise; max: Paise } };
  /**
   * Surcharge on tax (Finance Act, First Schedule Part I): the rate of the highest band whose edge the income is over.
   * `onOther` bands test income other than special-rate gains (s.196, s.198 and other long-term gains); the rest test
   * total income. The new regime stops at `newRegimeMax`; tax on special-rate gains never carries more than `gainsMax`.
   */
  surcharge: { bands: Array<{ over: Paise; rate: number; onOther?: boolean }>; newRegimeMax: number; gainsMax: number };
  /** Holding period for unlisted `other_lt` assets (e.g. international and gold fund of funds). */
  otherLongTermMonths: number;
  /** Debt-fund units bought before this date are outside the specified-fund rule (s.76) and can be long-term. */
  specifiedFundCutoff: ISODate;
  /** Buyback proceeds are capital gains for exits dated from `start` (Finance Act 2026); earlier years taxed them as dividend. */
  buybackIsCapitalGain: boolean;
  /** Standard deduction on salary and pension (s.19), by regime. */
  standardDeduction: { new: Paise; old: Paise };
  /** Deduction on deposit interest for members aged 60+, old regime only (s.153). */
  seniorInterestDeduction: Paise;
  /** Share of rent deducted for repairs before tax. */
  rentDeduction: number;
  /** Government small-savings and EPF rates (contractual, not forecasts). Refreshed quarterly; `asOf` dates the notice. */
  smallSavings: { asOf: ISODate; ppf: number; scss: number; ssy: number; nsc: number; kvp: number; mis: number; epf: number };
  /** Approximate trading costs, used to net them off each suggested move. */
  costs: {
    /** Securities transaction tax on delivery equity, each side. */
    equityStt: number;
    /** Stamp duty on a delivery equity purchase. */
    equityStampBuy: number;
    /** Exchange and SEBI turnover charges per side, before GST. */
    exchangePerSide: number;
    gst: number;
    /** Depository charge per security sold (incl. GST). */
    dpPerSale: Paise;
    /** Stamp duty on a mutual fund purchase. */
    mfStampBuy: number;
    /** Stamp duty on an off-market gift transfer of shares. */
    giftStamp: number;
    /** Depository charge for an off-market transfer. */
    giftDp: Paise;
  };
}

export const FY_2026_27: TaxRules = {
  label: 'FY 2026-27',
  start: '2026-04-01',
  end: '2027-03-31',
  ltcgExemption: 1_25_000_00,
  ltcgRate: 0.125,
  stcgRate: 0.2,
  cess: 0.04,
  longTermMonths: 12,
  grandfatherDate: '2018-01-31',
  basicExemptionNew: 4_00_000_00,
  basicExemptionOld: { below60: 2_50_000_00, from60: 3_00_000_00, from80: 5_00_000_00 },
  rebate: { new: { limit: 12_00_000_00, max: 60_000_00 }, old: { limit: 5_00_000_00, max: 12_500_00 } },
  surcharge: {
    bands: [
      { over: 50_00_000_00, rate: 0.1 },
      { over: 1_00_00_000_00, rate: 0.15 },
      { over: 2_00_00_000_00, rate: 0.25, onOther: true },
      { over: 5_00_00_000_00, rate: 0.37, onOther: true },
    ],
    newRegimeMax: 0.25,
    gainsMax: 0.15,
  },
  otherLongTermMonths: 24,
  specifiedFundCutoff: '2023-04-01',
  buybackIsCapitalGain: true,
  standardDeduction: { new: 75_000_00, old: 50_000_00 },
  seniorInterestDeduction: 50_000_00,
  rentDeduction: 0.3,
  // Oct–Dec 2026 (DEA notice of 30 Sep 2026); EPF at the notified 8.25% for every year (founder decision, 15 Nov 2026).
  smallSavings: { asOf: '2026-10-01', ppf: 0.071, scss: 0.082, ssy: 0.082, nsc: 0.077, kvp: 0.075, mis: 0.074, epf: 0.0825 },
  costs: {
    equityStt: 0.001,
    equityStampBuy: 0.00015,
    exchangePerSide: 0.0000307,
    gst: 0.18,
    dpPerSale: 15_93,
    mfStampBuy: 0.00005,
    giftStamp: 0.00015,
    giftDp: 25_00,
  },
};

/**
 * Buyback exits from this date until the capital-gain rule began were taxed as dividend income (Finance Act 2024).
 * The dividend period ends the day before `FY_2026_27.start`.
 */
export const BUYBACK_DIVIDEND_FROM: ISODate = '2024-10-01';

/** Every tax year's rules the app knows, oldest first. Add a year here when a Budget changes the numbers. */
export const RULES: TaxRules[] = [FY_2026_27];

/**
 * The rules for the tax year a date falls in. For a year after the last known one, the latest rules are assumed to
 * carry on, with the label and dates moved to that year.
 */
export function rulesFor(date: ISODate): TaxRules {
  const hit = RULES.find((r) => date >= r.start && date <= r.end);
  if (hit) return hit;
  const last = RULES[RULES.length - 1]!;
  const [y, m] = date.split('-').map(Number) as [number, number];
  const startYear = m >= 4 ? y : y - 1;
  if (startYear < Number(last.start.slice(0, 4))) return RULES[0]!;
  return { ...last, label: `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`, start: `${startYear}-04-01`, end: `${startYear + 1}-03-31` };
}

/** Cost of selling `value` and buying it back the next day. Brokerage assumed zero (discount broker, delivery). */
export function roundTripCost(sec: Pick<Security, 'listed'>, value: Paise, r: TaxRules): Paise {
  const c = r.costs;
  if (sec.listed) {
    const pct = c.equityStt * 2 + c.equityStampBuy + c.exchangePerSide * 2 * (1 + c.gst);
    return Math.round(value * pct + c.dpPerSale);
  }
  return Math.round(value * c.mfStampBuy);
}

/**
 * Cost of only selling `value` of a close-ended or interval scheme, which can't be bought back: the sell side of a
 * listed round trip, whether or not AMFI's file marks it listed. A close-ended scheme can only be sold on the exchange
 * before it matures (AMFI's close-ended headings read as unlisted here), and an interval fund's redemption costs less
 * than an exchange sale (0.001% STT), so this never understates the cost. Exit loads are not counted.
 */
export function saleCost(value: Paise, r: TaxRules): Paise {
  const c = r.costs;
  return Math.round(value * (c.equityStt + c.exchangePerSide * (1 + c.gst)) + c.dpPerSale);
}

/** Off-market gift transfer of shares worth `value`. */
export const giftTransferCost = (value: Paise, r: TaxRules): Paise => Math.round(value * r.costs.giftStamp + r.costs.giftDp);

export function basicExemption(member: Pick<Member, 'regime' | 'age' | 'type'>, rules: TaxRules): Paise {
  if (member.regime === 'new') return rules.basicExemptionNew;
  if (member.type === 'huf') return rules.basicExemptionOld.below60;
  if (member.age >= 80) return rules.basicExemptionOld.from80;
  if (member.age >= 60) return rules.basicExemptionOld.from60;
  return rules.basicExemptionOld.below60;
}

/** Rate including cess, e.g. 0.13 for 12.5% LTCG. */
export const ltRate = (r: TaxRules) => r.ltcgRate * (1 + r.cess);
export const stRate = (r: TaxRules) => r.stcgRate * (1 + r.cess);

export interface IncomeBand {
  label: string;
  /** Slab rate on the top rupee of income in this band. */
  rate: number;
  /** Income assumed for the band: its upper end, so bonus room is never overstated (top band: its lower end). */
  assumed: Paise;
}

const L = 1_00_000_00;

/** Income bands a member can pick instead of an exact figure. New regime per Budget 2025; old regime by age. */
export function incomeBands(member: Pick<Member, 'regime' | 'age'>, r: TaxRules): IncomeBand[] {
  const none: IncomeBand = { label: 'No other income', rate: 0, assumed: 0 };
  if (member.regime === 'new') {
    return [
      none,
      { label: 'Up to ₹4 L (nil)', rate: 0, assumed: 4 * L },
      { label: '₹4–8 L (5%)', rate: 0.05, assumed: 8 * L },
      { label: '₹8–12 L (10%)', rate: 0.1, assumed: 12 * L },
      { label: '₹12–16 L (15%)', rate: 0.15, assumed: 16 * L },
      { label: '₹16–20 L (20%)', rate: 0.2, assumed: 20 * L },
      { label: '₹20–24 L (25%)', rate: 0.25, assumed: 24 * L },
      { label: 'Above ₹24 L (30%)', rate: 0.3, assumed: 24 * L },
    ];
  }
  const basic = basicExemption(member as Member, r);
  const bands: IncomeBand[] = [none, { label: `Up to ${basic / L} L (nil)`, rate: 0, assumed: basic }];
  if (basic < 5 * L) bands.push({ label: `₹${basic / L}–5 L (5%)`, rate: 0.05, assumed: 5 * L });
  bands.push({ label: '₹5–10 L (20%)', rate: 0.2, assumed: 10 * L }, { label: 'Above ₹10 L (30%)', rate: 0.3, assumed: 10 * L });
  return bands;
}

/** Total yearly gross income from all sources, or null when income was not entered (display only; tax uses normalIncomeOf). */
export function incomeTotal(member: Pick<Member, 'income'>): Paise | null {
  return member.income == null ? null : member.income.reduce((a, s) => a + s.amount, 0);
}

/**
 * Income taxed at slab rates before capital gains, after the deductions the regime allows: the standard deduction
 * once on salary plus pension (s.19); rent less 30%; old regime only, the senior interest deduction (s.153, capped at
 * the interest) and the member's other deductions, except from a slab answer, which is already after them. Never below zero. Null when income was not entered.
 */
export function normalIncomeOf(m: Member, r: TaxRules, asOf: ISODate): Paise | null {
  if (m.income == null) return null;
  const sum = (kinds: string[]) => m.income!.filter((x) => kinds.includes(x.kind)).reduce((a, x) => a + x.amount, 0);
  const wages = Math.max(0, sum(['salary', 'pension']) - r.standardDeduction[m.regime]);
  const rent = Math.round(sum(['rent']) * (1 - r.rentDeduction));
  const interestIncome = sum(['interest']);
  let total = wages + rent + interestIncome + sum(['business', 'other']);
  if (m.regime === 'old') {
    if (m.type !== 'huf' && ageOn(m, asOf) >= 60) total -= Math.min(interestIncome, r.seniorInterestDeduction);
    // A slab answer is the slab of income after deductions, so they are not taken off it again (#165, founder 6 Dec 2026).
    if (!m.income.some((s) => s.from === 'band')) total -= m.deductions ?? 0;
  }
  return Math.max(0, total);
}

/**
 * Slab rate for a known income, or null when income is unknown: the rate of the slab the income lands in. Amounts are
 * read after deductions (`normalIncomeOf`, at the year end), the figure slab tax is worked out on (#140). A slab answer
 * keeps the rate of the slab picked: deductions never take it below the person's own answer.
 */
export function slabRate(member: Member, r: TaxRules): number | null {
  // The open top slab is stored at its lower edge, which `bandFor` would read as the slab below (#166).
  if (member.income != null && incomeTooVagueForRoom(member, r)) return incomeBands(member, r).at(-1)!.rate;
  const income = member.income?.some((s) => s.from === 'band') ? incomeTotal(member) : normalIncomeOf(member, r, r.end);
  return income == null ? null : bandFor(income, member, r).rate;
}

/**
 * Income too vague to size harvest room by (#193, founder 6 Dec 2026): not entered, or the open top slab answer, which
 * doesn't say how near the ₹50 L surcharge line it is. A closed slab is read at its upper end, so it stays safe.
 */
export function incomeTooVagueForRoom(m: Member, r: TaxRules): boolean {
  if (m.income == null) return true;
  const band = m.income.find((s) => s.from === 'band');
  if (!band) return false;
  // Saved before #137, a regime change kept the other regime's label, so a top label of either regime counts. A closed
  // label from another regime or age is read at its upper end, which stays safe.
  const tops = (['new', 'old'] as const).map((regime) => incomeBands({ ...m, regime }, r).at(-1)!.label);
  return !band.band || tops.includes(band.band);
}

/** The band an income lands in: the first whose top end holds it, else the open top band. Never "No other income". */
export function bandFor(income: Paise, member: Pick<Member, 'regime' | 'age'>, r: TaxRules): IncomeBand {
  const bands = incomeBands(member, r).slice(1);
  return bands.slice(0, -1).find((b) => income <= b.assumed) ?? bands.at(-1)!;
}

/**
 * A slab answer carried to the other regime: the band holding the old band's top end, so the rate is never lower than
 * the income could pay. The open top band (or a label not in the list) goes to the open top band.
 */
export function bandInRegime(label: string, from: Pick<Member, 'regime' | 'age'>, to: Member['regime'], r: TaxRules): IncomeBand {
  const fromBands = incomeBands(from, r).slice(1);
  const toMember = { ...from, regime: to };
  const i = fromBands.findIndex((b) => b.label === label);
  if (i < 0 || i === fromBands.length - 1) return incomeBands(toMember, r).at(-1)!;
  return bandFor(fromBands[i]!.assumed, toMember, r);
}

export const rebateEligible = (m: Pick<Member, 'type' | 'resident'>) => m.type !== 'huf' && m.resident !== false;

/** Slabs as [upper limit, rate]; the last has no limit. New regime per Budget 2025; old regime by age. */
function slabs(member: Pick<Member, 'regime' | 'age' | 'type'>, r: TaxRules): Array<[Paise | null, number]> {
  if (member.regime === 'new') {
    return [[4 * L, 0], [8 * L, 0.05], [12 * L, 0.1], [16 * L, 0.15], [20 * L, 0.2], [24 * L, 0.25], [null, 0.3]];
  }
  const basic = basicExemption(member as Member, r);
  const s: Array<[Paise | null, number]> = [[basic, 0]];
  if (basic < 5 * L) s.push([5 * L, 0.05]);
  s.push([10 * L, 0.2], [null, 0.3]);
  return s;
}

/**
 * Tax on income charged at slab rates (salary, pension, business), before cess. Section 87A rebate (new regime:
 * total income up to ₹12 L, up to ₹60,000; old regime: up to ₹5 L, up to ₹12,500) is applied to this slab tax only,
 * never to special-rate capital gains. Marginal relief just above ₹12 L is applied in taxForYear (tax.ts).
 */
export function slabTax(normalIncome: Paise, totalIncome: Paise, member: Pick<Member, 'regime' | 'age' | 'type' | 'resident'>, r: TaxRules): Paise {
  let tax = 0, lower = 0;
  for (const [upper, rate] of slabs(member, r)) {
    const top = upper == null ? normalIncome : Math.min(normalIncome, upper);
    if (top > lower) tax += (top - lower) * rate;
    if (upper == null || normalIncome <= upper) break;
    lower = upper;
  }
  const { limit, max: maxRebate } = r.rebate[member.regime];
  // The rebate (s.156, old s.87A) is for resident individuals only: not HUFs, not non-residents.
  if (totalIncome <= limit && rebateEligible(member)) tax -= Math.min(tax, maxRebate);
  return Math.round(tax);
}
