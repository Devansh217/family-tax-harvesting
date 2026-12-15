import { classifyFund, suggestTaxType } from './categories';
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

/** Curated, cited tax types kept in the repo (src/engine/fund-overrides.json), one entry per scheme. */
export interface FundOverride {
  scheme: string;
  isins: string[];
  taxType: Exclude<TaxType, 'check'>;
  listed?: boolean;
  source: { doc: 'SID' | 'KIM' | 'SAI' | 'Factsheet'; url: string; section: string; read: string };
  note: string;
}
const REPO_OVERRIDES = new Map((overridesFile as FundOverride[]).flatMap((o) => o.isins.map((isin) => [isin, o] as const)));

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
    // Worked out again on every compute, so a stale copy never sticks.
    const { suggested: _s, curated: _c, ...fresh } = s;
    s = fresh;
    let out: Security = s;
    if (amfi) {
      const cl = classifyFund(amfi.c, amfi.n);
      const { taxTypeByName: _, ...prev } = out;
      out = { ...prev, taxType: cl.taxType, listed: cl.listed, category: amfi.c, taxTypeSource: 'amfi', ...(cl.byName ? { taxTypeByName: true } : {}), ...(amfi.k ? { closedEnded: true } : {}) };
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
    if (mine && !(mine === 'equity' && isBondLike(s.isin))) {
      out = { ...out, taxType: mine, taxTypeSource: 'user' };
      if (repo && repo.taxType !== mine) out = { ...out, curated: { taxType: repo.taxType, read: repo.source.read, doc: repo.source.doc } };
    } else if (out.taxType === 'check' && amfi) {
      const sug = suggestTaxType(amfi.c, amfi.n);
      if (sug) out = { ...out, suggested: sug };
    }
    return out;
  });
}

/**
 * The family picked Equity for a fund whose curated, cited entry says it is not equity (design §3, #91). Their pick
 * still sets its tax figures, but its equity-only moves (harvests, gifts, switches and loss sales sized on the ₹1.25 L
 * room) are held back: a wrong pick must not keep unlocking the exemption once the app knows better.
 */
export const equityPickDisputed = (s: Security): boolean =>
  s.taxTypeSource === 'user' && s.taxType === 'equity' && s.curated != null && s.curated.taxType !== 'equity';

/**
 * Funds whose type comes from a rule or a curated entry added in Nov 2026 (design §2-§3) rather than the AMFI heading
 * alone or the family's own pick. They used to be `check` (slab, no moves), so their tax figures may change, sometimes
 * up: the ₹12 L rebate covers slab tax but not 12.5% long-term tax. The member page names them once.
 */
export function newlyKnownFunds(securities: Security[]): Security[] {
  return securities.filter((s) => s.taxType !== 'check' && (s.taxTypeSource === 'override' || (s.taxTypeSource === 'amfi' && s.taxTypeByName === true)));
}
