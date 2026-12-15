import type { Security, TaxType } from './types';

/**
 * Tax type of a mutual fund or ETF from its SEBI category, as AMFI prints it in NAVAll.txt (the bracketed heading,
 * e.g. "Hybrid Scheme - Conservative Hybrid Fund"). Data, not logic: when SEBI or the Act changes a category, change
 * the rules below and the test. Anything unrecognised is `check`, shown to the family as "check how this is taxed".
 * Sources: docs/research/2026-11-15-family-financial-planning.md §3.9, 2026-11-15-product-universe.md §4.
 *
 * Fund-specific corrections live in fund-overrides.json, one entry per scheme, each citing what the curator read:
 *   { scheme, isins: string[], taxType: 'equity' | 'other_lt' | 'slab', listed?, source: { doc, url, section, read: 'YYYY-MM' }, note }
 * Design: docs/superpowers/specs/2026-11-28-fund-tax-types-design.md §2-§3.
 */
export type ReturnClass = 'equity' | 'debt' | 'conservative_hybrid' | 'balanced' | 'gold' | 'international' | 'fd' | 'ppf';

export interface Classification {
  taxType: TaxType;
  listed: boolean;
  returnClass: ReturnClass | null;
  /** Set when a name word, not the heading alone, gave the type (design §2, Nov 2026): the member page tells the family. */
  byName?: true;
}

const c = (taxType: TaxType, listed: boolean, returnClass: ReturnClass | null): Classification => ({ taxType, listed, returnClass });
const byName = (x: Classification): Classification => ({ ...x, byName: true });

/**
 * Index funds and ETFs that track Indian equity indices, by name; anything foreign, debt or commodity is excluded.
 * A match does not set `byName` (#131): these funds have been equity by name since the first fund-type build, and the
 * member-page notice says the funds it names were taxed at slab with no moves until now, which isn't true of them.
 */
const DOMESTIC_EQUITY = /nifty|sensex|bse/i;
/**
 * Debt words (#130) guard "Nifty 50 Plus G Sec / T-Bill / AAA …" mixes, now that "us" no longer catches "Plus". Only
 * the spaced forms ("G Sec", "G.Sec", "G - Sec", "T Bill") and "govt" need a word start ("ESG Sector"); the rest stay
 * unbounded so glued spellings ("5yrG-Sec", "GSec2034", "2030AAA") still count. #160 added the dotted, spaced-out and
 * spelt-out forms ("Government Securities", "Govt", "Corporate Debt").
 */
const NOT_DOMESTIC_EQUITY = /gold|silver|gilt|g-sec|gsec|\bg\s*[-.]?\s*sec|government sec|\bgovt|debt|sdl|bond|psu|crisil|t-?bills?|\bt bills?|treasury|aaa|nasdaq|s&p|hang seng|\bus\b|global|international|liquid|money market|bharat bond/i;
const OVERSEAS = /\bus\b|u\.s\.|global|international|overseas|world|nasdaq|nyse|s&p 500|fang|japan|china|asia|europe|emerging|hang seng|taiwan/i;
const domesticEquity = (name: string) => DOMESTIC_EQUITY.test(name) && !NOT_DOMESTIC_EQUITY.test(name);

/**
 * Name words for index funds, ETFs and domestic FoFs that are not domestic equity (design §2). Each is its own list on
 * purpose: NOT_DOMESTIC_EQUITY holds g-sec, psu and crisil, which also appear in equity index funds ("… Plus 8-13 yr
 * G-Sec 70:30 Index Fund", "PSU Bank"), so it must not decide `slab`. "Income" is not a debt word: it matches the
 * "Income Plus Arbitrage" FoFs, which are not slab. No name word ever gives `equity`.
 */
const DEBT_WORD = /\b(gilt|sdl|bonds?|liquid|money market|overnight|debt)\b/i;
const COMMODITY_WORD = /\b(gold|silver)\b/i;
const overseasWord = (name: string) => OVERSEAS.test(name) && !/domestic/i.test(name);
/** A Nifty, BSE or CRISIL debt index ("Nifty SDL", "Nifty 1D Rate", "BSE Liquid Rate"), removed before looking for an equity index. */
const DEBT_INDEX = /\b(nifty|bse|crisil)\s+(sdl|aaa|g-?sec|gilt|1d rate|liquid rate|(psu|cpse) bond|\d+(-\d+)?\s*(yr|year)\b)/gi;
const equityIndexWord = (name: string) => DOMESTIC_EQUITY.test(name.replace(DEBT_INDEX, ' '));
/** FoF words that point to an equity, arbitrage or mixed portfolio. */
const MIXED_FOF_WORD = /arbitrage|equity|hybrid|multi|asset allocation|dynamic/i;

