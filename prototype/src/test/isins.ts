/**
 * Made-up ISINs for tests, in the real shapes and with a correct check digit, so tests exercise the real rules in
 * `engine/isin.ts` (issue #71). Never use a real ISIN tied to anyone's holdings: the repo is public.
 *
 * Each takes a short tag (1–2 letters or digits) that tells two securities apart: `shareIsin('A')` and `shareIsin('B')`
 * are different shares. The issuer slot always keeps a made-up `TS…` prefix, so no tag can rebuild a real ISIN.
 */

/** The ISIN check digit (ISO 6166): letters become 10–35, then the Luhn sum over the digits, doubling from the right. */
export function isinCheckDigit(body: string): string {
  const digits = [...body.toUpperCase()].map((c) => String(parseInt(c, 36))).join('');
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 0) d *= 2;
    sum += d > 9 ? d - 9 : d;
  }
  return String((10 - (sum % 10)) % 10);
}

/** True when the string is 12 characters of ISIN shape (two-letter country, nine letters or digits) with the right check digit. */
export const isValidIsin = (isin: string): boolean =>
  /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin) && isinCheckDigit(isin.slice(0, 11)) === isin.slice(11);

const withCheck = (body: string): string => body + isinCheckDigit(body);

function issuer(tag: string): string {
  if (!/^[A-Z0-9]{1,2}$/.test(tag)) throw new Error(`ISIN tag must be 1–2 capital letters or digits, got "${tag}"`);
  return 'TST'.slice(0, 4 - tag.length) + tag;
}

/** An equity share: INE + issuer + security code 01. `shareIsin('A')` is `INETSTA01019`. */
export const shareIsin = (tag: string): string => withCheck(`INE${issuer(tag)}0101`);

/** A mutual fund or ETF unit: INF + issuer. */
export const fundIsin = (tag: string): string => withCheck(`INF${issuer(tag)}01A1`);

/** A sovereign gold bond: a government security, IN0020 + serial. */
export const sgbIsin = (tag: string): string => withCheck(`IN0020${issuer(tag)}0`);

/** A company's bond or debenture: INE + issuer + security code 07. */
export const bondIsin = (tag: string): string => withCheck(`INE${issuer(tag)}0701`);
