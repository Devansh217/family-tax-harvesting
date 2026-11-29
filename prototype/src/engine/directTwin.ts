import type { Security } from './types';

/**
 * One fund in the nightly `funds.json` (built by src/prices/parse.ts from AMFI's NAV file): scheme name, SEBI category
 * heading, plan (`d` direct, `r` regular; left out when AMFI's Plan column is empty) and a plain option key such as
 * "growth", "monthly idcw" or "idcw reinvest" (the reinvestment ISIN column). `k` marks a close-ended (`c`) or
 * interval (`i`) scheme, whose units cannot be bought on any day; open-ended schemes leave it out.
 */
export interface FundEntry { n: string; c: string; p?: 'd' | 'r'; o?: string; k?: 'c' | 'i' }
/** ISIN → fund. Kept here so the engine imports nothing outside itself. */
export type FundsMap = Record<string, FundEntry>;

const norm = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const optionOf = (name: string): 'growth' | 'idcw' => (/\b(idcw|dividend|payout|reinvest\w*)\b/.test(norm(name)) ? 'idcw' : 'growth');

/**
 * ISIN of the direct plan of this fund. When the funds file knows the held ISIN's plan, the twin is the one direct plan
 * with the same scheme name and option key (so the same ISIN column too). Otherwise (an older funds file) it is the one
 * fund whose name is this fund's with "Regular" turned into "Direct", in the same option (growth or IDCW). Undefined
 * when no fund or several funds fit: the family is then told to find it at the fund house.
 */
export function directTwin(sec: Pick<Security, 'isin' | 'name' | 'option'>, funds: FundsMap): string | undefined {
  const me = funds[sec.isin];
  if (me?.p) {
    if (me.p !== 'r' || me.o == null) return undefined;
    const name = norm(me.n);
    const fit = Object.entries(funds).filter(([isin, f]) => isin !== sec.isin && f.p === 'd' && f.o === me.o && norm(f.n) === name);
    return fit.length === 1 ? fit[0]![0] : undefined;
  }
  const want = norm(sec.name).replace(/\bregular\b/, 'direct');
  if (want === norm(sec.name)) return undefined;
  const option = sec.option ?? optionOf(sec.name);
  const hits = Object.entries(funds).filter(([isin, f]) => isin !== sec.isin && norm(f.n) === want && optionOf(f.n) === option);
  return hits.length === 1 ? hits[0]![0] : undefined;
}
