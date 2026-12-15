import { addDays, daysBetween } from './dates';
import { countingSummaries } from './family';
import { isTradebook, normAccount, type HeldPosition } from './openingLots';
import type { ISODate, Txn } from './types';

/** Data this many days old or more is "old". */
export const OLD_DATA_DAYS = 30;

/** The key of one member's account, whatever the spaces and case of its label. */
export const accountKey = (memberId: string, account?: string) => `${memberId}|${normAccount(account)}`;

/** A fund statement: its transactions carry a folio label as the account and no holdings rows. */
const isFundStatement = (t: Txn) => t.source.startsWith('Mutual fund CAS') || t.source.startsWith('Combined CAS');

/** A tradebook file's first and last trade for one account, read from its own rows before duplicates were dropped (#225). */
export interface TradeSpan { account: string; from: ISODate; to: ISODate }

type EvidenceState = {
  txns: Txn[];
  positions?: HeldPosition[];
  brokerSummaries?: Array<{ memberId: string; account: string; summary: { from: ISODate | null; to: ISODate | null } }>;
  /** Imported files; a fund statement's period end dates each folio it lists. */
  imports?: Array<{ memberId: string; format?: string; statementFrom?: ISODate; statementTo?: ISODate; accounts?: string[]; tradeSpans?: TradeSpan[] }>;
};

/**
 * Per account, the newest of: the last tradebook or fund-statement trade, a fund statement's period end, the end of a
 * counting Tax P&L, and (when `holdings`) a holdings file's date.
 *
 * For the room (`holdings` false) a date counts only when the files show the account's gains from 1 April of that
 * date's tax year (#48): a file of part of the year says nothing about a sale before it. So a P&L counts when it
 * starts by that 1 April; a fund statement through its chain of periods (`statementCover`), and a folio that has a
 * period is never dated by its trades; other trades when the account's trades of that kind in any file reach back to
 * that 1 April or earlier. A tradebook trade counts only when tradebook files' own spans, chained where they overlap
 * or meet, reach from that 1 April or earlier to the trade (#225), so a gap between an old file and one of the last
 * month is seen; a member with a tradebook saved before spans were kept falls back to the account's trades in any file. An account with trades or a P&L is dated no earlier
 * than the day before 1 April of its newest one's tax year: gains booked since may be missing.
 */
function newest(state: EvidenceState, holdings: boolean): Map<string, ISODate> {
  const out = new Map<string, ISODate>();
  const see = (k: string, d: ISODate | null | undefined) => {
    if (d && d > (out.get(k) ?? '')) out.set(k, d);
  };
  const room = !holdings;
  const cover = statementCover(state);
  const withPeriod = new Set((state.imports ?? []).flatMap((i) => (i.statementFrom && i.statementTo ? (i.accounts ?? []).map((a) => accountKey(i.memberId, a)) : [])));
  // The earliest trade of each kind per account, in any file: how far back that kind of file reaches.
  const kindOf = (t: Txn) => (isTradebook(t) ? 'tb' : isFundStatement(t) ? 'fs' : null);
  const earliest = new Map<string, ISODate>();
  // Per account, not per file: a trade already held keeps the first file's import id, so a per-file test would depend
  // on import order. Tradebook files' own spans (#225) do that instead, where kept.
  // A member with a tradebook saved before spans were kept (no span on it) keeps the account-wide rule: its trades are in
  // no span, so counting spans only would date the room older after their next import (GUARDRAILS §3).
  const legacy = new Set((state.imports ?? []).filter((i) => i.format?.startsWith('Trade history') && !i.tradeSpans?.length).map((i) => i.memberId));
  const spans = new Map<string, TradeSpan[]>();
  for (const i of state.imports ?? []) for (const sp of legacy.has(i.memberId) ? [] : i.tradeSpans ?? []) {
    const k = accountKey(i.memberId, sp.account);
    spans.set(k, [...(spans.get(k) ?? []), sp]);
  }
  // Spans that overlap or meet chain into one; a gap between them stays a gap (a sale in it may be in no file).
  for (const [k, list] of spans) {
    const chained: TradeSpan[] = [];
    for (const sp of [...list].sort((a, b) => a.from.localeCompare(b.from))) {
      const last = chained[chained.length - 1];
      if (last && sp.from <= addDays(last.to, 1)) { if (sp.to > last.to) last.to = sp.to; }
      else chained.push({ ...sp });
    }
    spans.set(k, chained);
  }
  const fileKey = (t: Txn, kind: string) => `${kind}|${accountKey(t.memberId, t.account)}`;
  for (const t of state.txns) {
    const kind = kindOf(t);
    const k = kind && fileKey(t, kind);
    if (k && t.date < (earliest.get(k) ?? '9999')) earliest.set(k, t.date);
  }
  const unseen = new Map<string, ISODate>();
  const seen = (k: string, d: ISODate) => { if (d > (unseen.get(k) ?? '')) unseen.set(k, d); };
  for (const t of state.txns) {
    const kind = kindOf(t);
    if (!kind) continue;
    const k = accountKey(t.memberId, t.account);
    if (!room) { see(k, t.date); continue; }
    seen(k, t.date);
    if (kind === 'fs' && withPeriod.has(k)) continue;
    const own = kind === 'tb' ? spans.get(k) : undefined;
    if (own ? own.some((sp) => sp.from <= taxYearStart(t.date) && sp.to >= t.date) : earliest.get(fileKey(t, kind))! <= taxYearStart(t.date)) see(k, t.date);
  }
  if (holdings) for (const p of state.positions ?? []) see(accountKey(p.memberId, p.account), p.asOf);
  for (const [k, d] of cover) see(k, d);
  for (const b of countingSummaries(state.brokerSummaries ?? [])) {
    const k = accountKey(b.memberId, b.account), to = b.summary.to;
    if (!room) see(k, to);
    else if (to) { seen(k, to); if (b.summary.from && b.summary.from <= taxYearStart(to)) see(k, to); }
  }
  // Gains before 1 April don't touch this year's room, so the day before it is the earliest a room date need be.
  for (const [k, d] of unseen) see(k, addDays(taxYearStart(d), -1));
  return out;
}

