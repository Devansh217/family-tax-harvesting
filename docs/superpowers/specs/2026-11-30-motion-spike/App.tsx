import { useEffect, useRef, useState } from 'react';
import {
  AnimatePresence, LayoutGroup, MotionConfig, animate, motion, useAnimate, useMotionValue, useTransform,
  type PanInfo,
} from 'motion/react';

/* Throwaway spike: how the Motion library could make importing and the payoff moment feel.
   Every number here is made up. */

const spring = { type: 'spring', stiffness: 420, damping: 30 } as const;
const soft = { type: 'spring', stiffness: 220, damping: 26 } as const;
const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
const buzz = (ms = 12) => { try { navigator.vibrate?.(ms); } catch { /* no haptics */ } };

type Step = 'family' | 'grab' | 'upload' | 'tally' | 'payoff';

export function App() {
  const [step, setStep] = useState<Step>(() => (location.hash === '#payoff' ? 'payoff' : 'family'));
  const [run, setRun] = useState(0);
  const [members, setMembers] = useState<string[]>(() => (location.hash === '#payoff' ? ['You', 'Mom', 'Dad', 'Family HUF'] : ['You']));
  const restart = () => { setStep('family'); setMembers(['You']); setRun((r) => r + 1); };
  const order: Step[] = ['family', 'grab', 'upload', 'tally', 'payoff'];
  return (
    <MotionConfig reducedMotion="user">
      <div className="phone">
        <header className="bar">
          <span className="brand"><span className="mark"><Wheat /></span>Harvesting</span>
          <div className="dots" aria-hidden>
            {order.map((s, i) => (
              <span key={s} className="dot">
                <motion.span className="dot-fill" style={{ originX: 0 }} initial={false}
                  animate={{ scaleX: order.indexOf(step) >= i ? 1 : 0 }} transition={{ ...spring, delay: 0.15 }} />

              </span>
            ))}
          </div>
          <button className="ghost" onClick={restart}>Replay</button>
        </header>
        <AnimatePresence mode="wait" initial={false}>
          <motion.main
            key={step + run}
            initial={{ opacity: 0, x: 40, filter: 'blur(4px)' }}
            animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, x: -40, filter: 'blur(4px)' }}
            transition={soft}
          >
            {step === 'family' && <Family members={members} setMembers={setMembers} onNext={() => setStep('grab')} />}
            {step === 'grab' && <Grab onNext={() => setStep('upload')} />}
            {step === 'upload' && <Upload members={members} onNext={() => setStep('tally')} />}
            {step === 'tally' && <Tally members={members} onDone={() => setStep('payoff')} />}
            {step === 'payoff' && <Payoff members={members} onReplay={restart} />}
          </motion.main>
        </AnimatePresence>
        <p className="fine">Demo numbers. Estimates, not advice.</p>
      </div>
    </MotionConfig>
  );
}

/* ---------- Beat 0: start with you, add the family ---------- */

const ROOM = 125000; // tax-free long-term gains per person (and per HUF) each year
const SUGGEST = ['Spouse', 'Mom', 'Dad', 'Sibling', 'Family HUF'];

