import { addMonths } from './dates';
import { rulesFor, type TaxRules } from './rules';
import { freeEquityLtRoom, taxForYear, type GainBuckets } from './tax';
import type { ISODate, Member, Paise } from './types';

export type TaxClass = 'equity' | 'other_lt' | 'slab';

export interface Slice {
  assetId: string;
  taxClass: TaxClass;
  /** Yearly growth, e.g. 0.1. */
  annualReturn: number;
  /** What the holder starts with. */
  value: Paise;
  gain: Paise;
  /** Yearly SIP money (0 for a holding). */
  yearlyAdd: Paise;
}

export interface ProjectionStart {
  /** Income taxed at slab rates; the same every year. */
  normal: Paise;
  /** Gains already booked in this tax year. Later years start from zero. */
  year1: GainBuckets;
}

export const PLACEMENT_YEARS = 10;

const ZERO: GainBuckets = { equitySt: 0, equityLt: 0, otherLt: 0, slab: 0 };

/**
 * Speed: the placement solver calls `tenYearTax` thousands of times for the same members. Everything here that
 * doesn't depend on the slices (each year's date and rules, each year's free room, the final year's tax without the
 * slices) is remembered per member and start object. Members and starts are treated as immutable, as everywhere in
 * the engine: a changed member is a new object and gets fresh values.
 */
const memo = new WeakMap<Member, WeakMap<ProjectionStart, Map<string, Paise>>>();
function memoOf(member: Member, start: ProjectionStart): Map<string, Paise> {
  let byStart = memo.get(member);
  if (!byStart) { byStart = new WeakMap(); memo.set(member, byStart); }
  let m = byStart.get(start);
  if (!m) { m = new Map(); byStart.set(start, m); }
  return m;
}
const dateMemo = new Map<ISODate, ISODate[]>();
/** The date `y - 1` years after `asOf`. */
function yearDate(asOf: ISODate, y: number): ISODate {
  let ds = dateMemo.get(asOf);
  if (!ds) { ds = []; dateMemo.set(asOf, ds); }
  return (ds[y] ??= addMonths(asOf, 12 * (y - 1)));
}
const rulesMemo = new Map<ISODate, TaxRules>();
const rulesOn = (date: ISODate) => { let r = rulesMemo.get(date); if (!r) { r = rulesFor(date); rulesMemo.set(date, r); } return r; };

const roomMemo = new WeakMap<Member, WeakMap<ProjectionStart, Map<ISODate, Paise[]>>>();
/** Each year's free room for this member, start and `asOf`, indexed by year and filled as asked (no string keys: hot path). */
function roomsFor(member: Member, start: ProjectionStart, asOf: ISODate): Paise[] {
  let byStart = roomMemo.get(member);
  if (!byStart) { byStart = new WeakMap(); roomMemo.set(member, byStart); }
  let byDate = byStart.get(start);
  if (!byDate) { byDate = new Map(); byStart.set(start, byDate); }
  let rooms = byDate.get(asOf);
  if (!rooms) { rooms = []; byDate.set(asOf, rooms); }
  return rooms;
}

interface Growth { years: number; grown: number[]; addGrown: number[]; total: Paise }
const growthMemo = new WeakMap<Slice, Growth>();
/**
 * A slice's yearly growth (on its value, and on that year's add), which never depends on harvesting. Remembered per
 * slice object: the solver reuses slices, so each one's growth is worked out once (hot path). `total` is all of it.
 */
function growthOf(s: Slice, years: number): Growth {
  const hit = growthMemo.get(s);
  if (hit && hit.years === years) return hit;
  const grown = [0], addGrown = [0];
  let value = s.value, total = 0;
  for (let y = 1; y <= years; y++) {
    const g = Math.round(value * s.annualReturn);
    const a = y === 1 ? 0 : Math.round(s.yearlyAdd * s.annualReturn);
    grown.push(g); addGrown.push(a); total += g + a;
    value += s.yearlyAdd + g + a;
  }
  const out = { years, grown, addGrown, total };
  growthMemo.set(s, out);
  return out;
}

/**
 * The gains sold in the last year, after yearly harvesting (see tenYearTax). Each year adds last year's young gain and
 * this year's growth; equity gain is then harvested inside the year's room. Slices that aren't equity are never
 * harvested, so their final gain is their starting gain plus all their growth.
 */
