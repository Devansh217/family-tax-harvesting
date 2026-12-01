import type { SipOutcome } from '../engine/placementMoves';
import type { SipGuess } from '../engine/sips';
import { dateLabel, inr, inrShort } from './format';
import { nameList } from './plan';

/** "Kabir's name", or "the names of Kabir and Pushpa". */
const inNames = (names: string[]) => (names.length === 1 ? `${names[0]}'s name` : `the names of ${nameList(names)}`);
/** "Kabir", "Kabir or Pushpa", "Kabir, Pushpa or Rekha". */
const orList = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`);

/**
 * Why no saving was found: with whom none worth suggesting was found, whose gift is taxed as someone else's income, or
 * that there is no one to gift to. "Worth suggesting", as the solver drops small savings and holds some back.
 */
function noSavingLine(o: SipOutcome, nameOf: (id: string) => string): string {
  const parts: string[] = [];
  if (o.checked.length > 0) parts.push(`none worth suggesting with ${nameList(o.checked.map(nameOf))}`);
  const byTaxedIn = new Map<string | null, string[]>();
  for (const c of o.clubbedTo) byTaxedIn.set(c.taxedInId, [...(byTaxedIn.get(c.taxedInId) ?? []), c.toId]);
  for (const [taxedIn, to] of byTaxedIn) {
    const whose = taxedIn == null ? 'a parent\'s income' : `${nameOf(taxedIn)}'s income`;
    parts.push(`a gift to ${orList(to.map(nameOf))} would ${taxedIn === o.memberId ? 'still ' : ''}be taxed as ${whose}`);
  }
  if (parts.length === 0) parts.push(`there is no one in the family ${nameOf(o.memberId)} could gift it to`);
  return `No saving found: ${parts.join(', and ')}.`;
}

/** What happened to one confirmed SIP, in a line. */
export function sipOutcomeLine(o: SipOutcome, nameOf: (id: string) => string): string {
  const where = inNames(o.toIds.map(nameOf));
  const saving = `about ${inr(o.savingPerYear)} less tax a year (see below)`;
  switch (o.why) {
    case 'placed': return `All of it could run in ${where}: ${saving}.`;
    case 'part': return `${inrShort(o.placedMonthly)} a month of it could run in ${where}: ${saving}. The rest stays in ${nameOf(o.memberId)}'s name.`;
    case 'not_taxed': return 'No saving: this fund is treated as tax-free, so no other name pays less tax on it.';
    case 'closed': return 'Not moved: this gold fund isn\'t taking new SIPs for now, so one can\'t be started in another name. If the SIP you have is stopped, it can\'t be restarted while the fund is closed.';
    case 'unknown_type': return 'No estimate: this fund\'s type isn\'t known yet.';
    case 'huf': return 'Not moved: the app doesn\'t suggest gifts from an HUF.';
    case 'no_income': {
      const who = o.needIncomeOf.map(nameOf);
      return `No estimate until ${who.length === 1 ? `${who[0]}'s income is` : `the incomes of ${nameList(who)} are`} added.`;
    }
    case 'season_role': return `Not moved: ${nameOf(o.memberId)} receives a gift this season, and the plan never has someone both give and receive in one season.`;
    case 'receivers_gave': {
      const who = o.gaveThisSeason.map(nameOf);
      return `Not moved: ${nameList(who)} ${who.length === 1 ? 'gives' : 'give'} a gift this season, and the plan never has someone both give and receive in one season.`;
    }
    case 'none': return noSavingLine(o, nameOf);
  }
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const FIX = 'Not a SIP? Mark it Stopped under Change your SIPs.';

/**
 * Where a SIP came from: the buys it was guessed from (every account's, with a month none of them had), or, with no
 * recent buys behind it, the family's word. No date for that: a confirmation's date moves with every save, and a SIP
 * the app once found and the family confirmed looks the same as one added by hand.
 */
export function sipSourceLine(guesses: SipGuess[]): string {
  if (guesses.length === 0) return `Kept from your answer: the files show no buys for it in the last 4 months. ${FIX}`;
  const dates = [...new Set(guesses.flatMap((g) => g.dates))].sort();
  const gaps = guesses[0]!.gaps.filter((m) => guesses.every((g) => g.gaps.includes(m)));
  const none = gaps.length ? ` (none in ${nameList(gaps.map((m) => MON[Number(m.slice(5, 7)) - 1]!))})` : '';
  return `Found from buys on ${nameList(dates.map((d) => dateLabel(d, false)))}${none}. ${FIX}`;
}

/** The most a SIP can be, a month: well above any family's, so a slip of the keyboard is caught. */
export const MAX_SIP_RUPEES = 10_00_000;

/** A SIP amount in rupees, up to 2 decimals, from `min` to `MAX_SIP_RUPEES`. */
export const sipAmountOk = (x: string, min: number) => /^\d+(\.\d{1,2})?$/.test(x.trim()) && Number(x) >= min && Number(x) <= MAX_SIP_RUPEES;

/** What to enter when an amount can't be saved: the whole range, as any of its rules may be the one broken. */
export const sipAmountNote = (min: number) => `Enter an amount from ${inr(min * 100)} to ${inr(MAX_SIP_RUPEES * 100)} a month.`;
