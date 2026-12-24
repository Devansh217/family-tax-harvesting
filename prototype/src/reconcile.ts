import { inRange } from './engine/dates';
import { normAccount } from './engine/openingLots';
import { asBrokerSees } from './engine/ledger';
import type { FamilyView } from './engine/family';
import type { Paise, Term } from './engine/types';
import type { BrokerSummary } from './parsers';

export interface ReconLine {
  label: string;
  broker: Paise;
  ours: Paise;
  diff: Paise;
  ok: boolean;
}

/** Within ₹1, or 0.05% for large totals, counts as matching (rupee rounding in broker reports). */
const close = (a: Paise, b: Paise) => Math.abs(a - b) <= Math.max(100, Math.abs(b) * 0.0005);

/**
 * Compares the engine's realised gains for one account and period with the broker's own tax P&L totals.
 * Only lines the broker reports are compared.
 */
export function reconcile(fam: FamilyView, rec: { memberId: string; account: string; summary: BrokerSummary }): ReconLine[] {
  // A gift with no known day: the app can't tell which term the broker gave its sale, so the one that matches is shown.
  const [st, lt] = [linesAs(fam, rec, 'st'), linesAs(fam, rec, 'lt')];
  return lt.every((l) => l.ok) ? lt : st;
}

function linesAs(fam: FamilyView, rec: { memberId: string; account: string; summary: BrokerSummary }, undatedAs: Term): ReconLine[] {
  const { summary: s } = rec;
  const from = s.from ?? fam.rules.start, to = s.to ?? fam.rules.end;
  const mine = fam.ledger.realised.filter((r) => r.memberId === rec.memberId && normAccount(r.account) === normAccount(rec.account) && inRange(r.sellDate, from, to))
    .map((r) => asBrokerSees(r, fam.securities.get(r.isin), fam.rules, undatedAs));
  // Brokers report shares (listed) and mutual funds separately.
  const isShare = (isin: string) => fam.securities.get(isin)?.listed ?? true;
  const total = (pred: (r: (typeof mine)[number]) => boolean) => mine.filter(pred).reduce((a, r) => a + r.gain, 0);
  const intraday = fam.ledger.intraday
    .filter((t) => t.memberId === rec.memberId && normAccount(t.account) === normAccount(rec.account) && inRange(t.date, from, to))
    .reduce((a, t) => a + t.pnl, 0);

  const lines: Array<[string, Paise | null, Paise]> = [
    ['Intraday', s.intraday, intraday],
    ['Shares, short-term', s.equityShortTerm, total((r) => r.term === 'st' && isShare(r.isin))],
    ['Shares, long-term', s.equityLongTerm, total((r) => r.term === 'lt' && isShare(r.isin))],
    ['Mutual funds, short-term', s.mfShortTerm, total((r) => r.term === 'st' && !isShare(r.isin))],
    ['Mutual funds, long-term', s.mfLongTerm, total((r) => r.term === 'lt' && !isShare(r.isin))],
  ];
  return lines
    .filter((l): l is [string, Paise, Paise] => l[1] != null)
    .map(([label, broker, ours]) => ({ label, broker, ours, diff: ours - broker, ok: close(ours, broker) }));
}