/** Index funds and ETFs whose name says they are not domestic equity; undefined when the name does not settle it. */
function notDomesticEquity(name: string, listed: boolean): Classification | undefined {
  const debt = DEBT_WORD.test(name), commodity = COMMODITY_WORD.test(name), overseas = overseasWord(name), equity = equityIndexWord(name);
  if ([debt, commodity || overseas, equity].filter(Boolean).length !== 1) return undefined;
  if (debt) return byName(c('slab', listed, 'debt'));
  if (commodity) return byName(c('other_lt', listed, /gold/i.test(name) && !/silver/i.test(name) ? 'gold' : null));
  if (overseas) return byName(c('other_lt', listed, 'international'));
  return undefined;
}

/** A domestic FoF of gold or silver funds, or of debt funds, by name; anything mixed stays `check`. */
function domesticFof(name: string): Classification {
  const debt = DEBT_WORD.test(name), commodity = COMMODITY_WORD.test(name);
  if (MIXED_FOF_WORD.test(name) || equityIndexWord(name) || overseasWord(name) || debt === commodity) return c('check', false, null);
  return byName(debt ? c('slab', false, 'debt') : c('other_lt', false, /gold/i.test(name) && !/silver/i.test(name) ? 'gold' : null));
}

/** Rules in order; the first whose pattern matches the heading wins. */
const RULES: Array<[RegExp, (name: string) => Classification]> = [
  // Hybrids first: their headings also contain words like "Equity".
  [/Conservative Hybrid/i, () => c('slab', false, 'conservative_hybrid')],
  [/Balanced Hybrid/i, () => c('other_lt', false, 'balanced')],
  [/Aggressive Hybrid|Arbitrage|Equity Savings/i, () => c('equity', false, 'equity')],
  [/Dynamic Asset Allocation|Balanced Advantage|Multi Asset/i, () => c('check', false, 'balanced')],
  // ETFs (listed).
  [/ETFs?\)? - Gold ETF|Gold ETF/i, () => c('other_lt', true, 'gold')],
  [/Silver ETF/i, () => c('other_lt', true, null)],
  [/ETFs investing overseas/i, () => c('other_lt', true, 'international')],
  [/Debt ETF/i, () => c('slab', true, 'debt')],
  [/Hybrid ETF/i, () => c('check', true, null)],
  [/Equity ETF|Other\s+ETFs?/i, (n) => (domesticEquity(n) ? c('equity', true, 'equity') : notDomesticEquity(n, true) ?? c('check', true, null))],
  // Index funds (unlisted).
  [/Index Funds - Debt/i, () => c('slab', false, 'debt')],
  [/Index Funds - Hybrid/i, () => c('check', false, null)],
  [/Index Funds/i, (n) => (domesticEquity(n) ? c('equity', false, 'equity') : notDomesticEquity(n, false) ?? c('check', false, null))],
  // Fund of funds.
  [/FoF Overseas|Overseas Fund of Funds|investing overseas/i, () => c('other_lt', false, 'international')],
  [/FoF Domestic|Fund of Funds Scheme \(Domestic\)/i, domesticFof],
  // Plain categories.
  [/Debt Scheme|Income\/Debt Oriented/i, () => c('slab', false, 'debt')],
  // Some overseas funds are filed as sectoral or thematic equity; they hold under 65% Indian shares, so check them.
  [/Equity Schemes? -|^ELSS$/i, (n) => (OVERSEAS.test(n) ? c('check', false, 'international') : c('equity', false, 'equity'))],
];

/** True for AMFI's ELSS (tax-saver) headings: "ELSS", "Equity Scheme - ELSS", "Equity Schemes - ELSS- Tax Saver Fund". */
export const isElss = (category?: string): boolean => category != null && /\bELSS\b/i.test(category);

/**
 * ELSS by AMFI category, or by the scheme name when the category is not known (funds.json not loaded yet, or failed):
 * a lock-in must never be missed because a file did not arrive.
 */
export const isElssFund = (sec: { category?: string; name?: string }): boolean =>
  sec.category ? isElss(sec.category) : /ELSS|Tax Saver|Tax Saving/i.test(sec.name ?? '');

/**
 * A close-ended or interval scheme: by AMFI's heading (`closedEnded`, from funds.json), or by its name when AMFI no
 * longer lists it (a matured or older series read from a CAS). Its units cannot be bought again on any day, so it never
 * gets a move that sells and buys back: a switch to its direct plan, a gain harvest or a gift. A loss sale still can,
 * since it needs no buy-back. A wrong match only drops a move; it never adds one.
 */
const CLOSED_NAME = /\b(fixed\s+(maturity|term|horizon|tenure)|fmp|ftif|interval\s+(fund|plan)|capital\s+protection|close[ds]?[\s-]*ended)\b/i;
export const isClosedScheme = (sec: { closedEnded?: boolean; name?: string }): boolean =>
  sec.closedEnded === true || CLOSED_NAME.test(sec.name ?? '');

