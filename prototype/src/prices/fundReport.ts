import { classifyFund, KNOWN_AMFI_HEADINGS, overrideIsStale } from '../engine/categories';
import type { FundsMap } from '../engine/directTwin';
import type { FundOverride } from '../engine/market';
import type { ISODate } from '../engine/types';

/**
 * The curator's report on fund tax types (#92, design 2026-11-28 §6), as Markdown for the CI job summary. It only reads:
 * nothing here edits fund-overrides.json, and the build never fails on it. Public data only (AMFI headings, scheme
 * names and ISINs, and the repo's own override list).
 */
export function fundTypeReport(funds: FundsMap, overrides: FundOverride[], asOf: ISODate): string {
  const curated = new Set(overrides.flatMap((o) => o.isins));
  const byHeading = new Map<string, number>();
  const byScheme = new Map<string, { heading: string; plans: number }>();
  for (const [isin, f] of Object.entries(funds)) {
    if (curated.has(isin) || classifyFund(f.c, f.n).taxType !== 'check') continue;
    byHeading.set(f.c, (byHeading.get(f.c) ?? 0) + 1);
    const s = byScheme.get(f.n) ?? { heading: f.c, plans: 0 };
    s.plans += 1;
    byScheme.set(f.n, s);
  }
  const known = new Set(KNOWN_AMFI_HEADINGS);
  const newHeadings = [...new Set(Object.values(funds).map((f) => f.c))].filter((h) => !known.has(h)).sort();
  const orphans = overrides.map((o) => ({ o, gone: o.isins.filter((i) => !(i in funds)) })).filter((x) => x.gone.length);
  const stale = overrides.filter((o) => overrideIsStale(o, asOf));

  const none = (rows: string[]) => (rows.length ? rows : ['None.']);
  const top = [...byScheme].sort((a, b) => b[1].plans - a[1].plans || a[0].localeCompare(b[0])).slice(0, 20);
  return [
    `## Fund tax types to curate (${asOf})`,
    '',
    '### Funds taxed as "check" with no override',
    '',
    ...(byHeading.size
      ? ['| AMFI heading | ISINs |', '| --- | --- |', ...[...byHeading].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([h, n]) => `| ${h} | ${n} |`),
        '', 'Schemes with the most plan options:', '', ...top.map(([n, s]) => `- ${n} (${s.plans}), ${s.heading}`)]
      : ['None.']),
    '',
    '### New AMFI headings, not in KNOWN_AMFI_HEADINGS',
    '',
    ...none(newHeadings.map((h) => `- ${h}`)),
    '',
    '### Override ISINs no longer in NAVAll',
    '',
    ...none(orphans.map(({ o, gone }) => `- ${o.scheme}: ${gone.join(', ')}`)),
    '',
    '### Overrides read 12 or more months ago',
    '',
    ...none(stale.map((o) => `- ${o.scheme} (read ${o.source.read})`)),
    '',
  ].join('\n');
}
