import { addDays } from './dates';
import type { ISODate } from './types';

import { NSE_HOLIDAYS_2026 } from './data/holidays-2026';
import { NSE_HOLIDAYS_2027 } from './data/holidays-2027';
import type { TaxRules } from './rules';

export { NSE_HOLIDAYS_2026, NSE_HOLIDAYS_2027 };

/** The NSE holiday list for a calendar year, or undefined when none is in the app yet. */
export const holidaysIn = (year: string): { published: boolean; dates: ISODate[] } | undefined =>
  year === '2026' ? NSE_HOLIDAYS_2026 : year === '2027' ? NSE_HOLIDAYS_2027 : undefined;

/** The list for the calendar year a tax year ends in, for the last safe day (#182). A buy-back day uses its own year's. */
export const holidaysFor = (rules: Pick<TaxRules, 'end'>) => holidaysIn(rules.end.slice(0, 4));

/** Day of week from the ISO date alone (0 = Sunday), via UTC so no clock or time zone is involved. */
function weekday(d: ISODate): number {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, day)).getUTCDay();
}

/** A trading day is Monday to Friday and not an exchange holiday. */
export function isTradingDay(d: ISODate, holidays: ISODate[]): boolean {
  const w = weekday(d);
  return w !== 0 && w !== 6 && !holidays.includes(d);
}

/** The first trading day strictly after `d`. */
export function nextTradingDay(d: ISODate, holidays: ISODate[]): ISODate {
  let n = addDays(d, 1);
  while (!isTradingDay(n, holidays)) n = addDays(n, 1);
  return n;
}

/**
 * The last day to sell this year with the buyback still landing before year end: the second-to-last trading day on or
 * before `yearEnd`. Null while the holiday list is not published, since a guess could be a day off.
 */
export function lastSafeDay(yearEnd: ISODate, h: { published: boolean; dates: ISODate[] }): ISODate | null {
  if (!h.published) return null;
  let d = yearEnd;
  let found = 0;
  for (;;) {
    if (isTradingDay(d, h.dates) && ++found === 2) return d;
    d = addDays(d, -1);
  }
}

/** When to buy back after a sale: the next trading day. Funds redeem on the sale day and settle on the next business day, same calendar. */
export function buybackDate(saleDate: ISODate, _listed: boolean, holidays: ISODate[]): ISODate {
  return nextTradingDay(saleDate, holidays);
}
