import { useReducedMotion, type Transition } from 'motion/react';

// Every motion value lives here (docs/DESIGN.md, "Space, shape, motion"). Screens never write their own springs.

/** The house curve: one easing for every fade and fill. */
export const EASE = [0.16, 1, 0.3, 1] as const;

/** Durations in seconds. */
export const DUR = {
  tap: 0.1,
  out: 0.12, // a screen leaving
  in: 0.16, // a screen arriving
  cue: 0.2, // the figure-changed cross-fade
  toast: 0.2,
} as const;

/** Springs: snappy for rows and small things (about 250 ms), soft for a card opening into a page (300 to 350 ms). */
export const SPRING = {
  snappy: { type: 'spring', stiffness: 420, damping: 30 },
  soft: { type: 'spring', stiffness: 220, damping: 26 },
} as const satisfies Record<string, Transition>;

/** Loads the animation features chunk (LazyMotion `features`). */
export const loadFeatures = () => import('./motionFeatures').then((m) => m.default);

/**
 * True when the person asked for reduced motion. MotionConfig reducedMotion="user" only drops transform and layout
 * animations; opacity still fades, so every fade reads this and uses `instant` instead.
 */
export function useInstant(): boolean {
  return useReducedMotion() ?? false;
}

/** A transition that does nothing visible over no time. */
export const instant: Transition = { duration: 0 };

/** A fade on the house curve, or instant under reduced motion. */
export const fade = (duration: number, still: boolean, delay = 0): Transition => (still ? instant : { duration, ease: EASE, delay });

/** A short vibration where the device has one, never under reduced motion. */
export function buzz(ms = 10): void {
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  try { navigator.vibrate?.(ms); } catch { /* some browsers throw when vibration is blocked */ }
}
