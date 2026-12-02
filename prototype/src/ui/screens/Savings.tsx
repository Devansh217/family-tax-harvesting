import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { m } from 'motion/react';
import { isMarked, taxFreeGainOf, type Move } from '../../engine/family';
import type { Paise } from '../../engine/types';
import { useApp } from '../app-context';
import { inr } from '../format';
import { announce, Figure } from '../Figure';
import { buzz, DUR, EASE, fade, SPRING, useInstant } from '../motion';
import { Avatar } from '../parts';
import { addsUp, approxIn, basketLevel, harvestDone, shareLine, type PlanView } from '../plan';
import { reveal } from '../reveal';

// The savings moment on the Plan (spec piece C): the headline sentence with the gains made tax-free, the basket that
// fills as moves are done, the one-time reveal after an import, "How it adds up" and the share line.

/** Reveal timings, in ms (spec "The reveal sequence"): about 2.5 s at most, and nothing waits on it. */
const REVEAL = { perMember: 150, adding: 1200, count: 1100, glow: 600 } as const;
const GRAINS = 7;

// Grains: one burst each time a countable gain move is ticked done on this device. The Plan's basket listens; a tick on
// Home (no basket) pours nothing anyone sees.
let pours = 0;
const pourWatchers = new Set<() => void>();
/** A move that fills the basket was just ticked done here. */
export function pourGrains(): void { pours += 1; pourWatchers.forEach((f) => f()); }
const watchPours = (f: () => void) => { pourWatchers.add(f); return () => { pourWatchers.delete(f); }; };
const usePours = () => useSyncExternalStore(watchPours, () => pours, () => 0);

/** True when ticking this move done adds to the basket: a gain made tax-free that counts. */
export const fillsBasket = (mv: Move) => !mv.noRoom && !isMarked(mv) && taxFreeGainOf(mv) > 0;

// Meters fill on first view only (rule 4); nothing is stored, so "first view" is per load.
let basketSeen = false;

const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t));

/**
 * Counts the digits from `from` to `to` over 1.1 s, writing straight into the element (no re-render per frame), and
 * lands exactly on `to`. Calls `done` once at the end, or at once when `run` is false.
 */
function useCountUp(el: React.RefObject<HTMLSpanElement>, from: Paise, to: Paise, run: boolean, done: () => void) {
  const doneNow = useRef(done);
  doneNow.current = done;
  useEffect(() => {
    if (!run) return;
    let frame = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / REVEAL.count);
      if (el.current) el.current.textContent = inr(k >= 1 ? to : Math.round(from + (to - from) * easeOutExpo(k)));
      if (k < 1) frame = requestAnimationFrame(step);
      else doneNow.current();
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [el, from, to, run]);
}

type Phase = 'adding' | 'counting' | 'rest';