// Scratch for finalSale, reused across calls so the hot path allocates nothing per slice.
const eqGrowth: Growth[] = [], eqGain: Paise[] = [], eqYoung: Paise[] = [];
function finalSale(member: Member, start: ProjectionStart, slices: Slice[], asOf: ISODate, years: number): GainBuckets {
  if (years < 1) return ZERO;
  let otherLt = 0, slab = 0, n = 0;
  for (const s of slices) {
    const g = growthOf(s, years);
    if (s.taxClass === 'equity') { eqGrowth[n] = g; eqGain[n] = Math.max(0, s.gain); eqYoung[n] = 0; n++; continue; }
    const sold = Math.max(0, Math.max(0, s.gain) + g.total);
    if (s.taxClass === 'other_lt') otherLt += sold; else slab += sold;
  }
  const rooms = n > 0 ? roomsFor(member, start, asOf) : [];

  for (let y = 1; y < years && n > 0; y++) {
    let harvestable = 0;
    for (let k = 0; k < n; k++) {
      const gain = eqGain[k]! + eqYoung[k]! + eqGrowth[k]!.grown[y]!;
      eqGain[k] = gain; eqYoung[k] = eqGrowth[k]!.addGrown[y]!;
      if (gain > 0) harvestable += gain;
    }
    if (harvestable > 0) {
      let room = rooms[y];
      if (room === undefined) {
        const date = yearDate(asOf, y);
        room = rooms[y] = freeEquityLtRoom(member, start.normal, y === 1 ? start.year1 : ZERO, rulesOn(date), date);
      }
      let left = Math.min(harvestable, room), pool = harvestable;
      for (let k = 0; k < n; k++) {
        const g = eqGain[k]!;
        if (g <= 0) continue;
        const take = g === pool ? left : Math.min(g, Math.round(left * g / pool));
        eqGain[k] = g - take; left -= take; pool -= g;
      }
    }
  }

  let equityLt = 0;
  for (let k = 0; k < n; k++) equityLt += Math.max(0, eqGain[k]! + eqYoung[k]! + eqGrowth[k]!.grown[years]! + eqGrowth[k]!.addGrown[years]!);
  return { equitySt: 0, equityLt, otherLt, slab };
}

/**
 * The extra tax over `years` tax years from holding these slices, with equity gains harvested each year inside the
 * year's tax-free room and everything left sold in the last year.
 *
 * Each year before the last, in order: young gain from last year becomes harvestable; every slice grows by its
 * return on the value at the start of the year plus that year's add (year 1's add earns nothing that year); then
 * equity gain is harvested up to `freeEquityLtRoom`, shared across slices by their gain. Harvesting is free by
 * construction (the room is the most that leaves the tax unchanged), so those years cost the same with or without
 * the slices. In the last year nothing is harvested: all remaining gain is sold, so the one `taxForYear` call
 * applies the exemption and basic-exemption room once, alongside any other gains sold that year. The result is that
 * year's tax with the sale minus without it, which equals summing every year's tax with and without the slices.
 *
 * Simplifications: equity gain still under a year old at the final sale is taxed as long-term too; a holding's
 * starting gain is treated as long-term and harvestable from year 1; negative gains are clamped to 0 with no set-off
 * between slices.
 */
export function tenYearTax(member: Member, start: ProjectionStart, slices: Slice[], asOf: ISODate, years: number = PLACEMENT_YEARS): Paise {
  if (slices.length === 0 || years < 1) return 0;
  const sale = finalSale(member, start, slices, asOf, years);
  const date = yearDate(asOf, years);
  const r = rulesOn(date);
  const base = years === 1 ? start.year1 : ZERO;
  const withSale: GainBuckets = {
    equitySt: base.equitySt + sale.equitySt, equityLt: base.equityLt + sale.equityLt,
    otherLt: base.otherLt + sale.otherLt, slab: base.slab + sale.slab,
  };
  const m = memoOf(member, start), key = `b${years === 1 ? 1 : ''}|${date}`;
  let without = m.get(key);
  if (without === undefined) { without = taxForYear(member, start.normal, base, r, date).tax; m.set(key, without); }
  return Math.max(0, taxForYear(member, start.normal, withSale, r, date).tax - without);
}

/**
 * The gain buckets of the last year with the final sale (and this year's booked gains when the horizon is one year),
 * and that year's date: what `tenYearTax` hands `taxForYear`. Exported for tests that inspect the final year.
 */
export function finalYearBuckets(member: Member, start: ProjectionStart, slices: Slice[], asOf: ISODate, years: number = PLACEMENT_YEARS): { buckets: GainBuckets; date: ISODate } {
  const sale = slices.length === 0 || years < 1 ? ZERO : finalSale(member, start, slices, asOf, years);
  const base = years === 1 ? start.year1 : ZERO;
  const buckets: GainBuckets = {
    equitySt: base.equitySt + sale.equitySt, equityLt: base.equityLt + sale.equityLt,
    otherLt: base.otherLt + sale.otherLt, slab: base.slab + sale.slab,
  };
  return { buckets, date: yearDate(asOf, Math.max(1, years)) };
}

/**
 * Total income in the last year (normal income plus every gain sold that year, and this year's booked gains when the
 * horizon is one year): what the rebate test at the ₹12 L line looks at.
 */
export function finalYearIncome(member: Member, start: ProjectionStart, slices: Slice[], asOf: ISODate, years: number = PLACEMENT_YEARS): Paise {
  const { buckets: b } = finalYearBuckets(member, start, slices, asOf, years);
  return start.normal + b.equitySt + b.equityLt + b.otherLt + b.slab;
}
