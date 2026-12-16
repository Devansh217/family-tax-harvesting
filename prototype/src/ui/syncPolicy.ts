import { FamilyLoadError, SignInRequired } from '../storage/functions';
import { hasRealData, type AppState } from '../store';

export type SyncStatus = 'signed-out' | 'loading' | 'choose' | 'saving' | 'saved' | 'error' | 'signin' | 'not_invited';

/**
 * Whether to save the family to the account now. Never before the account copy has loaded (the version would be
 * unknown), never while the person chooses a copy or must sign in again, and never the same family that just failed:
 * a failed save waits for the next edit instead of retrying in a loop. Never while a save is in flight: it would carry
 * the old version, clash with that save and throw this edit away.
 */
export function shouldSave(p: { uid: string | null; status: SyncStatus; isSample: boolean; loaded: boolean; json: string; lastSaved: string; failedJson: string | null; saving: boolean }): boolean {
  if (!p.uid || !p.loaded || p.isSample || p.saving) return false;
  if (p.status === 'loading' || p.status === 'choose' || p.status === 'signed-out' || p.status === 'signin' || p.status === 'not_invited') return false;
  if (p.json === p.lastSaved) return false;
  if (p.status === 'error' && p.json === p.failedJson) return false;
  return true;
}

/** An ended sign-in is the person's to fix (sign in again); anything else is shown as an error. */
export const failureKind = (e: unknown): 'signin' | 'not_invited' | 'error' =>
  e instanceof SignInRequired ? 'signin' : e instanceof FamilyLoadError ? 'not_invited' : 'error';

export const sameFamily = (a: AppState, b: AppState) =>
  JSON.stringify([a.members, a.txns.length, a.securities.length]) === JSON.stringify([b.members, b.txns.length, b.securities.length]);

/**
 * What the person did in a family: everything but the daily snapshots and the moves merely recorded as shown, which
 * every device adds on its own. A status change (done, undone, a picked day) counts.
 */
const ownPart = (s: AppState) => JSON.stringify({ ...s, history: [], recommendations: s.recommendations.filter((r) => r.event !== 'shown') });

/**
 * The family as last saved from here, from its saved JSON. Parsed only: it was normalised before it was saved, and a
 * second `normalizeState` pass can reorder fields, which would read as a change made here (#183).
 */
export const savedCopy = (json: string | null): AppState | null => (json ? (JSON.parse(json) as AppState) : null);

/**
 * After another device saved first: take the account copy, unless taking it would lose work held only here. That is
 * when this device never loaded the account (version unknown) and holds a different real family, or when it changed
 * the family since its last successful save (`lastSaved`; an import, an answer) and the account copy doesn't already
 * hold the same (#183). With no saved copy to compare, a real family here counts as changed (#229). Then ask which
 * copy to keep.
 */
export function afterConflict(knownVersion: number | null, local: AppState, cloud: AppState, lastSaved: AppState | null): 'choose' | 'apply' {
  if (knownVersion == null) return hasRealData(local) && !sameFamily(local, cloud) ? 'choose' : 'apply';
  // No saved copy to compare (right after keeping this browser's copy): a real family here counts as changed (#229).
  const changedHere = lastSaved == null ? hasRealData(local) : ownPart(lastSaved) !== ownPart(local);
  return changedHere && ownPart(local) !== ownPart(cloud) ? 'choose' : 'apply';
}

/**
 * What signing out does. Not invited means nothing was ever saved to the account, so the browser copy is the only
 * copy and stays; otherwise the account holds the family and this browser lets go of it.
 */
export const signOutPlan = (status: SyncStatus): { clearLocal: boolean; message: string } =>
  status === 'not_invited'
    ? { clearLocal: false, message: 'Signed out. Your family is still in this browser.' }
    : { clearLocal: true, message: 'Signed out. This browser no longer holds your family; it is safe in your account.' };
