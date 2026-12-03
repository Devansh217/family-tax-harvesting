import { forwardRef, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { m, useIsPresent } from 'motion/react';
import type { ToastAction } from './app-context';
import { DUR, fade, Presence, useInstant } from './motion';

// The app shell around the routed screens: the screen transition, the lazy-screen fallback, focus on a route change
// and the toast. Moved out of App.tsx (#122).

/** "Loading…" for a lazy screen, shown only after 200 ms so a fast load never flashes it. */
function DelayedFallback() {
  const [shown, setShown] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setShown(true), 200); return () => window.clearTimeout(t); }, []);
  return <p className="muted" role="status" style={{ marginTop: 48, textAlign: 'center' }}>{shown ? 'Loading…' : ''}</p>;
}

/**
 * The routed screen. popLayout: the old screen fades out over 120 ms while the new one fades in over 160 ms and
 * rises 8 px; nothing waits on the old one leaving. Suspense sits inside, so a lazy screen fades in once loaded.
 */
export function ScreenTransition({ route, children }: { route: string; children: ReactNode }) {
  const still = useInstant();
  return (
    <div className="screens">
      <Presence mode="popLayout" initial={false}>
        <Screen key={route} route={route} still={still}>{children}</Screen>
      </Presence>
    </div>
  );
}

/**
 * One routed screen. While it fades out it is inert and hidden from screen readers, so a tap or a screen reader never
 * lands on the old screen's buttons (switching members on Import showed two "Nothing to import" buttons, #124).
 */
const Screen = forwardRef<HTMLDivElement, { route: string; still: boolean; children: ReactNode }>(function Screen(
  { route, still, children },
  ref,
) {
  // popLayout measures the leaving screen through this ref, so it must reach the m.div.
  const leaving = !useIsPresent();
  return (
    <m.div
      ref={ref}
      data-screen={route}
      // React 18 drops a boolean `inert`; an empty string sets the attribute.
      {...(leaving ? { inert: '', 'aria-hidden': true } : {})}
      initial={still ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0, transition: fade(DUR.in, still) }}
      exit={{ opacity: 0, transition: fade(DUR.out, still) }}
    >
      <Suspense fallback={<DelayedFallback />}>{children}</Suspense>
    </m.div>
  );
});

/**
 * Stands in for a screen while today's prices load (#142): the shape of a headline and a few cards, with no figures,
 * no moves and no spinner. It never moves, so the real screen simply takes its place.
 */
export function MarketWait() {
  // The live region starts empty and is filled after mount, so screen readers announce it.
  const [said, setSaid] = useState('');
  useEffect(() => { setSaid('Getting the latest closing prices'); }, []);
  return (
    <div className="stack market-wait">
      <h1 className="sr-only">Getting the latest closing prices</h1>
      <span className="sr-only" role="status">{said}</span>
      <p className="muted small" aria-hidden="true">Getting the latest closing prices&hellip;</p>
      <div className="hero" aria-hidden="true">
        <span className="wait-bar" style={{ width: '40%' }} />
        <span className="wait-bar tall" style={{ width: '65%' }} />
        <span className="wait-bar" style={{ width: '80%' }} />
      </div>
      <div className="sheet" aria-hidden="true">
        {[70, 55, 62].map((w) => (
          <div key={w} className="li"><span className="wait-bar" style={{ width: `${w}%` }} /></div>
        ))}
      </div>
    </div>
  );
}

/** After a route change (never on first load), moves focus to the new screen's h1 once it has rendered. */
export function useFocusOnRoute(route: string) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    let frame = 0;
    const until = performance.now() + 3000; // a lazy screen may take a moment to load
    const find = () => {
      const h1 = document.querySelector<HTMLElement>(`[data-screen="${CSS.escape(route)}"] h1`);
      if (h1) {
        if (!h1.hasAttribute('tabindex')) h1.setAttribute('tabindex', '-1');
        h1.focus({ preventScroll: true });
      } else if (performance.now() < until) frame = requestAnimationFrame(find);
    };
    frame = requestAnimationFrame(find);
    return () => cancelAnimationFrame(frame);
  }, [route]);
}

/** What the toast shows: one line and at most one action. */
export interface ToastState { msg: string; action?: ToastAction }

/** The one toast. A new message replaces the one showing. */
export function Toast({ toast, onClose }: { toast: ToastState | null; onClose: () => void }) {
  const still = useInstant();
  return (
    <Presence>
      {toast && (
        // One element for every toast: a new one replaces the text in place, so two never show at once.
        <m.div
          key="toast"
          className="toast"
          role="status"
          initial={still ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0, transition: fade(DUR.toast, still) }}
          exit={{ opacity: 0, y: still ? 0 : 8, transition: fade(DUR.toast, still) }}
        >
          <span>{toast.msg}</span>
          {toast.action && (
            <button className="toast-action" type="button" onClick={() => { toast.action!.run(); onClose(); }}>{toast.action.label}</button>
          )}
        </m.div>
      )}
    </Presence>
  );
}