/** A curated entry read 12 or more calendar months before `asOf`: still used, but due for re-reading (SIDs change yearly). */
export function overrideIsStale(o: { source: { read: string } }, asOf: string): boolean {
  const [y, m] = o.source.read.split('-').map(Number);
  const [ay, am] = asOf.split('-').map(Number);
  return (ay! - y!) * 12 + (am! - m!) >= 12;
}

/**
 * A suggested type for a fund still `check`, shown to the family with its reason and applied only when they confirm
 * it (design §4, #91). Never Equity: equity comes only from a cited entry or the family's own choice. Only two cases:
 * - `fof`: a domestic FoF of ordinary funds. Equity only when it holds one listed ETF of Indian shares (s.198(8)(i)),
 *   so none for an ETF or index FoF. None for an arbitrage, hybrid, multi asset or dynamic FoF either: one that holds
 *   mostly debt funds is slab, and a wrong 12.5% there would hide tax for a member above the 12.5% slab.
 * - `overseas`: an equity-heading fund named for markets abroad. Stricter words than `OVERSEAS`: "emerging" alone
 *   names Indian funds ("Emerging Bluechip"), so only "emerging market" counts.
 */
export type Suggestion = { taxType: 'other_lt'; why: 'fof' | 'overseas' };
const ABROAD = /\bus\b|u\.s\.|global|international|overseas|world|nasdaq|nyse|s&p 500|fang|japan|china|asia|europe|emerging markets?\b|hang seng|taiwan/i;
const NO_FOF_SUGGESTION = /arbitrage|hybrid|multi|asset allocation|dynamic|\betf\b/i;
export function suggestTaxType(category: string, schemeName: string): Suggestion | undefined {
  if (classifyFund(category, schemeName).taxType !== 'check') return undefined;
  if (/FoF Domestic|Fund of Funds Scheme \(Domestic\)/i.test(category)) {
    if (NO_FOF_SUGGESTION.test(schemeName) || equityIndexWord(schemeName) || (DEBT_WORD.test(schemeName) && COMMODITY_WORD.test(schemeName))) return undefined;
    return { taxType: 'other_lt', why: overseasWord(schemeName) ? 'overseas' : 'fof' };
  }
  if (/Equity Schemes? -|^ELSS$/i.test(category) && ABROAD.test(schemeName) && !/domestic/i.test(schemeName)) return { taxType: 'other_lt', why: 'overseas' };
  return undefined;
}

export function classifyFund(category: string, schemeName: string): Classification {
  for (const [re, f] of RULES) if (re.test(category)) return f(schemeName);
  return c('check', false, null);
}

