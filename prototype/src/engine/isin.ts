/**
 * An Indian ISIN is IN + issuer type (E a company, F a fund, 0–9 governments and others) + four issuer characters + a
 * two-digit security code + serial + check digit. Only a company's security code 01 is an equity share; 07 and 08 are
 * debentures and bonds, and `IN0…` holds government securities and sovereign gold bonds.
 */
const INDIAN_ISIN = /^IN[A-Z0-9]{9}\d$/;
const EQUITY_SHARE = /^INE[A-Z0-9]{4}01/;

/**
 * True for an equity share, or a name with no ISIN (`SYM:…`, matched to shares). False for funds, gold bonds, bonds and
 * any other Indian security: those never get equity moves, since the ₹1.25 L room and equity rates don't apply to them.
 */
export function isShareIsin(isin: string): boolean {
  if (!INDIAN_ISIN.test(isin)) return !isin.startsWith('INF');
  return EQUITY_SHARE.test(isin);
}