/** 1 April of the Indian tax year `d` falls in. */
const taxYearStart = (d: ISODate): ISODate => `${Number(d.slice(0, 4)) - (d.slice(5, 7) < '04' ? 1 : 0)}-04-01`;

/**
 * Per folio, the day fund statements are known to cover it without a gap. A statement lists every trade in its period
 * only, so a chain starts with one that begins on or before both the folio's first trade in any file and 1 April of
 * the tax year it reaches (a sale earlier that year may be in no file, and the first trade seen may not be the
 * first), and each next one must begin by the day after the cover so far ends: a month-only statement after a gap
 * says nothing about the redemptions in the gap. Statements are taken in order of
 * start, so the answer is the same whatever order the files came in. A folio with no trade in any file gets none.
 */
function statementCover(state: EvidenceState): Map<string, ISODate> {
  const first = new Map<string, ISODate>();
  for (const t of state.txns) {
    const k = accountKey(t.memberId, t.account);
    if (isFundStatement(t) && t.date < (first.get(k) ?? '9999')) first.set(k, t.date);
  }
  const periods = new Map<string, Array<{ from: ISODate; to: ISODate }>>();
  for (const i of state.imports ?? []) {
    if (!i.statementFrom || !i.statementTo) continue;
    for (const a of i.accounts ?? []) {
      const k = accountKey(i.memberId, a);
      periods.set(k, [...(periods.get(k) ?? []), { from: i.statementFrom, to: i.statementTo }]);
    }
  }
  const out = new Map<string, ISODate>();
  for (const [k, ps] of periods) {
    const f = first.get(k);
    if (!f) continue;
    let cover: ISODate | null = null;
    for (const p of [...ps].sort((a, b) => a.from.localeCompare(b.from))) {
      const starts = p.from <= f && p.from <= taxYearStart(p.to);
      const joins = starts || (cover != null && p.from <= addDays(cover, 1));
      if (joins && (!cover || p.to > cover)) cover = p.to;
    }
    if (cover) out.set(k, cover);
  }
  return out;
}

/**
 * Per member and account, the newest date any evidence reaches: the latest of a holdings file's date, the last
 * tradebook or fund-statement trade, a fund statement's period end, and the end of a Tax P&L that counts. Undated files and P&Ls with no end add
 * nothing; an account with no dated evidence has no entry. Dates the units held (a move's `oldData`).
 */
export const newestEvidence = (state: EvidenceState): Map<string, ISODate> => newest(state, true);

/**
 * Per member and account, the newest date the gains booked are known to: as `newestEvidence` but without holdings
 * files, which date the units and not the gains booked since. Dates the tax-free room (a move's `roomMayBeSmaller`).
 */
export const newestRoomEvidence = (state: EvidenceState): Map<string, ISODate> => newest(state, false);

/** True when `date` is `OLD_DATA_DAYS` or more days before `today`. */
export const isOld = (date: ISODate, today: ISODate): boolean => daysBetween(date, today) >= OLD_DATA_DAYS;
