import { isMarked, isPlacement, taxFreeGainOf, type Move } from '../engine/family';
import type { RecommendationRecord } from '../engine/records';
import type { Paise } from '../engine/types';

// The savings reveal (spec "When the reveal plays": the founder's new-moves rule, tied to an import). Nothing here is
// stored: a reload drops a pending reveal, which fails safe (the figure still shows at rest).
//
// 1. A successful import on this device (`importAndDetect`) sets an "import pending" marker.
// 2. The next run of App.tsx's 'shown' effect (only once prices have settled) consumes it. If the moves it records
//    for the first time include countable ones, their tax-free gain becomes the pending reveal; the import's
//    `detected_done` records become pending grains.
// 3. Plan plays them once and clears them. Moves first shown at any other time (a price move, a lot turning
//    long-term, a planned sale saved or deleted, a done arriving by sync) never reveal.

/** Gain a move adds to the Plan headline when it is first shown: open, not flagged, not `noRoom`, not placement. */
const countableGain = (m: Move): Paise => (isMarked(m) || m.noRoom || isPlacement(m) ? 0 : taxFreeGainOf(m));

/** The tax-free gain of the countable moves among `fresh`, or null when none adds any (loss and wait moves add none). */
export function revealGainOf(fresh: Move[]): Paise | null {
  const gain = fresh.reduce((a, m) => a + countableGain(m), 0);
  return gain > 0 ? gain : null;
}

export function createReveal() {
  // The number of records the family had when the import was added: records are append-only, so the ones after it
  // are the import's own.
  let importAt: number | null = null;
  let gain: Paise | null = null;
  let grains: string[] = [];
  let sampleShown = false;
  return {
    /** An import was added to a family that had `recordCount` records. */
    noteImport(recordCount: number): void {
      importAt = importAt == null ? recordCount : Math.min(importAt, recordCount);
    },
    /**
     * Called by the 'shown' effect each time it runs once prices have settled, with the moves it is recording for the
     * first time and the records as they stand (with the import in them). Consumes the import marker.
     */
    afterShown(fresh: Move[], records: RecommendationRecord[]): void {
      if (importAt == null) return;
      const since = importAt;
      importAt = null;
      const g = revealGainOf(fresh);
      if (g != null) gain = (gain ?? 0) + g;
      for (const r of records.slice(since)) if (r.event === 'detected_done' && !grains.includes(r.moveId)) grains.push(r.moveId);
    },
    /**
     * The reveal Plan should play now, without clearing it: the gain the new moves add, or 'sample' (the whole figure)
     * for the sample family's first Plan view in this load. Null when nothing is pending.
     */
    peek(isSample: boolean): Paise | 'sample' | null {
      if (isSample) return sampleShown ? null : 'sample';
      return gain;
    },
    /** Plan has started the reveal: it never plays again for these moves. */
    clear(isSample = false): void {
      if (isSample) sampleShown = true;
      else gain = null;
    },
    /** Move ids an import on this device found done, for one burst of grains. Empties the list. */
    takeGrains(): string[] {
      const out = grains;
      grains = [];
      return out;
    },
  };
}

export type Reveal = ReturnType<typeof createReveal>;

/** The app's one reveal state, for this load. */
export const reveal = createReveal();