function Family({ members, setMembers, onNext }: { members: string[]; setMembers: (f: (m: string[]) => string[]) => void; onNext: () => void }) {
  const room = useMotionValue(members.length * ROOM);
  const roomText = useTransform(room, (v) => '₹' + (v / 100000).toFixed(2).replace(/\.?0+$/, '') + ' lakh');
  useEffect(() => { const c = animate(room, members.length * ROOM, { type: 'spring', duration: 0.6, bounce: 0.35 }); return () => c.stop(); }, [members.length, room]);
  const add = (m: string) => { setMembers((xs) => (xs.includes(m) ? xs : [...xs, m])); buzz(10); };
  const remove = (m: string) => setMembers((xs) => xs.filter((x) => x !== m));
  const others = members.length - 1;
  return (
    <section className="stack">
      <Kicker>Step 1 of 3 · Your family account</Kicker>
      <h1>Start with you, then add your family</h1>
      <p className="muted">Each person, and a family HUF, can take up to ₹1.25 lakh of long-term gains tax-free every year. Everyone you add brings their own room.</p>
      <div className="room-card">
        <span className="kicker">Tax-free room for the family</span>
        <motion.span className="room-num">{roomText}</motion.span>
        <div className="room-bar">
          {members.map((m) => (
            <motion.span key={m} layout className="room-seg" initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} exit={{ scaleX: 0 }} transition={spring} />
          ))}
        </div>
        <span className="small muted">{members.length} {members.length === 1 ? 'member' : 'members'} × ₹1.25 lakh a year</span>
      </div>
      <LayoutGroup id="family">
        <ul className="people">
          <AnimatePresence initial={false}>
            {members.map((m) => (
              <motion.li key={m} layout layoutId={'p-' + m} className="person" transition={spring}
                exit={{ opacity: 0, scale: 0.8, transition: { duration: 0.15 } }}>
                <span className="avatar">{m === 'You' ? '★' : m[0]}</span>
                <span className="fig">{m}</span>
                {m === 'You'
                  ? <span className="small muted push">That&rsquo;s you</span>
                  : <button className="x push" aria-label={'Remove ' + m} onClick={() => remove(m)}>×</button>}
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
        <div className="stack-sm">
          <span className="small muted">Who else is in the family?</span>
          <div className="chips">
            {SUGGEST.filter((m) => !members.includes(m)).map((m) => (
              <motion.button key={m} layoutId={'p-' + m} className="chip" onClick={() => add(m)} whileTap={{ scale: 0.92 }} transition={spring}>
                + {m}
              </motion.button>
            ))}
          </div>
        </div>
      </LayoutGroup>
      <AnimatePresence mode="wait" initial={false}>
        {others === 0 ? (
          <motion.p key="hint" className="tip" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>Add at least one person to see what the family saves together.</motion.p>
        ) : (
          <motion.div key="go" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={soft}>
            <Cta onClick={onNext}>Continue with {members.length} members</Cta>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

/* ---------- Beat 1: what to grab ---------- */

const BROKERS = {
  Zerodha: ['Open Console', 'Reports → Tradebook', 'Pick this FY and last FY', 'Download as CSV'],
  'Angel One': ['Open the Angel One app', 'Reports → Trade history', 'Choose 2 years', 'Email it to yourself'],
  CAMS: ['Go to camsonline.com', 'Mailback → CAS', 'Detailed, since inception', 'Set a password you remember'],
} as const;
type Broker = keyof typeof BROKERS;

function Grab({ onNext }: { onNext: () => void }) {
  const [b, setB] = useState<Broker>('Zerodha');
  return (
    <section className="stack">
      <Kicker>Step 2 of 3</Kicker>
      <h1>Get your family&rsquo;s statements</h1>
      <p className="muted">Everyone&rsquo;s shares and funds go into one family account. Pick a broker to see where its file is.</p>
      <LayoutGroup id="brokers">
        <div className="seg" role="tablist">
          {(Object.keys(BROKERS) as Broker[]).map((k) => (
            <button key={k} role="tab" aria-selected={b === k} onClick={() => { setB(k); buzz(6); }}>
              {b === k && <motion.span layoutId="segpill" className="seg-pill" transition={spring} />}
              <span className="seg-label">{k}</span>
            </button>
          ))}
        </div>
      </LayoutGroup>
      <motion.ol key={b} className="steps" initial="hide" animate="show" variants={{ show: { transition: { staggerChildren: 0.06 } } }}>
        {BROKERS[b].map((t, i) => (
          <motion.li key={t} variants={{ hide: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0, transition: soft } }}>
            <span className="num-badge">{i + 1}</span>{t}
          </motion.li>
        ))}
      </motion.ol>
      <div className="tip"><span>🔒</span> Files stay on this phone. We read them here and never upload them.</div>
      <Cta onClick={onNext}>I have the files</Cta>
    </section>
  );
}

/* ---------- Beat 2: upload, with a clear "got it" per file ---------- */

type FileState = { id: number; name: string; found: string; who: string; status: 'reading' | 'done' };
const DEMO_FILES = [
  { name: 'tradebook-FY25.csv', found: '42 trades · 11 holdings' },
  { name: 'tradebook-FY24.csv', found: '67 trades · older buys found' },
  { name: 'CAS-statement.pdf', found: '6 funds · 3 years of history' },
];

function Upload({ members, onNext }: { members: string[]; onNext: () => void }) {
  const [files, setFiles] = useState<FileState[]>([]);
  const [over, setOver] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const drop = () => {
    if (files.length) return;
    DEMO_FILES.forEach((f, i) => {
      timers.current.push(window.setTimeout(() => {
        setFiles((xs) => [...xs, { ...f, who: members[i % members.length], id: i, status: 'reading' }]);
        timers.current.push(window.setTimeout(() => {
          setFiles((xs) => xs.map((x) => (x.id === i ? { ...x, status: 'done' } : x)));
          buzz(14);
        }, 1100));
      }, i * 450));
    });
  };
  const done = files.length === DEMO_FILES.length && files.every((f) => f.status === 'done');
  return (
    <section className="stack">
      <Kicker>Step 3 of 3</Kicker>
      <h1>Add your family&rsquo;s files</h1>
      <p className="muted">Everyone&rsquo;s tradebooks, CAS statements and holdings, all at once. We work out whose is whose.</p>
      <motion.button
        className={`drop ${over ? 'over' : ''}`}
        onClick={drop}
        onHoverStart={() => setOver(true)} onHoverEnd={() => setOver(false)}
        whileTap={{ scale: 0.97 }}
        animate={files.length ? { height: 72 } : { height: 150 }}
        transition={soft}
      >
        <motion.span animate={{ y: over ? -4 : 0 }} transition={spring} className="drop-icon">⬇</motion.span>
        <span className="fig">{files.length ? 'Add more files' : 'Tap to drop 3 demo files'}</span>
      </motion.button>
      <ul className="files">
        <AnimatePresence>
          {files.map((f) => <FileCard key={f.id} f={f} />)}
        </AnimatePresence>
      </ul>
      <AnimatePresence>
        {done && (
          <motion.div className="stack" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ ...soft, delay: 0.25 }}>
            <div className="toast"><span>✅</span><span><b>All 3 files read.</b> That&rsquo;s everything we need.</span></div>
            <Cta onClick={onNext}>See what the family saves</Cta>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

function FileCard({ f }: { f: FileState }) {
  const done = f.status === 'done';
  return (
    <motion.li
      layout
      className={`file ${done ? 'is-done' : ''}`}
      initial={{ opacity: 0, y: -28, scale: 0.92, rotate: -2 }}
      animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }}
      exit={{ opacity: 0, scale: 0.9 }}
      transition={spring}
    >
      <div className="file-icon">
        <AnimatePresence mode="wait" initial={false}>
          {done ? (
            <motion.svg key="tick" viewBox="0 0 24 24" width="22" height="22" initial={{ scale: 0 }} animate={{ scale: [0, 1.3, 1] }} transition={{ duration: 0.45 }}>
              <motion.path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"
                initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.35, delay: 0.08 }} />
            </motion.svg>
          ) : (
            <motion.span key="doc" exit={{ scale: 0, rotate: 90 }}>📄</motion.span>
          )}
        </AnimatePresence>
      </div>
      <div className="file-body">
        <div className="row-between">
          <span className="fig name">{f.name}</span>
          <motion.span className={`who ${done ? 'on' : ''}`} layout>{f.who}</motion.span>
        </div>
        <AnimatePresence mode="wait" initial={false}>
          {done ? (
            <motion.span key="found" className="found" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>Read ✓ {f.found}</motion.span>
          ) : (
            <motion.div key="bar" className="bar-track" exit={{ opacity: 0 }}>
              <motion.span className="bar-fill" initial={{ width: '0%' }} animate={{ width: '100%' }} transition={{ duration: 1.05, ease: [0.3, 0, 0.2, 1] }} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.li>
  );
}

/* ---------- Beat 3: anticipation ---------- */

function Tally({ members, onDone }: { members: string[]; onDone: () => void }) {
  const MEMBERS = members.map((name) => ({ name, note: 'room ₹1.25 lakh' }));
  const [n, setN] = useState(0);
  useEffect(() => {
    const ts = MEMBERS.map((_, i) => window.setTimeout(() => { setN(i + 1); buzz(6); }, 350 + i * 420));
    ts.push(window.setTimeout(onDone, 350 + MEMBERS.length * 420 + 500));
    return () => ts.forEach(clearTimeout);
  }, [onDone, MEMBERS.length]);
  return (
    <section className="stack center">
      <motion.div className="sprout" animate={{ rotate: [0, -8, 8, -4, 0], scale: [1, 1.08, 1] }} transition={{ duration: 1.4, repeat: Infinity }}>
        <Wheat size={44} />
      </motion.div>
      <h1>Adding up the family&rsquo;s lots…</h1>
      <ul className="members">
        {MEMBERS.map((m, i) => (
          <motion.li key={m.name} initial={{ opacity: 0.35 }} animate={{ opacity: i < n ? 1 : 0.35 }}>
            <motion.span className="m-tick" animate={i < n ? { scale: [0.6, 1.25, 1], backgroundColor: '#4A7C59' } : { scale: 0.6 }}>✓</motion.span>
            <span className="fig">{m.name}</span><span className="muted small">{m.note}</span>
          </motion.li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- Beat 4: the payoff ---------- */

const TOTAL = 18400;
const MOVES = [
  { id: 'a', title: 'Sell and buy back HDFC Bank', who: 'Mom', save: 7800 },
  { id: 'b', title: 'Gift Infosys units to the HUF', who: 'Dad → HUF', save: 6200 },
  { id: 'c', title: 'Switch to the direct plan', who: 'Dad', save: 2900 },
  { id: 'd', title: 'Book the ITC loss', who: 'You', save: 1500 },
];

function Payoff({ members, onReplay }: { members: string[]; onReplay: () => void }) {
  const at = (i: number) => members[i % members.length];
  const giftTo = members.includes('Family HUF') ? 'Family HUF' : members[members.length - 1];
  const giftFrom = members.find((m) => m !== giftTo && m !== 'You') ?? members[0];
  const value = useMotionValue(0);
  const shown = useTransform(value, (v) => inr(Math.max(0, v)));
  const [landed, setLanded] = useState(0);
  const [phase, setPhase] = useState<'fill' | 'done'>('fill');
  const [moves, setMoves] = useState(() => MOVES.map((m) => ({
    ...m,
    who: m.id === 'b' ? `${giftFrom} → ${giftTo}` : m.id === 'd' ? 'You' : at(m.id === 'a' ? 1 : 2),
    title: m.id === 'b' ? `Gift Infosys shares to ${giftTo === 'Family HUF' ? 'the HUF' : giftTo}` : m.title,
  })));
  const [copied, setCopied] = useState(false);
  const [basket, squish] = useAnimate<HTMLDivElement>();

  // Each grain lands 0.7s after it starts falling; fill and squish the basket then.
  useEffect(() => {
    const ts = Array.from({ length: GRAINS }, (_, i) => window.setTimeout(() => {
      setLanded((l) => l + 1);
      if (basket.current) squish(basket.current, { scaleY: [1, 0.93, 1], scaleX: [1, 1.03, 1] }, { duration: 0.2 });
    }, (grainDelay(i) + 0.7) * 1000));
    return () => ts.forEach(clearTimeout);
  }, [basket, squish]);

  useEffect(() => {
    // Fast climb that slows near the end, then a little spring overshoot.
    const c = animate(value, TOTAL * 0.96, { duration: 1.5, ease: [0.16, 1, 0.3, 1] });
    let t = 0;
    c.then(() => {
      animate(value, TOTAL, { type: 'spring', duration: 0.6, bounce: 0.5, restDelta: 0.5 })
        .then(() => value.set(TOTAL));
      t = window.setTimeout(() => { setPhase('done'); buzz(30); }, 250);
    });
    return () => { c.stop(); clearTimeout(t); };
  }, [value]);

  const brag = `₹${TOTAL.toLocaleString('en-IN')} stays in the family this year 🌾 (estimated, via Harvesting)`;
  const copy = async () => { try { await navigator.clipboard.writeText(brag); } catch { /* ignore */ } setCopied(true); buzz(10); };
  const doneCount = MOVES.length - moves.length;

  return (
    <section className="stack">
      <div className="hero">
        <motion.div className="glow" initial={{ opacity: 0, scale: 0.6 }} animate={phase === 'done' ? { opacity: [0, 0.9, 0.5], scale: [0.6, 1.3, 1.1] } : {}} transition={{ duration: 0.9 }} />
        <Grains />
        <div className="basket" ref={basket}>
          <Basket fill={Math.min(1, landed / GRAINS) * 0.85} />
        </div>
      </div>
      <div className="center stack-sm">
        <Kicker>Estimated tax the family won&rsquo;t pay</Kicker>
        <motion.div className="big" animate={phase === 'done' ? { scale: [1, 1.08, 1] } : {}} transition={{ duration: 0.4 }}>
          <motion.span>{shown}</motion.span>
        </motion.div>
        <AnimatePresence>
          {phase === 'done' && (
            <motion.div className="stack-sm center" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={soft}>
              <p className="punch">That money stays with the family this year.</p>
              <motion.button className="share" whileTap={{ scale: 0.95 }} onClick={copy}>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span key={String(copied)} initial={{ y: 10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -10, opacity: 0 }}>
                    {copied ? 'Copied. Share it with the family' : 'Copy this to share'}
                  </motion.span>
                </AnimatePresence>
              </motion.button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {phase === 'done' && (
        <motion.div className="stack" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5 }}>
          <div className="row-between">
            <h2>Your moves</h2>
            <span className="small muted">Swipe right when done · {doneCount}/{MOVES.length}</span>
          </div>
          <motion.div className="progress"><motion.span animate={{ width: `${(doneCount / MOVES.length) * 100}%` }} transition={spring} /></motion.div>
          <ul className="moves">
            <AnimatePresence>
              {moves.map((m, i) => (
                <MoveCard key={m.id} m={m} i={i} onDone={() => { setMoves((xs) => xs.filter((x) => x.id !== m.id)); buzz(18); }} />
              ))}
            </AnimatePresence>
          </ul>
          <AnimatePresence>
            {moves.length === 0 && (
              <motion.div className="toast big-toast" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring}>
                <span>🏆</span><span><b>Harvest done.</b> Nicely handled. See you next March.</span>
              </motion.div>
            )}
          </AnimatePresence>
          <button className="ghost center-self" onClick={onReplay}>Replay the whole thing</button>
        </motion.div>
      )}
    </section>
  );
}

function MoveCard({ m, i, onDone }: { m: (typeof MOVES)[number]; i: number; onDone: () => void }) {
  const x = useMotionValue(0);
  const bg = useTransform(x, [0, 140], ['#FFFFFF', '#E5EFE6']);
  const tickOpacity = useTransform(x, [20, 110], [0, 1]);
  const end = (_: unknown, info: PanInfo) => { if (info.offset.x > 110 || info.velocity.x > 600) onDone(); };
  return (
    <motion.li
      layout
      className="move-wrap"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0, transition: { ...soft, delay: 0.6 + i * 0.07 } }}
      exit={{ opacity: 0, x: 320, transition: { duration: 0.25 } }}
    >
      <motion.span className="swipe-tick" style={{ opacity: tickOpacity }}>✓ Done</motion.span>
      <motion.div className="move" drag="x" dragConstraints={{ left: 0, right: 0 }} dragElastic={{ left: 0, right: 0.9 }}
        style={{ x, backgroundColor: bg }} onDragEnd={end} whileTap={{ scale: 0.98 }}>
        <div>
          <div className="fig">{m.title}</div>
          <div className="small muted">{m.who}</div>
        </div>
        <div className="save">{inr(m.save)}<span className="tiny muted">less tax</span></div>
      </motion.div>
    </motion.li>
  );
}

/* Grains of wheat falling into the basket. */
const GRAINS = 18;
const grainDelay = (i: number) => 0.1 + i * 0.075;
function Grains() {
  const grains = useRef(Array.from({ length: GRAINS }, (_, i) => ({
    id: i, x: (Math.random() - 0.5) * 160, delay: grainDelay(i), rot: (Math.random() - 0.5) * 540, size: 12 + Math.random() * 8,
    coin: i % 4 === 0,
  }))).current;
  return (
    <div className="grains" aria-hidden>
      {grains.map((g) => (
        <motion.span
          key={g.id}
          className={g.coin ? 'coin' : 'grain'}
          style={{ width: g.size, height: g.coin ? g.size : g.size * 1.6 }}
          initial={{ y: -160, x: g.x, rotate: 0, opacity: 0 }}
          animate={{ y: 70, x: g.x * 0.25, rotate: g.rot, opacity: [0, 1, 1, 0] }}
          transition={{ delay: g.delay, duration: 0.7, ease: [0.5, 0, 0.9, 0.6], opacity: { delay: g.delay, duration: 0.75, times: [0, 0.1, 0.85, 1] } }}
        />
      ))}
    </div>
  );
}

function Basket({ fill }: { fill: number }) {
  return (
    <svg viewBox="0 0 160 110" width="170" height="117">
      <defs><clipPath id="bowl"><path d="M14 40h132l-14 58a10 10 0 0 1-10 8H38a10 10 0 0 1-10-8z" /></clipPath></defs>
      <g clipPath="url(#bowl)">
        <rect x="0" y="0" width="160" height="110" fill="#EFE4C8" />
        <motion.rect x="0" width="160" height="110" fill="#F9A620" animate={{ y: 106 - fill * 62 }} transition={spring} />
        {[0, 1, 2, 3, 4].map((r) => <path key={r} d={`M0 ${52 + r * 12}h160`} stroke="#B07A12" strokeOpacity=".25" strokeWidth="2" />)}
      </g>
      <path d="M14 40h132l-14 58a10 10 0 0 1-10 8H38a10 10 0 0 1-10-8z" fill="none" stroke="#33603F" strokeWidth="4" strokeLinejoin="round" />
      <path d="M8 40h144" stroke="#33603F" strokeWidth="6" strokeLinecap="round" />
    </svg>
  );
}

/* ---------- Bits ---------- */

function Cta({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <motion.button className="cta" onClick={() => { buzz(8); onClick(); }} whileHover={{ y: -2 }} whileTap={{ scale: 0.96 }} transition={spring}>
      {children}<motion.span className="arrow" animate={{ x: [0, 4, 0] }} transition={{ duration: 1.4, repeat: Infinity }}>→</motion.span>
    </motion.button>
  );
}
const Kicker = ({ children }: { children: React.ReactNode }) => <span className="kicker">{children}</span>;
function Wheat({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 21V8" /><path d="M12 8c-1.6-1.2-1.6-3.6 0-5 1.6 1.4 1.6 3.8 0 5z" />
      <path d="M12 11.5c-2.6 0-4.2-1.4-4.8-3.6 2.6 0 4.2 1.4 4.8 3.6zM12 11.5c2.6 0 4.2-1.4 4.8-3.6-2.6 0-4.2 1.4-4.8 3.6z" />
      <path d="M12 16c-2.6 0-4.2-1.4-4.8-3.6 2.6 0 4.2 1.4 4.8 3.6zM12 16c2.6 0 4.2-1.4 4.8-3.6-2.6 0-4.2 1.4-4.8 3.6z" />
    </svg>
  );
}
