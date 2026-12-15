import { importOrReload } from './staleDeploy';
import { importMemberOf } from './plan';
import { lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LazyMotion, MotionConfig } from 'motion/react';
import { daysBetween, todayISO } from '../engine/dates';
import { computeFamily } from '../engine/family';
import { autoLink } from '../engine/links';
import { newShownRecords } from '../engine/records';
import { rulesFor } from '../engine/rules';
import type { AppState } from '../store';
import { initialFamily, loadLocal, localSaves } from '../storage/device';
import { supabase } from '../cloud';
import { AppCtx, useApp, type Ctx, type ToastAction } from './app-context';
import { loadFeatures } from './motion';
import { MarketWait, ScreenTransition, Toast, useFocusOnRoute, type ToastState } from './shell';
import { addSnapshot, loadMarket, oldPricesLine, showsOldPrices, snapshotOf, waitsForMarket, withFunds, withPrices, type Market } from './market';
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
  const [initial, setInitial] = useState<{ state: AppState; saves: ReturnType<typeof localSaves> } | null>(null);
  useEffect(() => {
    void Promise.all([loadLocal(), supabase.auth.getSession()])
      .then(([local, { data }]) => setInitial({ state: initialFamily(local, !!data.session), saves: localSaves(local.status) }));
  }, []);
  if (!initial) {
    return (
      <div className="shell"><main><p className="muted" role="status" style={{ marginTop: 48, textAlign: 'center' }}>Opening your family…</p></main></div>
    );
  }
  return (
    <LazyMotion features={loadFeatures} strict>
      <MotionConfig reducedMotion="user"><Main initial={initial.state} saves={initial.saves} /></MotionConfig>
    </LazyMotion>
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

function Main({ initial, saves }: { initial: AppState; saves: ReturnType<typeof localSaves> }) {
  const [state, setState] = useState<AppState>(initial);
  const [route, setRoute] = useState(readRoute);
  const [toastNow, setToast] = useState<ToastState | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const timer = useRef<number>();
  const asOf = todayISO();

  // While the saved copy could not be opened, nothing is saved over it until the person chooses to replace it (#181).
  const [localHeld, setLocalHeld] = useState(saves.held);
  useEffect(() => { void saves.save(state).then((ok) => { if (ok !== null) setSaveFailed(!ok); }); }, [state, saves, localHeld]);
  useEffect(() => {
    const on = () => { setRoute(readRoute()); window.scrollTo({ top: 0 }); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // A toast with an action stays 5 s, so there is time to reach it; a plain one 3.5 s.
  const toast = useCallback((msg: string, action?: ToastAction) => {
    setToast({ msg, action });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), action ? 5000 : 3500);
  }, []);
  const closeToast = useCallback(() => { window.clearTimeout(timer.current); setToast(null); }, []);
  useFocusOnRoute(route);
  const cloud = useCloud(state, setState, toast);
  const [market, setMarket] = useState<Market>({ latest: null, previous: null, funds: null });
  // Two moments (#142). `marketWaitOver`: the price files are in, or the 4 s limit passed; the screens show from then,
  // and a file that lands later re-prices them. `marketSettled`: every file has arrived or failed for good (loadMarket
  // never throws; a missing file is null). Until then a fund's category may be unknown, so nothing is recorded.
  const [marketWaitOver, setMarketWaitOver] = useState(false);
  const [marketSettled, setMarketSettled] = useState(false);
  useEffect(() => {
    void loadMarket(setMarket, () => setMarketSettled(true)).then((m) => { setMarket(m); setMarketWaitOver(true); });
  }, []);

  // The sample family keeps its own made-up prices; real families are re-priced at the latest close.
  const live = !state.isSample;
  const securities = useMemo(() => withFunds(state.securities, market.funds, state.taxTypeOverrides), [state.securities, market.funds, state.taxTypeOverrides]);
  const rules = useMemo(() => rulesFor(asOf), [asOf]);
  const fam = useMemo(
    () => computeFamily(live ? { ...state, securities: withPrices(securities, market.latest), funds: market.funds?.funds } : state, asOf, rules),
    [state, securities, asOf, market, live, rules],
  );
  const famPrev = useMemo(
    () => (live && market.previous ? computeFamily({ ...state, securities: withPrices(securities, market.previous), funds: market.funds?.funds }, asOf, rules) : null),
    [state, securities, asOf, market, live, rules],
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
  const days = daysBetween(asOf, rules.end);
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
  // A real family's figures and moves wait for today's prices: shown before, they would jump a moment later (#142).
  // The screen mounts only once they settle, so its figures arrive at rest: no changed cue, no reveal.
  const waiting = waitsForMarket(route, ctx.state, marketWaitOver);
  if (waiting) screen = <MarketWait />;
  // No latest close (a slow link past the limit, or a failure): Plan, a member and Simulate say their prices are old.
  const oldPrices = !waiting && showsOldPrices(route) && cloud.status !== 'not_invited' ? oldPricesLine(ctx.state, market) : null;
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
          {localHeld && (
            <div className="banner warn" role="alert">
              <span className="grow">The family saved in this browser could not be opened. To keep it safe, nothing you do here is saved until you choose. Reload the page to try again. To use a backup or start again, do that here, then replace the saved copy with it.</span>
              <button className="btn sm" type="button" onClick={() => { saves.release(); setLocalHeld(false); }}>Replace it with this family</button>
            </div>
          )}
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
          {oldPrices && <p className="note">{oldPrices}</p>}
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

