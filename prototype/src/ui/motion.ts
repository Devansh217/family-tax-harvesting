import { createElement, Fragment, useSyncExternalStore, type ReactNode } from 'react';
import { AnimatePresence, type AnimatePresenceProps, type Transition } from 'motion/react';
import { importOrReload } from './staleDeploy';

// Every motion value lives here (docs/DESIGN.md, "Space, shape, motion"). Screens never write their own springs.

/** The house curve: one easing for every fade and fill. */
export const EASE = [0.16, 1, 0.3, 1] as const;

/** Durations in seconds. */
export const DUR = {
  tap: 0.1,
  expand: 0.34, // Home card to Member header, the soft spring as a timed curve
  out: 0.12, // a screen leaving
  in: 0.16, // a screen arriving
  cue: 0.2, // the figure-changed cross-fade
  toast: 0.2,
  card: 0.22, // a file's card arriving on Import
  tick: 0.28, // the fern tick popping in (0.6 → 1.1 → 1)
  draw: 0.25, // the tick's stroke drawing
  step: 0.06, // between "Where's the file?" steps revealed one by one
} as const;

/** Springs: snappy for rows and small things (about 250 ms), soft for a card opening into a page (300 to 350 ms). */
export const SPRING = {
  snappy: { type: 'spring', stiffness: 420, damping: 30 },
  soft: { type: 'spring', stiffness: 220, damping: 26 },
} as const satisfies Record<string, Transition>;

// Set when the animation features chunk could not load even after the one stale-deploy reload.
let featuresFailed = false;
const failWatchers = new Set<() => void>();

/**
 * Loads the animation features chunk (LazyMotion `features`). A stale build reloads once, as the screens do. If the
 * chunk still can't load, motion is off for this visit: without it every `m` element would stay at its `initial`
 * state (invisible) and no exit would finish.
 */
export const loadFeatures = () => importOrReload(() => import('./motionFeatures'))()
  .then((mod) => mod.default)
  .catch(() => {
    featuresFailed = true;
    failWatchers.forEach((f) => f());
    return new Promise<never>(() => {});
  });

const watchFailure = (onChange: () => void) => { failWatchers.add(onChange); return () => { failWatchers.delete(onChange); }; };

const REDUCE = '(prefers-reduced-motion: reduce)';

/** True when the person asked for reduced motion: the one check every piece of motion reads. */
export const prefersReducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia(REDUCE).matches;

const watchReduced = (onChange: () => void) => {
  if (typeof matchMedia !== 'function') return () => {};
  const q = matchMedia(REDUCE);
  q.addEventListener('change', onChange);
  return () => q.removeEventListener('change', onChange);
};

const motionOff = () => prefersReducedMotion() || featuresFailed;
const watchMotionOff = (onChange: () => void) => {
  const a = watchReduced(onChange);
  const b = watchFailure(onChange);
  return () => { a(); b(); };
};

/**
 * True under reduced motion, or when the animation code could not load; kept current while mounted. Every `m`
 * element then starts at its final state (`initial={still ? false : ...}`) and every fade is `instant`.
 */
export function useInstant(): boolean {
  return useSyncExternalStore(watchMotionOff, motionOff, () => false);
}

/** AnimatePresence, or its children as they are when the animation code could not load (no exit would finish). */
export function Presence(props: AnimatePresenceProps & { children: ReactNode }) {
  const failed = useSyncExternalStore(watchFailure, () => featuresFailed, () => false);
  return failed ? createElement(Fragment, null, props.children) : createElement(AnimatePresence, props);
}

/** A transition that does nothing visible over no time. */
export const instant: Transition = { duration: 0 };

/** A fade on the house curve, or instant under reduced motion. */
export const fade = (duration: number, still: boolean, delay = 0): Transition => (still ? instant : { duration, ease: EASE, delay });

/** A short vibration where the device has one, never under reduced motion. */
export function buzz(ms = 10): void {
  if (prefersReducedMotion()) return;
  try { navigator.vibrate?.(ms); } catch { /* some browsers throw when vibration is blocked */ }
}