/** Every category heading in AMFI's NAVAll.txt of 13 Nov 2026. A heading not here is new: add it and its rule. */
export const KNOWN_AMFI_HEADINGS: string[] = [
  "ELSS",
  "Growth",
  "Income",
  "Income/Debt Oriented Schemes - Fixed Term Plan",
  "Income/Debt Oriented Schemes - Other Debt Scheme",
  "Income",
  "Children’s Fund - Childrens' Fund",
  "Debt Scheme - Banking and PSU Fund",
  "Debt Scheme - Corporate Bond Fund",
  "Debt Scheme - Credit Risk Fund",
  "Debt Scheme - Dynamic Bond",
  "Debt Scheme - Gilt Fund",
  "Debt Scheme - Liquid Fund",
  "Debt Scheme - Long Duration Fund",
  "Debt Scheme - Low Duration Fund",
  "Debt Scheme - Medium Duration Fund",
  "Debt Scheme - Medium to Long Duration Fund",
  "Debt Scheme - Money Market Fund",
  "Debt Scheme - Overnight Fund",
  "Debt Scheme - Short Duration Fund",
  "Debt Scheme - Ultra Short Duration Fund",
  "Equity Scheme - Contra Fund",
  "Equity Scheme - Dividend Yield Fund",
  "Equity Scheme - ELSS",
  "Equity Scheme - Flexi Cap Fund",
  "Equity Scheme - Focused Fund",
  "Equity Scheme - Large & Mid Cap Fund",
  "Equity Scheme - Large Cap Fund",
  "Equity Scheme - Mid Cap Fund",
  "Equity Scheme - Multi Cap Fund",
  "Equity Scheme - Sectoral/ Thematic",
  "Equity Scheme - Small Cap Fund",
  "Equity Scheme - Value Fund",
  "Equity Schemes - Contra Fund",
  "Equity Schemes - Dividend Yield Fund",
  "Equity Schemes - ELSS- Tax Saver Fund",
  "Equity Schemes - Flexi Cap Fund",
  "Equity Schemes - Focused Fund",
  "Equity Schemes - Large & Mid Cap Fund",
  "Equity Schemes - Large Cap Fund",
  "Equity Schemes - Mid Cap Fund",
  "Equity Schemes - Multi Cap Fund",
  "Equity Schemes - Sectoral Fund",
  "Equity Schemes - Small Cap Fund",
  "Equity Schemes - Thematic Fund",
  "Equity Schemes - Value Fund",
  "Exchange Traded Funds (ETFs) - Debt ETF",
  "Exchange Traded Funds (ETFs) - ETFs investing overseas",
  "Exchange Traded Funds (ETFs) - Equity ETF",
  "Exchange Traded Funds (ETFs) - Gold ETF",
  "Exchange Traded Funds (ETFs) - Hybrid ETF",
  "Exchange Traded Funds (ETFs) - Other ETF",
  "Exchange Traded Funds (ETFs) - Silver ETF",
  "Fund of Funds Scheme (Domestic) - Fund of Funds Scheme (Domestic)",
  "Gilt",
  "Growth",
  "Hybrid Scheme - Aggressive Hybrid Fund",
  "Hybrid Scheme - Arbitrage Fund",
  "Hybrid Scheme - Balanced Hybrid Fund",
  "Hybrid Scheme - Conservative Hybrid Fund",
  "Hybrid Scheme - Dynamic Asset Allocation or Balanced Advantage",
  "Hybrid Scheme - Equity Savings",
  "Hybrid Scheme - Multi Asset Allocation",
  "Hybrid Schemes - Aggressive Hybrid Fund",
  "Hybrid Schemes - Arbitrage Fund",
  "Hybrid Schemes - Balanced Advantage Fund/ Dynamic Asset Allocation",
  "Hybrid Schemes - Balanced Hybrid Fund",
  "Hybrid Schemes - Conservative Hybrid Fund",
  "Hybrid Schemes - Equity Savings Fund",
  "Hybrid Schemes - Multi Asset Allocation Fund",
  "Income",
  "Income/Debt Oriented Schemes - 10-year Constant Maturity Gilt Fund",
  "Income/Debt Oriented Schemes - Banking and PSU Debt Fund",
  "Income/Debt Oriented Schemes - Corporate Bond Fund",
  "Income/Debt Oriented Schemes - Credit Risk Fund",
  "Income/Debt Oriented Schemes - Dynamic Term Fund",
  "Income/Debt Oriented Schemes - Floating Interest Rates Fund",
  "Income/Debt Oriented Schemes - Gilt Fund",
  "Income/Debt Oriented Schemes - Liquid Fund",
  "Income/Debt Oriented Schemes - Long Term Fund",
  "Income/Debt Oriented Schemes - Medium Term Fund",
  "Income/Debt Oriented Schemes - Medium to Long Term Fund",
  "Income/Debt Oriented Schemes - Money Market Fund",
  "Income/Debt Oriented Schemes - Overnight Fund",
  "Income/Debt Oriented Schemes - Sectoral Fund",
  "Income/Debt Oriented Schemes - Short Term Fund",
  "Income/Debt Oriented Schemes - Ultra Short Term Fund",
  "Income/Debt Oriented Schemes - Ultra Short to Short Term Fund",
  "Index Funds - Debt Funds",
  "Index Funds - Equity Funds",
  "Index Funds - Hybrid Fund",
  "Life Cycle Funds - Life Cycle Fund with Maturity of 10 Years",
  "Life Cycle Funds - Life Cycle Fund with Maturity of 15 Years",
  "Life Cycle Funds - Life Cycle Fund with Maturity of 30 Years",
  "Life Cycle Funds - Life Cycle Fund with Maturity of 5 Years",
  "Other Scheme - FoF Domestic",
  "Other Scheme - FoF Overseas",
  "Other Scheme - Gold ETF",
  "Other Scheme - Index Funds",
  "Other Scheme - Other  ETFs",
  "Overseas Fund of Funds - Fund of Funds investing overseas",
  "Solution Oriented Scheme - Children’s Fund",
  "Solution Oriented Scheme - Retirement Fund",
  "Solution Oriented Schemes ** - Retirement Fund"
];

/**
 * The family picked Equity for a fund whose curated, cited entry says it is not equity (design §3, #91). Their pick
 * still sets its tax figures, but its equity-only moves (harvests, gifts, switches and loss sales sized on the ₹1.25 L
 * room) are held back: a wrong pick must not keep unlocking the exemption once the app knows better.
 */
export const equityPickDisputed = (s: Pick<Security, 'taxType' | 'taxTypeSource' | 'curated'>): boolean =>
  s.taxTypeSource === 'user' && s.taxType === 'equity' && s.curated != null && s.curated.taxType !== 'equity';

