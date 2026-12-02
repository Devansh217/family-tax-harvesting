import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { m } from 'motion/react';
import { DUR, fade, useInstant } from './motion';

/**
 * A figure that says when it changes. On mount it just shows the text. When `value` changes while it is on screen,
 * the new digits fade in over 200 ms and one fern underline flashes once, and the app's one polite live region reads
 * `say` (a whole sentence, such as "Arjun's free room today: ₹40,000"), kept out of any heading the figure sits in.
 * It never counts or overshoots. Under reduced motion
 * the change is instant, and the sentence is still read.
 */
export function Figure({ value, children, say, className, style }: {
  value: number | string;
  children: ReactNode;
  say: string;
  className?: string;
  style?: CSSProperties;
}) {
  const still = useInstant();
  const last = useRef(value);
  const changes = useRef(0);
  if (last.current !== value) { last.current = value; changes.current += 1; }
  const changed = changes.current > 0;
  const n = changes.current;
  // Once per change, not per render: `say` is rebuilt every render.
  const sayNow = useRef(say);
  sayNow.current = say;
  useEffect(() => { if (n > 0) announce(sayNow.current); }, [n]);
  return (
    <span className={className} style={style}>
      <m.span
        key={n}
        className={changed && !still ? 'fig-cue' : undefined}
        initial={changed && !still ? { opacity: 0 } : false}
        animate={{ opacity: 1, transition: fade(DUR.cue, still) }}
      >
        {children}
      </m.span>
    </span>
  );
}

// Sentences from figures that changed in the same render, read together.
let pending: string[] = [];

/**
 * Reads a sentence through the app's live region (App.tsx). Figures that change together are read as one
 * message. The region is cleared first, so the same sentence is read again.
 */
export function announce(text: string): void {
  const el = document.getElementById('announcer');
  if (!el) return;
  pending.push(text);
  if (pending.length > 1) return;
  el.textContent = '';
  requestAnimationFrame(() => { el.textContent = pending.join('. '); pending = []; });
}
