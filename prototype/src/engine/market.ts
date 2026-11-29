import { classifyFund } from './categories';
import type { FundsMap } from './directTwin';
import { isBondLike, isShareIsin } from './isin';
import overridesFile from './fund-overrides.json';
import type { ISODate, Paise, Security, TaxType } from './types';

// Shared by the browser and the server's season emails, so both classify funds and price holdings the same way.
export interface PriceFile { date: ISODate; source: string; prices: Record<string, Paise> }
export interface FundsFile { date: ISODate; funds: FundsMap }

/** Uses the closing price when it is at least as recent as the price from the user's own statement. */
export function withPrices(securities: Security[], file: PriceFile | null): Security[] {
  if (!file) return securities;
  return securities.map((s) => {
    const p = file.prices[s.isin];
    if (p == null || (s.priceDate && s.priceDate > file.date)) return s;
    return { ...s, price: p, priceDate: file.date };
  });
}

/** Fund-specific corrections kept in the repo (src/engine/fund-overrides.json). */
interface FundOverride { isin: string; taxType: TaxType; listed?: boolean; reason: string; date: ISODate }
const REPO_OVERRIDES = new Map((overridesFile as FundOverride[]).map((o) => [o.isin, o]));

/** Growth or IDCW from a funds-file option key; undefined for anything else (a bonus option). */
const optionOfKey = (o: string | undefined): Security['option'] =>
  o == null ? undefined : /\bgrowth\b/.test(o) ? 'growth' : /\b(idcw|dividend|payout|reinvest\w*)\b/.test(o) ? 'idcw' : undefined;

/**
 * Tax type for each fund, and its plan. Tax type precedence: the user's own choice (`user`) > the repo override list
 * (`override`) > AMFI's category (`amfi`). Shares and funds with no information keep what they have, so a missing file
 * never breaks anything. Plan: AMFI's Plan column for the exact ISIN wins over what a reader said (a broker holdings
 * file says nothing; a CAS line is parsed text). An empty Plan column keeps the reader's plan; it is never read as regular.
 */
export function withFunds(securities: Security[], file: FundsFile | null, userOverrides: Record<string, TaxType>): Security[] {
  return securities.map((s) => {
    // A gold bond or bond saved as a listed share (before only equity ISINs counted as shares) is repaired on every
    // compute: it gets `check`, so no equity move uses room it doesn't have. The user's own pick still wins below.
    if (s.taxTypeSource === 'share' && isShareIsin(s.isin)) return s;
    if (s.taxTypeSource === 'share') {
      const { taxTypeSource: _, ...rest } = s;
      s = { ...rest, taxType: 'check', listed: true };
    }
    const amfi = file?.funds[s.isin];
    let out: Security = s;
    if (amfi) {
      const cl = classifyFund(amfi.c, amfi.n);
      out = { ...out, taxType: cl.taxType, listed: cl.listed, category: amfi.c, taxTypeSource: 'amfi', ...(amfi.k ? { closedEnded: true } : {}) };
      // A listed fund (an ETF) has no direct plan, whatever the file says.
      if (amfi.p && !cl.listed) {
        const option = out.option ?? optionOfKey(amfi.o);
        out = { ...out, plan: amfi.p === 'd' ? 'direct' : 'regular', ...(option ? { option } : {}) };
        if (out.plan === 'direct' && out.distributor) { const { distributor: _, ...rest } = out; out = rest; }
      }
    }
    const repo = REPO_OVERRIDES.get(s.isin);
    if (repo) out = { ...out, taxType: repo.taxType, listed: repo.listed ?? out.listed, taxTypeSource: 'override' };
    // An Equity pick never sticks to a gold bond or bond (one saved from the fund picker before it left them out).
    const mine = userOverrides[s.isin];
    if (mine && !(mine === 'equity' && isBondLike(s.isin))) out = { ...out, taxType: mine, taxTypeSource: 'user' };
    return out;
  });
}
