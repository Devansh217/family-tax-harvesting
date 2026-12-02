import { importOrReload } from './staleDeploy';
import { importMemberOf } from './plan';
import { forwardRef, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LazyMotion, MotionConfig, m, useIsPresent } from 'motion/react';
import { daysBetween, todayISO } from '../engine/dates';
import { computeFamily } from '../engine/family';
import { autoLink } from '../engine/links';
import { newShownRecords } from '../engine/records';
import { FY_2026_27 } from '../engine/rules';
import type { AppState } from '../store';
import { initialFamily, loadLocal, saveLocal } from '../storage/device';
import { supabase } from '../cloud';
import { AppCtx, useApp, type Ctx, type ToastAction } from './app-context';
import { DUR, fade, loadFeatures, Presence, useInstant } from './motion';
import { addSnapshot, loadMarket, snapshotOf, withFunds, withPrices, type Market } from './market';
import { Svg, Icon } from './parts';
import { Home } from './screens/Home';
import { MemberScreen } from './screens/Member';
import { Plan } from './screens/Plan';
import { isAdmin } from '../storage/admin';
import { viewedContext } from './viewing';
import { Setup } from './screens/Setup';
import { Family } from './screens/Family';
import { About, Footer } from './screens/About';
import { Account, ChooseCopy } from './screens/Account';
import { useCloud } from './useCloud';
import { reveal } from './reveal';

// Screens most visits never open load on first use: Admin (founder only), Import (statement readers), Simulate.
const Admin = lazy(importOrReload(() => import('./screens/Admin').then((m) => ({ default: m.Admin }))));
const Simulate = lazy(importOrReload(() => import('./screens/Simulate').then((m) => ({ default: m.Simulate }))));
const Import = lazy(importOrReload(() => import('./screens/Import').then((m) => ({ default: m.Import }))));

const TABS = [
  { route: 'home', label: 'Home', icon: Icon.home },
  { route: 'plan', label: 'Plan', icon: Icon.plan },
  { route: 'simulate', label: 'Simulate', icon: Icon.sim },
  { route: 'family', label: 'Family', icon: Icon.family },
  { route: 'import', label: 'Import', icon: Icon.upload },
];

