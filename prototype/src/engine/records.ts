import type { Move } from './family';
import type { TaxRules } from './rules';
import type { ISODate } from './types';

/** A move before its id is attached. */
export type MoveDraft = Move extends infer M ? (M extends Move ? Omit<M, 'id'> : never) : never;

/**
 * A move's id is what it is, not a random number: tax year, kind, members, security and account. So its status and its
 * records survive a recompute, and a changed quantity is still the same move.
 */
export function moveId(m: MoveDraft, r: TaxRules): string {
  const who = m.kind === 'gift' || m.kind === 'place_sip' || m.kind === 'place_holding' ? `${m.kind}|${m.fromId}>${m.toId}` : `${m.kind}|${m.memberId}`;
  return `${r.label}|${who}|${m.isin}|${m.account}`;
}

/** A placement move's id (`place_sip` / `place_holding`), read from the id alone: the kind is its second part (#53). */
export function isPlacementId(id: string): boolean {
  const kind = id.split('|')[1];
  return kind === 'place_sip' || kind === 'place_holding';
}

export type RecordEvent = 'shown' | 'in_plan' | 'done' | 'dismissed' | 'undone' | 'detected_done';

/** What was suggested, when, and what happened to it. Append-only: the app never edits or removes one. */
export interface RecommendationRecord { moveId: string; at: string; event: RecordEvent; move: Move; /** The day the family picked, on an 'in_plan' record. */ date?: ISODate }

/** One 'shown' record for each move never recorded before. */
export function newShownRecords(moves: Move[], existing: RecommendationRecord[], at: string): RecommendationRecord[] {
  const seen = new Set(existing.map((x) => x.moveId));
  return moves.filter((m) => !seen.has(m.id)).map((m) => ({ moveId: m.id, at, event: 'shown', move: m }));
}

export const statusRecord = (move: Move, event: RecordEvent, at: string): RecommendationRecord => ({ moveId: move.id, at, event, move });

/** The family picked a day for this move: an 'in_plan' record with the date and the move as sized that day. */
export const datedRecord = (move: Move, date: ISODate, at: string): RecommendationRecord => ({ moveId: move.id, at, event: 'in_plan', date, move });

/**
 * Moves the family has done: a `detected_done` record always counts; otherwise the latest `done` / `undone` decides.
 * Only a detected done retires the picked day (see retiredMoveIds); records always stay.
 */
export function doneStatus(records: RecommendationRecord[]): Map<string, { detected: boolean; record: RecommendationRecord }> {
  const out = new Map<string, { detected: boolean; record: RecommendationRecord }>();
  for (const r of records) {
    if (r.event === 'detected_done') out.set(r.moveId, { detected: true, record: r });
    else if (out.get(r.moveId)?.detected) continue;
    else if (r.event === 'done') out.set(r.moveId, { detected: false, record: r });
    else if (r.event === 'undone') out.delete(r.moveId);
  }
  return out;
}

/**
 * Dated moves retired from sizing: only those an import has confirmed (`detected_done`). A manual `done` may come before
 * the sale is in the statements, so the move keeps its room priority until then.
 */
export const retiredMoveIds = (records: RecommendationRecord[]): Set<string> =>
  new Set([...doneStatus(records)].filter(([, x]) => x.detected).map(([id]) => id));

/** "Done this season": one row per done move of this tax year, the move as it was when done. */
export function doneThisSeason(records: RecommendationRecord[], r: Pick<TaxRules, 'label'>): Array<{ move: Move; detected: boolean; at: string }> {
  return [...doneStatus(records).values()]
    .filter((x) => x.record.moveId.startsWith(`${r.label}|`))
    .map((x) => ({ move: x.record.move, detected: x.detected, at: x.record.at }));
}
