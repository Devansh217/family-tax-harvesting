import { useLayoutEffect, useRef, useState } from 'react';
import { EASE } from './motion';

// The Home person card opening into the Member page: the avatar flies from where it was tapped to the page header,
// and the page's sections rise in after it. A shared layoutId cannot do this: the route change scrolls the window to
// the top, so a card tapped below the fold would fly in from off screen. Here both ends are measured against the
// viewport (FLIP), so it starts exactly where the finger was.

let origin: { id: string; rect: DOMRect; at: number } | null = null;

/** Called when a member card is tapped: where its avatar is on screen now. */
export function rememberOrigin(id: string, avatar: Element | null): void {
  origin = avatar ? { id, rect: avatar.getBoundingClientRect(), at: performance.now() } : null;
}

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The soft spring (220/26, close to critical) as a WAAPI timing: about 340 ms on the house curve, no overshoot. */
const SOFT = { duration: 340, easing: `cubic-bezier(${EASE.join(',')})` };

/**
 * For the Member page header: a ref for its avatar, and whether this visit came from a card (so the sections stagger
 * in). Plays once, only when the tap was under a second ago and motion is allowed.
 */
export function useExpandFrom(id: string) {
  const ref = useRef<HTMLSpanElement>(null);
  const [expanding] = useState(() => origin?.id === id && performance.now() - origin.at < 1000 && !reduced());
  useLayoutEffect(() => {
    const from = origin;
    origin = null;
    const el = ref.current;
    if (!expanding || !from || !el || typeof el.animate !== 'function') return;
    const to = el.getBoundingClientRect();
    if (!to.width) return;
    const dx = from.rect.left - to.left, dy = from.rect.top - to.top, s = from.rect.width / to.width;
    el.animate([{ transformOrigin: '0 0', transform: `translate(${dx}px, ${dy}px) scale(${s})` }, { transformOrigin: '0 0', transform: 'none' }], SOFT);
  }, [expanding]);
  return { ref, expanding };
}