/** The Plan's headline, basket, "How it adds up" and share line. `titleOf` names a move as its card does. */
export function SavingsHeadline({ v, titleOf }: { v: PlanView; titleOf: (mv: Move) => string }) {
  const { state, viewing } = useApp();
  const still = useInstant();
  const rows = addsUp(v);
  const finished = harvestDone(v);
  const figure = finished ? v.gainDone : v.gainTotal;
  const about = approxIn(rows, finished);
  const sentence = finished ? 'of gains made tax-free this season, estimated.' : 'of gains tax-free this season, estimated.';
  const kicker = finished ? 'Harvest done · all moves ticked' : 'This plan can make';
  const say = `${kicker}${about ? ' about' : ''} ${inr(figure)} ${sentence}`;

  // The reveal, once: pending after an import (reveal.ts), or the sample family's first Plan view in this load.
  // Read on mount and cleared in an effect, so a re-render never replays it. Never while viewing another family.
  const [pending] = useState(() => (viewing || v.gainTotal <= 0 ? null : reveal.peek(state.isSample)));
  useEffect(() => { if (pending != null) reveal.clear(state.isSample); }, [pending, state.isSample]);
  const from = pending === 'sample' ? 0 : pending == null ? figure : Math.max(0, figure - pending);
  const [phase, setPhase] = useState<Phase>(() => (pending == null || still || from === figure ? 'rest' : state.members.length > 1 ? 'adding' : 'counting'));
  const [glow, setGlow] = useState(false);
  const digits = useRef<HTMLSpanElement>(null);
  const land = () => { setPhase('rest'); setGlow(true); buzz(); announce(say); };
  useCountUp(digits, from, figure, phase === 'counting', land);
  const adding = Math.min(REVEAL.adding, state.members.length * REVEAL.perMember);
  useEffect(() => {
    if (phase !== 'adding') return;
    const t = window.setTimeout(() => setPhase('counting'), adding + REVEAL.perMember);
    return () => window.clearTimeout(t);
  }, [phase, adding]);
  useEffect(() => {
    if (!glow) return;
    const t = window.setTimeout(() => setGlow(false), REVEAL.glow);
    return () => window.clearTimeout(t);
  }, [glow]);
  // Tap to skip: straight to the figure at rest.
  const skip = () => { if (phase !== 'rest') { setPhase('rest'); announce(say); } };

  const [open, setOpen] = useState(false);
  const sheetId = useId();

  if (v.gainTotal <= 0) return <ZeroState v={v} />;

  return (
    <section className="hero savings" aria-label="Gains made tax-free" onClick={skip}>
      {phase === 'adding' && (
        <p className="small muted adding" aria-hidden="true">
          Adding up the family&rsquo;s lots&hellip;
          {state.members.map((mb, i) => (
            <m.span key={mb.id} className="chip room" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: fade(DUR.in, still, (i * Math.min(REVEAL.perMember, adding / state.members.length)) / 1000) }}>
              {mb.name}
            </m.span>
          ))}
        </p>
      )}
      <p className="hero-line">
        {kicker}{about ? ' about' : ''}{' '}
        <button type="button" className={`savings-figure${glow ? ' glow' : ''}`} aria-label={`${inr(figure)}: how it adds up`} aria-expanded={open} aria-controls={sheetId} onClick={() => setOpen((o) => !o)}>
          {phase === 'rest'
            ? <Figure className="hero-figure" value={figure} say={say}>{inr(figure)}</Figure>
            : <><span className="hero-figure" aria-hidden="true" ref={digits}>{inr(from)}</span><span className="sr-only">{inr(figure)}</span></>}
        </button>
        {' '}{sentence}
      </p>
      <Basket v={v} />
      <p className="small muted">
        {finished ? `${v.doneCount} of ${v.doneCount} moves done.` : <><strong className="fig good">{inr(v.gainDone)}</strong> made tax-free so far · {v.doneCount} of {v.liveCount} moves done</>}
      </p>
      {finished && v.done.filter((d) => !d.counted && d.reason).map((d) => (
        <p key={d.move.id} className="tiny" style={{ color: 'var(--time)' }}>{titleOf(d.move)}: not counted, because {d.reason}.</p>
      ))}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn ghost sm" aria-expanded={open} aria-controls={sheetId} onClick={() => setOpen((o) => !o)}>How it adds up</button>
        <ShareLine v={v} />
      </div>
      <AddsUp id={sheetId} open={open} rows={rows} total={v.gainTotal} titleOf={titleOf} />
    </section>
  );
}

/** No gains to make tax-free: no figure, basket or share line. Says so when flagged moves are the reason. */
function ZeroState({ v }: { v: PlanView }) {
  const flagged = addsUp(v).filter((r) => !r.counted && !r.done).length;
  if (flagged === 0) return null;
  return <p className="small" style={{ color: 'var(--time)' }}>{flagged === 1 ? '1 move is' : `${flagged} moves are`} left out until their data is fresh: see each move.</p>;
}

/**
 * The basket: a pale fern "possible" layer and a fern "done" layer at gainDone / gainTotal. Fills from empty on the
 * house curve on the first Plan view in this load; after that it follows the level on the soft spring. Grains fall
 * into it for a tick here, or once for a done an import found this session.
 */