const readRoute = () => (location.hash.replace(/^#/, '') || 'home');

/** Opens the family saved in this browser (it is encrypted, so this is asynchronous), then shows the app. */
export function App() {
  const [initial, setInitial] = useState<AppState | null>(null);
  useEffect(() => {
    void Promise.all([loadLocal(), supabase.auth.getSession()]).then(([local, { data }]) => setInitial(initialFamily(local, !!data.session)));
  }, []);
  if (!initial) {
    return (
      <div className="shell"><main><p className="muted" role="status" style={{ marginTop: 48, textAlign: 'center' }}>Opening your family…</p></main></div>
    );
  }
  return (
    <LazyMotion features={loadFeatures} strict>
      <MotionConfig reducedMotion="user"><Main initial={initial} /></MotionConfig>
    </LazyMotion>
  );
}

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
function ScreenTransition({ route, children }: { route: string; children: ReactNode }) {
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

/** After a route change (never on first load), moves focus to the new screen's h1 once it has rendered. */
function useFocusOnRoute(route: string) {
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

function Toast({ toast, onClose }: { toast: { msg: string; action?: ToastAction; id: number } | null; onClose: () => void }) {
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

function InviteOnly() {
  const { cloud } = useApp();
  return (
    <section className="sheet pad stack" style={{ maxWidth: 480, margin: '48px auto' }}>
      <h1>Invite-only beta</h1>
      <p>This beta is invite-only. Ask the person who invited you.</p>
      <div className="row"><button className="btn" type="button" onClick={() => void cloud.signOutAndClear()}>Sign out</button></div>
    </section>
  );
}

function Main({ initial }: { initial: AppState }) {
  const [state, setState] = useState<AppState>(initial);
  const [route, setRoute] = useState(readRoute);
  const [toastNow, setToast] = useState<{ msg: string; action?: ToastAction; id: number } | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const timer = useRef<number>();
  const asOf = todayISO();

  useEffect(() => { void saveLocal(state).then((ok) => setSaveFailed(!ok)); }, [state]);
  useEffect(() => {
    const on = () => { setRoute(readRoute()); window.scrollTo({ top: 0 }); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // A toast with an action stays 5 s, so there is time to reach it; a plain one 3.5 s.
  const toast = useCallback((msg: string, action?: ToastAction) => {
    setToast((t) => ({ msg, action, id: (t?.id ?? 0) + 1 }));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), action ? 5000 : 3500);
  }, []);
  const closeToast = useCallback(() => { window.clearTimeout(timer.current); setToast(null); }, []);
  useFocusOnRoute(route);
  const cloud = useCloud(state, setState, toast);
  const [market, setMarket] = useState<Market>({ latest: null, previous: null, funds: null });
  // Settled once funds.json has arrived or failed for good (loadMarket never throws; a failure gives nulls).
  const [marketSettled, setMarketSettled] = useState(false);
  useEffect(() => { void loadMarket().then((m) => { setMarket(m); setMarketSettled(true); }); }, []);

  // The sample family keeps its own made-up prices; real families are re-priced at the latest close.
  const live = !state.isSample;
  const securities = useMemo(() => withFunds(state.securities, market.funds, state.taxTypeOverrides), [state.securities, market.funds, state.taxTypeOverrides]);
  const fam = useMemo(
    () => computeFamily(live ? { ...state, securities: withPrices(securities, market.latest), funds: market.funds?.funds } : state, asOf, FY_2026_27),
    [state, securities, asOf, market, live],
  );
  const famPrev = useMemo(
    () => (live && market.previous ? computeFamily({ ...state, securities: withPrices(securities, market.previous), funds: market.funds?.funds }, asOf, FY_2026_27) : null),
    [state, securities, asOf, market, live],
  );

  // Record each move the first time it is shown (append-only), for real families only. Placement moves are recorded
  // by the Plan's placement section, so the solver runs only while the Plan is open. Not before the funds file has
  // settled: until then a fund's category (ELSS lock, direct twin) is unknown and the moves may be wrong.
  useEffect(() => {
    if (!live || !marketSettled) return;
    const fresh = newShownRecords(fam.moves, state.recommendations, new Date().toISOString());
    // The run right after an import decides whether Plan plays the savings reveal (reveal.ts).
    reveal.afterShown(fresh.map((r) => r.move), state.recommendations);
    if (fresh.length) setState((s) => ({ ...s, recommendations: [...s.recommendations, ...newShownRecords(fam.moves, s.recommendations, fresh[0]!.at)] }));
  }, [fam.moves, live, marketSettled, state.recommendations]);

  useEffect(() => {
    if (!live || !market.latest || state.members.length === 0) return;
    const snap = snapshotOf(fam, market.latest.date);
    const prev = state.history.find((h) => h.date === snap.date);
    if (prev && JSON.stringify(prev) === JSON.stringify(snap)) return;
    setState((s) => ({ ...s, history: addSnapshot(s.history, snap) }));
  }, [fam, market.latest, live, state.history, state.members.length]);

  const [viewed, setViewed] = useState<{ state: AppState; name: string } | null>(null);
  const [admin, setAdmin] = useState(false);
  useEffect(() => { if (cloud.session) void isAdmin().then(setAdmin); else { setAdmin(false); setViewed(null); } }, [cloud.session]);

  const own: Ctx = {
    state, fam, famPrev, market, marketSettled, cloud, asOf, toast, viewing: null,
    // Every change to the members re-runs auto-linking, so links follow "Relation to you" wherever members are edited.
    update: (fn) => setState((s) => { const n = fn(s); return n.members === s.members ? n : { ...n, members: autoLink(n.members) }; }),
    go: (r) => { location.hash = r; },
    indexOf: (id) => Math.max(0, state.members.findIndex((m) => m.id === id)),
    nameOf: (id) => state.members.find((m) => m.id === id)?.name ?? 'Unknown',
  };
  // While viewing another family, every screen shows theirs read-only; sync above keeps using the founder's own state.
  const ctx = viewed ? viewedContext(own, viewed.state, viewed.name) : own;

  const tab = route.startsWith('member-') ? 'home' : importMemberOf(route) ? 'import' : route;
  const days = daysBetween(asOf, FY_2026_27.end);
  let screen;
  if (route.startsWith('member-')) screen = <MemberScreen id={route.slice(7)} />;
  else if (route === 'plan') screen = <Plan />;
  else if (route === 'simulate') screen = <Simulate />;
  else if (route === 'setup') screen = <Setup />;
  else if (route === 'admin') screen = <Admin onView={(s, name) => { setViewed({ state: s, name }); location.hash = 'home'; }} />;
  else if (route === 'family') screen = <Family />;
  else if (route === 'import' || importMemberOf(route)) screen = <Import memberId={importMemberOf(route)} />;
  else if (route === 'about') screen = <About />;
  else if (route === 'account') screen = <Account />;
  else screen = <Home days={days} />;
  // Signed in but not on the beta list: nothing else loads. The Account page stays reachable (sign out, delete).
  if (cloud.status === 'not_invited' && route !== 'account') screen = <InviteOnly />;

  return (
    <AppCtx.Provider value={ctx}>
      <div className="shell">
        <header className="topbar">
          <div className="topbar-in">
            <a href="#home" className="brand" style={{ color: 'inherit', textDecoration: 'none' }}>
              <span className="brand-mark"><Svg size={18} stroke={2}>{Icon.wheat}</Svg></span>Harvesting
            </a>
            <nav className="topnav" aria-label="Main">
              {TABS.map((t) => (
                <a key={t.route} href={`#${t.route}`} aria-current={tab === t.route ? 'page' : undefined}>{t.label}</a>
              ))}
              {admin && <a href="#admin" aria-current={tab === 'admin' ? 'page' : undefined}>Admin</a>}
            </nav>
            <span className="spacer" />
            <a className="privacy-note" href="#about" style={{ textDecoration: 'none' }}><Svg size={14}>{Icon.lock}</Svg>{cloud.session ? 'Saved to your account' : 'Your files stay in this browser'}</a>
            <a className="btn sm" href="#account" aria-current={route === 'account' ? 'page' : undefined}>
              {cloud.session ? (cloud.profile?.first_name || 'Account') : 'Sign in'}
            </a>
          </div>
        </header>
        <main>
          {saveFailed && (
            <div className="banner warn" role="status">This browser is not saving data (private window or storage blocked). Changes will be lost when you close the tab.</div>
          )}
          {viewed && (
            <div className="banner warn" role="status">
              <span className="grow">Viewing {viewed.name}&rsquo;s family, read-only. Nothing you do here is saved.</span>
              <button className="btn sm" type="button" onClick={() => { setViewed(null); location.hash = 'admin'; }}>Close</button>
            </div>
          )}
          <ChooseCopy />
          <ScreenTransition route={route}>{screen}</ScreenTransition>
          <Footer />
        </main>
        <nav className="tabbar" aria-label="Main">
          {TABS.map((t) => (
            <a key={t.route} href={`#${t.route}`} aria-current={tab === t.route ? 'page' : undefined}>
              <Svg size={22} stroke={1.8}>{t.icon}</Svg>{t.label}
            </a>
          ))}
        </nav>
        <Toast toast={toastNow} onClose={closeToast} />
        {/* Figure.tsx reads figure changes here. */}
        <p id="announcer" className="sr-only" aria-live="polite" />
      </div>
    </AppCtx.Provider>
  );
}

