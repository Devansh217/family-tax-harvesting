/**
 * An Indian ISIN is IN + issuer type (E a company, F a fund, 0–9 governments and others) + four issuer characters + a
 * two-digit security code + serial + check digit. A company's security code 01 is an equity share (23 and 25 are InvIT
 * and REIT units, taxed like shares); 07 and 08 are debentures and bonds, `IN0…` holds government securities and
 * sovereign gold bonds, and `IN9…` partly paid shares and DVRs (equity shares, taxed under §112A).
 */
const INDIAN_ISIN = /^IN[A-Z0-9]{9}\d$/;
// 01 equity shares; 23 InvIT and 25 REIT units, listed business-trust units that §112A taxes like shares.
const EQUITY_SHARE = /^INE[A-Z0-9]{4}(01|23|25)/;
// Partly paid shares and DVRs: equity, so a booked gain on them must use up the room. Never class these as check.
const PARTLY_PAID = /^IN9/;
// A gold bond named without an ISIN: its exchange symbol or its name. Symbols are SGB, up to five letters of month
// (none, one, two, three or the whole month: SGBD29VIII, SGBDE31III, SGBAUG28V, SGBMARCH30) and a year (SGB2016IIA)
// (#73). No NSE share symbol starts with SGB and digits after letters (checked against the equity list, 15 Dec 2026).
const GOLD_BOND_NAME = /^SYM:(SGB[A-Z]{0,5}\d{2}|.*\bSGB\b|.*SOVEREIGN\s*GOLD|.*GOLD\s*BONDS?\b|.*GOLDBONDS?)/;

/**
 * True for an equity share, or a name with no ISIN (`SYM:…`, matched to shares) unless the name is a gold bond's. False
 * for funds, gold bonds, bonds and any other Indian security: those never get equity moves, since the ₹1.25 L room and
 * equity rates don't apply to them.
 */
export function isShareIsin(isin: string): boolean {
  if (!INDIAN_ISIN.test(isin)) return !isin.startsWith('INF') && !GOLD_BOND_NAME.test(isin);
  return EQUITY_SHARE.test(isin) || PARTLY_PAID.test(isin);
}

/**
 * A gold bond, bond or government security: neither a share nor a fund. It is held with tax type `check` and gets no
 * moves; there is no fund factsheet to pick from, and an Equity pick would spend ₹1.25 L room it does not have.
 */
export const isBondLike = (isin: string): boolean => !isin.startsWith('INF') && !isShareIsin(isin);