function Basket({ v }: { v: PlanView }) {
  const still = useInstant();
  const level = basketLevel(v);
  const [first] = useState(() => !basketSeen);
  useEffect(() => { basketSeen = true; }, []);
  // Bursts: from a tick (after this Plan opened), or once for dones an import found.
  const poured = usePours();
  const [base] = useState(poured);
  const [found, setFound] = useState(0);
  useEffect(() => {
    const ids = reveal.takeGrains();
    if (ids.some((id) => v.done.some((d) => d.move.id === id && d.counted && taxFreeGainOf(d.move) > 0))) setFound(1);
    // Once, on open: later records arrive with the next import's own grains.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const burst = poured - base + found;
  return (
    <div className="basket" role="img" aria-label={`${inr(v.gainDone)} of ${inr(v.gainTotal)} made tax-free so far`}>
      <m.span
        className="basket-done"
        initial={first && !still ? { width: '0%' } : false}
        animate={{ width: `${level * 100}%`, transition: still ? fade(0, true) : first ? { duration: 0.45, ease: EASE } : SPRING.soft }}
      />
      {burst > 0 && !still && <Grains key={burst} />}
    </div>
  );
}

/** Seven fern grains falling into the basket: at most an 80° turn, under 700 ms, once. */
function Grains() {
  const items: ReactNode[] = [];
  for (let i = 0; i < GRAINS; i++) {
    const x = 12 + i * 12; // spread across the left of the basket, where the fill is
    const turn = ((i % 2 ? 1 : -1) * (20 + ((i * 23) % 60)));
    items.push(<i key={i} style={{ left: `${x}%`, animationDelay: `${i * 30}ms`, ['--turn' as string]: `${turn}deg` }} />);
  }
  return <span className="grains" aria-hidden="true">{items}</span>;
}

/** "How it adds up": one row per move with a tax-free gain, summing to the figure; flagged moves struck through. */
function AddsUp({ id, open, rows, total, titleOf }: { id: string; open: boolean; rows: ReturnType<typeof addsUp>; total: Paise; titleOf: (mv: Move) => string }) {
  const { state, indexOf } = useApp();
  if (!open) return <div id={id} hidden />;
  return (
    <div id={id} className="sheet adds-up">
      {rows.map((r) => {
        const who = state.members.find((mb) => mb.id === ('fromId' in r.move ? r.move.toId : r.move.memberId));
        return (
          <div key={r.move.id} className={`li${r.counted ? '' : ' not-counted'}`}>
            {who && <Avatar member={who} index={indexOf(who.id)} size="sm" />}
            <span className="grow stack" style={{ gap: 2 }}>
              <span className="small">{titleOf(r.move)}</span>
              {r.done && r.counted && <span className="tiny muted">Done</span>}
              {!r.counted && <span className="tiny" style={{ color: 'var(--time)' }}>Not counted{r.reason ? `: ${r.reason}` : ''}</span>}
            </span>
            <span className={`fig small${r.counted ? '' : ' muted'}`}>{inr(r.gain)}</span>
          </div>
        );
      })}
      <div className="li"><span className="grow small" style={{ fontWeight: 600 }}>Gains that can be made tax-free, estimated</span><span className="fig small good">{inr(total)}</span></div>
    </div>
  );
}

/** "Copy this to share": one plain line, nothing else leaves the device. Hidden for the sample and while viewing. */
function ShareLine({ v }: { v: PlanView }) {
  const { state, viewing, toast } = useApp();
  const [shown, setShown] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (shown) field.current?.select(); }, [shown]);
  const line = shareLine(v);
  if (!line || state.isSample || viewing) return null;
  const copy = () => {
    const fail = () => setShown(true);
    try {
      if (!navigator.clipboard?.writeText) { fail(); return; }
      navigator.clipboard.writeText(line).then(() => toast('Copied. Paste it wherever you like.'), fail);
    } catch { fail(); }
  };
  return (
    <>
      <button type="button" className="btn ghost sm" onClick={copy}>Copy this to share</button>
      {shown && (
        <label className="tiny stack" style={{ gap: 4, width: '100%' }}>
          Copy it from here
          <input ref={field} readOnly value={line} onFocus={(e) => e.currentTarget.select()} />
        </label>
      )}
    </>
  );
}
