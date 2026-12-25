import { useMemo, useRef, useState, type ReactNode } from 'react';
import { m, useDragControls, type PanInfo } from 'motion/react';
import { isLaterBenefit, isPlacement, taxFreeGainOf, type Move, type UndatedSwitch } from '../../engine/family';
import { useApp } from '../app-context';
import { datedRecord, statusRecord } from '../../engine/records';
import { dateLabel, inr, inrShort, possessive, units, unitWord } from '../format';
import { Avatar, Disclaimer, Svg, Icon } from '../parts';
import { SampleBanner } from './Home';
import { Placement, placementTitle } from './Placement';
import { holidaysFor, lastSafeDay } from '../../engine/season';
import { buildIcs, calendarMoves } from '../calendar';
import { brokerOf } from '../warnings';
import { cushionNudge, datePickerBounds, dateVerb, directPlanLine, doneToast, exitLoadLine, waitRoomLine, harvestDone, harvestDoneToast, answerGain, checkGaps, gapBenefit, gapMemory, heldAnswers, importHref, nameList, planGaps, planView, shareQuestion, taxFreeTotal, type PlanGap } from '../plan';
import { APPROX_MARGIN } from '../../engine/openingLots';
import type { ISODate } from '../../engine/types';
import { setTermAnswer } from '../../store';
import { buzz, DUR, fade, SPRING, useInstant } from '../motion';
import { fillsBasket, NowLine, pourGrains, SavingsHeadline } from './Savings';

const KIND_ORDER: Array<{ kind: Move['kind']; title: string; blurb: string }> = [
  { kind: 'harvest_gain', title: 'Sell and buy back', blurb: 'Books long-term gain inside the member’s tax-free room and resets the cost higher, so that gain is never taxed. Buy back on the next trading day; mutual funds take 1–2 days to pay out. Bought-back units count as short-term for a year, so skip money you need within 12 months.' },
  { kind: 'switch_direct', title: 'Switch to direct', blurb: 'Moves money from the regular plan, which pays a distributor commission, to the direct plan of the same fund. The fee saving is an estimate by fund type.' },
  { kind: 'gift', title: 'Gift, then sell', blurb: 'The shares, and the money from selling them, belong to the person receiving them. Only gift what you mean to give. Cost and holding period carry over, and a gift deed records it.' },
  { kind: 'harvest_loss', title: 'Book losses', blurb: 'Sell at a loss and buy the same holding back, so you keep it and the loss cuts tax on gains already booked this year. Buy back on the next trading day; mutual funds take 1–2 days to pay out. Bought-back units count as short-term again for a year. Close-ended and interval schemes can’t be bought back, and money you need within 12 months isn’t, so for those it is a sale only.' },
  { kind: 'wait', title: 'Wait', blurb: 'These turn long-term soon. Selling before then is taxed at 20% instead of 12.5%.' },
];

/**
 * Moves the family can put a day on. A switch beyond the room (wait, next year) has its own timing, and one that costs tax
 * now is not dated: a picked day holds tax-free room, and a dated switch that would cost tax shows "No room left".
 */
const isDatable = (m: Move) => m.kind === 'harvest_gain' || m.kind === 'gift' || m.kind === 'harvest_loss' || (m.kind === 'switch_direct' && m.when === 'now' && m.tax === 0);

/** The last day to sell this year, when the exchange holiday list for the year end is published. */
const useLastSafeDay = () => {
  const { fam } = useApp();
  const h = holidaysFor(fam.rules);
  return h ? lastSafeDay(fam.rules.end, h) : null;
};

/** A day picker for one move. Saving keeps the day (replacing an earlier one) and records it; the move is then sized first. */
function DatePicker({ move }: { move: Move }) {
  const { update, asOf, fam } = useApp();
  const { min, max } = datePickerBounds(asOf, fam.rules.end, useLastSafeDay());
  const [day, setDay] = useState(move.date ?? asOf);
  const ok = day !== '' && day >= min && day <= max;
  return (
    <p className="tiny row" style={{ gap: 8, flexWrap: 'wrap' }}>
      <label>{`${dateVerb(move.kind)} `}
        <input type="date" value={day} min={min} max={max} onChange={(e) => setDay(e.target.value)} />
      </label>
      <button
        className="btn" type="button" disabled={!ok || day === move.date}
        onClick={() => update((s) => ({
          ...s,
          datedMoves: [...s.datedMoves.filter((d) => d.moveId !== move.id), { moveId: move.id, date: day }],
          recommendations: [...s.recommendations, datedRecord(move, day, new Date().toISOString())],
        }))}
      >{move.date ? 'Change date' : 'Set date'}</button>
    </p>
  );
}

function describe(m: Move, nameOf: (id: string) => string, bonusOf: (id: string) => number) {
  const u = units(m.qty);
  const word = unitWord(m.isin, m.qty);
  const where = m.account ? ` · ${m.account}` : '';
  switch (m.kind) {
    case 'harvest_gain':
      return { who: m.memberId, title: `Sell and buy back ${u} ${word} of ${m.name}`, sub: `${nameOf(m.memberId)}${where}` };
    case 'gift':
      return {
        who: m.toId, title: `${nameOf(m.fromId)} gifts ${u} ${m.name} shares worth ${inrShort(m.value)} to ${nameOf(m.toId)}`,
        sub: `${nameOf(m.toId)} then sells and buys back${bonusOf(m.toId) > 0 ? ', using bonus room' : ''}${where}`,
      };
    case 'harvest_loss':
      return { who: m.memberId, title: `${m.closedScheme || m.needSoon ? 'Sell' : 'Sell and buy back'} ${u} ${word} of ${m.name} at a loss`, sub: `${nameOf(m.memberId)} · offsets ${inr(m.loss)} of ${m.term === 'st' ? 'short' : 'long'}-term gains${where}` };
    case 'switch_direct': {
      const when = m.when === 'now' ? 'now' : m.when === 'wait' && m.until ? `wait until ${dateLabel(m.until, false)}` : 'next tax year';
      return { who: m.memberId, title: `Switch ${u} ${word} of ${m.name} to the direct plan`, sub: `${nameOf(m.memberId)} · ${when}${where}` };
    }
    case 'wait':
      return { who: m.memberId, title: `Hold ${m.name} until ${dateLabel(m.until, false)}`, sub: `${nameOf(m.memberId)} · turns long-term in ${m.days} days${where}` };
    case 'place_sip':
    case 'place_holding':
      return { who: m.toId, title: placementTitle(m, nameOf), sub: `${nameOf(m.fromId)} to ${nameOf(m.toId)}${where}` };
  }
}

/** A move card can be swiped done when the tick would mark something that can be done now (spec "Swipe to mark done"). */
const swipeable = (m: Move) => !m.noRoom && !isPlacement(m) && m.kind !== 'wait' && !(m.kind === 'switch_direct' && m.when !== 'now');

/**
 * One move card. The tick is the main control; on a phone the card can also be swiped right, which writes exactly
 * what the tick writes. `index` staggers the first eight cards in; `layout` slides cards when the list re-sorts.
 */
export function MoveRow({ move, index, layout = false }: { move: Move; index?: number; layout?: boolean }) {
  const { state, update, nameOf, indexOf, fam, toast, viewing } = useApp();
  const still = useInstant();
  const seenDone = state.recommendations.some((r) => r.moveId === move.id && r.event === 'detected_done');
  const done = !!state.done[move.id] || seenDone;
  const d = describe(move, nameOf, (id) => fam.members.find((v) => v.member.id === id)?.year.bonus.free ?? 0);
  const who = state.members.find((m) => m.id === d.who);
  const nudge = cushionNudge(move, fam);
  const later = isLaterBenefit(move);
  const switching = move.kind === 'switch_direct';
  const gain = taxFreeGainOf(move);
  // What "Not done" writes; the toast's Undo writes the same, unless it was already undone.
  const undo = () => update((s) => (s.done[move.id] ? {
    ...s, done: { ...s.done, [move.id]: false },
    recommendations: [...s.recommendations, statusRecord(move, 'undone', new Date().toISOString())],
  } : s));
  const markDone = () => {
    const record = statusRecord(move, 'done', new Date().toISOString());
    update((s) => ({ ...s, done: { ...s.done, [move.id]: true }, recommendations: [...s.recommendations, record] }));
    if (viewing) return; // update has said "Read-only"
    buzz();
    if (fillsBasket(move)) pourGrains();
    const after = planView(fam, [...state.recommendations, record]);
    toast(harvestDone(after) ? harvestDoneToast(after) : doneToast(move), { label: 'Undo', run: undo });
  };
  const stagger = index != null && index < 8 && !still;
  const card = (
    <div className={`move ${done ? 'done' : ''}`}>
      <button
        className="check" type="button" aria-pressed={done} aria-label={`${done ? 'Mark not done' : 'Mark done'}: ${d.title}`} disabled={seenDone}
        onClick={() => (done ? update((s) => ({
          ...s, done: { ...s.done, [move.id]: false },
          recommendations: [...s.recommendations, statusRecord(move, 'undone', new Date().toISOString())],
        })) : markDone())}
      >
        <span className="box"><Svg size={14} stroke={3}>{Icon.check}</Svg></span>
      </button>
      <div className="grow stack" style={{ gap: 4 }}>
        <p className="move-title">{d.title}</p>
        {seenDone && <p className="tiny"><span className="chip room">Done, seen in your statement</span></p>}
        <p className="small muted row" style={{ gap: 6 }}>
          {who && <Avatar member={who} index={indexOf(who.id)} size="sm" />}
          <span>{d.sub}</span>
        </p>
        {!move.noRoom && (
        <p className="tiny muted">
          {move.kind === 'switch_direct'
            ? `${move.tax > 0 ? `Tax now: ${inr(move.tax)}` : 'No tax now'} · saves about ${inr(move.feeSavedPerYear)} a year in fees (estimate)${move.toIsin ? '' : ' · find the direct plan at the fund house'} · check the exit load in your fund statement before selling`
            : later
            ? `Avoids ${inr(move.taxAvoided)} of tax on a future sale · costs about ${inr(move.costs)}`
            : move.kind === 'wait' ? `Tax drops from 20% to 12.5% on this gain`
            : move.costs > 0 ? `${inr(move.taxAvoided)} less tax · costs about ${inr(move.costs)}` : `${inr(move.taxAvoided)} less tax`}
        </p>
        )}
        {move.noRoom && <p className="tiny" style={{ color: 'var(--time)' }}>{move.reasons[0]}</p>}
        {!move.noRoom && directPlanLine(move) && <p className="tiny muted">{directPlanLine(move)}</p>}
        {!move.noRoom && exitLoadLine(move) && <p className="tiny muted">{exitLoadLine(move)}</p>}
        {!move.noRoom && waitRoomLine(move, nameOf) && <p className="tiny muted">{waitRoomLine(move, nameOf)}</p>}
        {!move.noRoom && move.kind === 'harvest_loss' && move.closedScheme && <p className="tiny muted">This is a close-ended or interval scheme, so it can&rsquo;t be bought back once sold.</p>}
        {!move.noRoom && move.kind === 'harvest_loss' && !move.closedScheme && move.needSoon && <p className="tiny muted">You marked this as money needed within 12 months, so this is a sale only, with no buy-back.</p>}
        {!move.noRoom && move.kind === 'harvest_loss' && !move.closedScheme && !move.needSoon && <p className="tiny muted">Buy back on the next trading day, not the same day (a fund, once the sale pays out). The new units count as short-term for a year.</p>}
        {!move.noRoom && move.oldData && <p className="tiny" style={{ color: 'var(--time)' }}>{`Based on data from ${dateLabel(move.oldData)}. Check you still hold these before acting.`}</p>}
        {!move.noRoom && move.roomMayBeSmaller && <p className="tiny" style={{ color: 'var(--time)' }}>{`Gains booked since ${dateLabel(move.roomMayBeSmaller)} may not be counted, so the tax-free room may be smaller. Import this year's tax P&L before acting.`}</p>}
        {move.approx && !move.noRoom && <p className="tiny muted">Some units were bought before your trade history, so this uses their average cost and leaves 10% of the room spare. After selling, check the gain in your broker&rsquo;s tax P&amp;L.</p>}
        {move.answered && !move.noRoom && <p className="tiny" style={{ color: 'var(--time)' }}>Long-term because of your answer about when these were bought. If any were bought later, their gain is taxed as short-term.</p>}
        {nudge && <p className="tiny muted">{nudge.fy ? `Import the ${nudge.fy} tradebook` : 'Import older tradebooks'} from {brokerOf(move.account)} to use the {inr(nudge.rupees)} of room left spare.</p>}
        {move.date && !move.noRoom && <p className="tiny">{`${move.kind === 'gift' ? 'Gift and sell' : 'Sell'} on ${dateLabel(move.date)}`}{move.buyOn && ` · ${move.kind === 'switch_direct' ? 'Buy the direct plan' : 'Buy back'} on ${dateLabel(move.buyOn)}`}</p>}
        {move.date && !move.noRoom && <p className="tiny muted">Units for today&rsquo;s prices; check again on the day</p>}
        {!done && isDatable(move) && <DatePicker move={move} />}
      </div>
      {!move.noRoom && <span className="stack" style={{ gap: 0, alignItems: 'flex-end', flex: 'none' }}>
        <span className={`fig ${done ? 'good' : ''}`} style={{ fontSize: 14 }}>{inr(move.kind === 'switch_direct' ? move.feeSavedPerYear : later ? gain : move.saving)}</span>
        <span className="tiny muted">{switching ? 'less in fees a year' : later ? 'made tax-free' : 'less tax now'}</span>
      </span>}
    </div>
  );
  return (
    <m.div
      className="move-wrap"
      layout={layout && !still ? 'position' : false}
      transition={SPRING.snappy}
      initial={stagger ? { opacity: 0, y: 8 } : false}
      animate={{ opacity: 1, y: 0, transition: fade(DUR.in, still, stagger ? index! * 0.04 : 0) }}
    >
      {!done && !viewing && swipeable(move) ? <SwipeToDone onDone={markDone}>{card}</SwipeToDone> : card}
    </m.div>
  );
}

/** Swipe values (spec "Swipe to mark done"): dead zones, then a distance or speed past which letting go marks done. */
const SWIPE = { dead: 24, edge: 24, min: 120, share: 0.4, speed: 800 } as const;

/**
 * A move card that can be swiped right to mark it done: a shortcut for the tick. Nothing moves for the first 24 px;
 * a drag that starts within 24 px of the screen's left edge is left to the browser (iOS swipe-back), and a mostly
 * vertical one to the page scroll. Past max(120 px, 40% of the card) or 800 px/s, letting go slides the card out
 * and marks it done; short of it the card springs back. Under reduced motion it snaps.
 */
function SwipeToDone({ children, onDone }: { children: ReactNode; onDone: () => void }) {
  const still = useInstant();
  const controls = useDragControls();
  const card = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [armed, setArmed] = useState(false);
  const [gone, setGone] = useState(false);
  const threshold = () => Math.max(SWIPE.min, SWIPE.share * (card.current?.offsetWidth ?? 0));
  const past = (info: PanInfo) => info.offset.x >= threshold() || info.velocity.x >= SWIPE.speed;
  return (
    <div className={`swipe${gone ? ' gone' : ''}`}>
      <div className={`swipe-track${armed ? ' armed' : ''}`} aria-hidden="true">
        <Svg size={18} stroke={2.4}>{Icon.check}</Svg>{armed ? 'Let go to mark done' : 'Done'}
      </div>
      <m.div
        ref={card}
        className="swipe-card"
        drag={gone ? false : 'x'}
        dragControls={controls}
        dragListener={false}
        dragDirectionLock
        dragConstraints={{ left: 0 }}
        dragElastic={{ left: 0, right: 1 }}
        dragMomentum={false}
        dragSnapToOrigin={!armed}
        dragTransition={{ bounceStiffness: SPRING.snappy.stiffness, bounceDamping: SPRING.snappy.damping }}
        onPointerDown={(e) => {
          const el = e.target as HTMLElement;
          // Controls keep their own taps; the left edge belongs to the browser's back gesture.
          start.current = e.button === 0 && e.clientX >= SWIPE.edge && !el.closest('button, a, input, select, label, textarea') ? { x: e.clientX, y: e.clientY } : null;
        }}
        onPointerMove={(e) => {
          const s = start.current;
          if (!s) return;
          const dx = e.clientX - s.x, dy = e.clientY - s.y;
          if (Math.abs(dy) > SWIPE.dead && Math.abs(dy) >= Math.abs(dx)) start.current = null; // a scroll
          else if (dx < -SWIPE.dead) start.current = null; // right only
          else if (dx > SWIPE.dead && dx > Math.abs(dy)) { start.current = null; controls.start(e, { snapToCursor: false }); }
        }}
        onPointerUp={() => { start.current = null; }}
        onPointerCancel={() => { start.current = null; }}
        onDrag={(_, info) => { const p = past(info); if (p !== armed) { setArmed(p); if (p) buzz(); } }}
        onDragEnd={(_, info) => {
          if (!past(info)) { setArmed(false); return; }
          if (still) { onDone(); return; }
          // The slide-out is CSS (.swipe.gone): the drag gesture keeps hold of x, so an animate target would not run.
          setGone(true);
          window.setTimeout(onDone, 200);
        }}
      >
        {children}
      </m.div>
    </div>
  );
}

/**
 * Regular-plan funds whose buy dates are guessed (#82): the fee saving, and the tax on switching both ways. Not a move:
 * nothing to tick or date, and nothing here counts in the season's figures.
 */
const taxOr = (t: number) => (t === 0 ? 'no tax' : `about ${inr(t)}`);

function UndatedSwitches({ list }: { list: UndatedSwitch[] }) {
  const { state, nameOf, indexOf } = useApp();
  if (list.length === 0) return null;
  const fees = list.reduce((a, c) => a + c.feeSavedPerYear, 0);
  return (
    <section className="stack" aria-labelledby="undated-switch-h">
      <div className="row-between"><h2 id="undated-switch-h">Switch to direct: buy dates needed</h2><span className="fig small muted">{inr(fees)} a year in fees</span></div>
      <p className="small muted" style={{ marginTop: -6, maxWidth: '72ch' }}>
        These regular-plan funds would cost less in the direct plan of the same fund. Their buy dates aren&rsquo;t clear, so the tax on switching isn&rsquo;t known: it is shown both ways, on top of this year's other gains and income and after any tax-free room left. Each fund is worked out on its own. Import the fund transaction statement (the detailed CAS from CAMS, KFintech or MF Central) for an exact, tax-safe suggestion.
      </p>
      <div className="sheet">
        {list.map((c) => {
          const who = state.members.find((m) => m.id === c.memberId);
          return (
            <div key={`${c.memberId}|${c.isin}|${c.account}`} className="move">
              <div className="grow stack" style={{ gap: 4 }}>
                <p className="move-title">Switch {c.name} to the direct plan</p>
                <p className="small muted row" style={{ gap: 6 }}>
                  {who && <Avatar member={who} index={indexOf(who.id)} size="sm" />}
                  <span>{nameOf(c.memberId)}{c.account ? ` · ${c.account}` : ''} · {units(c.qty)} {unitWord(c.isin, c.qty)} worth {inr(c.value)}</span>
                </p>
                <p className="tiny muted">
                  {c.atGain
                    ? `Tax on switching${list.filter((x) => x.memberId === c.memberId).length > 1 ? ' (if switched alone)' : ''}: ${taxOr(c.taxIfLongTerm)} if held over a year, ${taxOr(c.taxIfShortTerm)} if not`
                    : 'No tax on switching: these units are not at a gain'}
                  {' · '}saves about {inr(c.feeSavedPerYear)} a year in fees (estimate){c.toIsin ? '' : ' · find the direct plan at the fund house'}
                </p>
                {directPlanLine(c) && <p className="tiny muted">{directPlanLine(c)}</p>}
                <p className="tiny" style={{ color: 'var(--time)' }}>Units held under a year may also pay an exit load, often 1%. Check it in your fund statement.</p>
                <p className="tiny"><a href={importHref(c.memberId)}>Import the fund statement</a></p>
              </div>
              <span className="stack" style={{ gap: 0, alignItems: 'flex-end', flex: 'none' }}>
                <span className="fig" style={{ fontSize: 14 }}>{inr(c.feeSavedPerYear)}</span>
                <span className="tiny muted">less in fees a year</span>
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Card titles for gaps that keep their sentence and Import button (#180). */
const GAP_TITLES: Record<PlanGap['key'], string> = {
  no_holdings: 'Nothing imported yet', shares_no_dates: 'Shares with no buy dates', funds_no_dates: 'Funds with no buy dates',
  funds_to_check: 'Fund tax types to check', holdings_no_date: 'Holdings file to import again', buyback_pnl: 'Buybacks this year',
  pnl_again: 'Tax P&L to import again', pnl_overlap: 'Tax P&L files overlap', old_data: 'Old data', old_room: 'Tax-free room may be smaller', income_needed: 'Income to add',
  sale_type_unknown: 'Sales we can’t place', tradebook_again: 'Trade history to import again', gift_question: 'Possible gift in the family',
};

/** Why a gap can still be there after a file was imported for its member (`checkGaps`). */
const STILL_MISSING: Partial<Record<PlanGap['key'], string>> = {
  shares_no_dates: 'The file you imported didn’t date these shares. The tradebook has to go back to when they were bought.',
  funds_no_dates: 'The statement you imported has no purchase dates. Pick the detailed CAS, not the summary.',
};

/** "You" reads as "you" mid-sentence; any other name stays as it is. */
const who = (name: string) => (name.trim().toLowerCase() === 'you' ? 'you' : name);
const whose = (name: string) => (who(name) === 'you' ? 'your' : possessive(name));

/** Gap cards seen, cleared and still missing, kept for this visit: across screens, until a reload. */
const memory = gapMemory();

/**
 * The gaps as a deck of cards, biggest money first (#180): one card at a time, or all of them. Each says what it
 * could unlock and offers what the family can do now. A card that clears shows what it added; one still there after
 * an import says so.
 */
function PlanGaps({ gaps, empty }: { gaps: PlanGap[]; empty: boolean }) {
  const { fam, state, update, nameOf, asOf } = useApp();
  // Skipped for this visit only: a reload shows every card again.
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const [said, setSaid] = useState('');
  const head = useRef<HTMLHeadingElement>(null);

  const seen = new Map<string, number>();
  const cards = gaps.map((g) => {
    const base = `${g.memberId}|${g.key}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const name = nameOf(g.memberId);
    const q = g.key === 'shares_no_dates' ? shareQuestion(fam, g.memberId) : null;
    const title = q ? `When did ${who(name)} buy these shares?` : g.key === 'funds_no_dates' ? `Buy dates for ${whose(name)} funds`
      : g.key === 'no_holdings' ? `Nothing imported for ${who(name)} yet` : GAP_TITLES[g.key];
    // What a cleared card calls it.
    const label = q || g.key === 'shares_no_dates' ? `${whose(name)} shares from before the tradebook` : g.key === 'funds_no_dates' ? `${whose(name)} fund buy dates`
      : g.key === 'no_holdings' ? `${whose(name)} first files` : `${whose(name)} ${GAP_TITLES[g.key].toLowerCase()}`;
    return { g, k: `${base}|${n}`, q, name, title, label };
  });
  // What a yes to each share question adds, worked out both ways (two plan runs per question, only when the family changes).
  const input = { ...state, securities: [...fam.securities.values()] };
  const exact = useMemo(
    () => new Map(cards.filter((c) => c.q).map((c) => [c.k, answerGain(input, fam, c.g.memberId, c.q!)])),
    [state, fam],
  );
  const money = (c: (typeof cards)[number]) => (c.q ? { amount: exact.get(c.k) ?? 0, upTo: false } : gapBenefit(fam, c.g));
  const ordered = [...cards].sort((a, b) => (money(b)?.amount ?? -1) - (money(a)?.amount ?? -1));
  // Imports for the card's member of a kind that could fix it: a fund statement for fund dates, a broker file for shares.
  const fixes = (key: PlanGap['key'], format: string) => (key === 'funds_no_dates' ? /CAS/i.test(format) : key === 'shares_no_dates' ? !/CAS/i.test(format) : true);
  const family = `${state.isSample}|${state.members.map((m) => `${m.id}:${m.name}`).join(',')}`;
  const check = checkGaps(memory, family, cards.map((c) => ({
    k: c.k, memberId: c.g.memberId, label: c.label,
    imports: state.imports.filter((i) => i.memberId === c.g.memberId && fixes(c.g.key, i.format)).length,
  })), taxFreeTotal(fam.moves));
  const answeredBy = [...new Set(fam.holdingsNotes.undatedShares.filter((u) => u.answered).map((u) => u.memberId))];
  if (gaps.length === 0 && answeredBy.length === 0 && check.cleared.length === 0) return null;

  const open = ordered.filter((c) => !skipped.has(c.k));
  const hidden = ordered.length - open.length;
  // A card that goes away takes focus with it: move it to the box heading, and say what happened.
  const after = (msg: string) => { setSaid(msg); head.current?.focus(); };
  const skip = (k: string) => { setSkipped(new Set(skipped).add(k)); after('Skipped for now. Show it again from the end of this box.'); };
  const setAnswers = (memberId: string, list: Array<{ account: string; isin: string }>, buyDate?: ISODate) =>
    update((s) => list.reduce((st, u) => setTermAnswer(st, { memberId, account: u.account, isin: u.isin, sellDate: asOf, held: true, ...(buyDate ? { buyDate } : {}) }), s));

  const card = (c: (typeof cards)[number], place?: string) => {
    const { g, k, q, name, title } = c;
    const id = `gap-${k.replace(/[^a-zA-Z0-9-]/g, '-')}`;
    const m = money(c);
    const worth = m == null ? null
      : m.amount === 0 ? (q ? 'A yes adds no new move this year.' : null)
      : g.key === 'no_holdings' ? `Up to ${inr(m.amount)} of gains a year can be tax-free in ${whose(name)} name.`
      : m.upTo ? `Up to ${inr(m.amount)} of gains could become tax-free this year.`
      : `A yes could make ${inr(m.amount)} of gains tax-free this year.`;
    // Only a card an import fixes can be "still missing after your import".
    const missing = check.stillMissing.includes(k) && g.href.startsWith('#import');
    const skipBtn = !skipped.has(k) && <button className="btn ghost quiet sm" type="button" onClick={() => skip(k)}>Skip for now</button>;
    const shell = (body: ReactNode, actions: ReactNode) => (
      <li key={k}>
        <article className="gap-card" aria-labelledby={id}>
          {place && <p className="tiny muted">{place}</p>}
          <h3 id={id}>{title}</h3>
          {worth && <p className="small gap-worth">{worth}</p>}
          {missing && <p className="note amber tight small">Still missing after your import. {STILL_MISSING[g.key] ?? 'That file didn’t fix this. Check it is the one this card names.'}</p>}
          {body}
          <div className="gap-actions">{actions}{skipBtn}</div>
        </article>
      </li>
    );
    if (q) {
      const asked = dateLabel(q.asked);
      const names = nameList(q.shares.map((x) => x.name));
      return shell((
        <>
          <p className="small">{names} (worth {inr(q.value)} today) {q.shares.length === 1 ? 'was' : 'were'} bought before {whose(name)} tradebook starts, so the app can’t tell if {q.shares.length === 1 ? 'it is' : 'they are'} long-term yet.</p>
          <p className="small" id={`${id}-q`}><strong>Did {who(name)} buy all of these before {asked}?</strong></p>
          <p className="tiny muted">A yes counts them as long-term. Moves on them keep {Math.round(APPROX_MARGIN * 100)}% of the room spare and say they rest on your answer. Not sure? Skip, and they stay out of the plan. Or import {q.account || 'the broker'}’s tradebook from {dateLabel(q.from)} to {dateLabel(q.to)}: it dates them exactly.</p>
        </>
      ), (
        <div className="gap-actions" role="group" aria-labelledby={`${id}-q`}>
          <button className="btn primary sm" type="button" onClick={() => { setAnswers(g.memberId, q.shares, q.asked); after(`Saved. ${names} now count${q.shares.length === 1 ? 's' : ''} as long-term from your answer.`); }}>Yes, all before {asked}</button>
          <a className="btn sm" href={g.href}>Import last year’s tradebook</a>
        </div>
      ));
    }
    if (g.key === 'funds_no_dates') {
      return shell((
        <>
          <p className="small">{g.value != null ? `${inr(g.value)} in mutual funds has` : 'Some mutual funds have'} no buy dates, so {g.value != null ? 'it gets' : 'they get'} no moves. One free statement fixes it:</p>
          <ol className="small gap-steps">
            <li>On MF Central, CAMS or KFintech, ask for a consolidated account statement (CAS).</li>
            <li>Pick <strong>detailed</strong>, not summary: only the detailed one lists every purchase.</li>
            <li>Use {whose(name)} PAN and the email {who(name) === 'you' ? 'your' : 'their'} funds are registered with.</li>
            <li>It arrives by email in a few minutes as a PDF with a password. Import it here.</li>
          </ol>
        </>
      ), <a className="btn primary sm" href={g.href}>Import the CAS</a>);
    }
    if (g.key === 'no_holdings') {
      return shell(<p className="small">{who(name) === 'you' ? 'Your' : 'Their'} holdings file is enough for a first plan.</p>,
        <a className="btn primary sm" href={g.href}>Import {whose(name)} files</a>);
    }
    return shell(<p className="small">{g.text}</p>, <a className="btn primary sm" href={g.href}>{g.key === 'funds_to_check' ? 'Pick tax types' : g.action}</a>);
  };

  const n = gaps.length;
  const list = showAll ? [...open, ...ordered.filter((c) => skipped.has(c.k))] : open.slice(0, 1);
  return (
    <section className="sheet pad stack" aria-labelledby="gaps-h" style={{ borderColor: n ? 'var(--time)' : undefined }}>
      <div className="row-between">
        <h2 id="gaps-h" ref={head} tabIndex={-1}>{n ? `${n} ${n === 1 ? 'thing' : 'things'} to clear up` : answeredBy.length ? 'Your answers about buy dates' : 'All cleared up'}</h2>
        {n > 1 && <button className="btn ghost sm" type="button" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? 'One at a time' : 'Show all'}</button>}
      </div>
      {n > 0 && <p className="small muted" style={{ maxWidth: '72ch' }}>{empty ? 'There are no moves yet. ' : ''}Moves need long-term holdings with known buy dates. Each card says what it could add to the plan, biggest first.</p>}
      <p role="status" className="small">{said}</p>
      {check.cleared.length > 0 && (
        <ul className="gap-cleared small">
          {check.cleared.map((c) => (
            <li key={c.k}><span aria-hidden="true">✓ </span>Cleared: {c.label}.{c.gained > 0 ? ` The plan now makes ${inr(c.gained)} more of gains tax-free.` : ''}</li>
          ))}
        </ul>
      )}
      {list.length > 0 && (
        <div className={showAll ? undefined : 'gap-deck'}>
          <ul className="gap-list">{list.map((c, i) => card(c, showAll ? undefined : `${i + 1} of ${open.length}`))}</ul>
          {!showAll && open.length > 1 && <div className="gap-peek" aria-hidden="true">{open.slice(1, 3).map((c) => <i key={c.k} />)}</div>}
        </div>
      )}
      {hidden > 0 && !showAll && (
        <p className="small muted">
          Skipped for now: {hidden}.{' '}
          <button className="btn ghost sm" type="button" onClick={() => setShowAll(true)}>Show them</button>
        </p>
      )}
      {answeredBy.map((memberId) => {
        const answered = heldAnswers(fam, memberId);
        const name = nameOf(memberId);
        const names = nameList(answered.map((x) => x.name));
        return (
          <p key={memberId} className="small">
            You said {who(name)} bought {names} before {dateLabel(answered[0]!.answered!)}.{' '}
            <button className="btn ghost sm" type="button" onClick={() => { setAnswers(memberId, answered); after(`Answer removed. ${names} ${answered.length === 1 ? 'is' : 'are'} left out of the plan again.`); }}>Change answer</button>
          </p>
        );
      })}
    </section>
  );
}

/** "Last safe day to sell this year", from 1 February; nothing until the holiday list for the year end is published. */
export function LastSafeDay() {
  const { fam, asOf } = useApp();
  const day = useLastSafeDay();
  if (asOf < `${fam.rules.end.slice(0, 4)}-02-01` || asOf > fam.rules.end || !day) return null;
  return <p className="small">Last safe day to sell this year: <strong>{dateLabel(day)}</strong></p>;
}

/** Downloads the dated steps not yet done as a calendar file. Shown while at least one such move has a day. */
function CalendarButton() {
  const { fam, state, nameOf } = useApp();
  const safe = useLastSafeDay();
  const moves = calendarMoves(fam.moves, state.done, state.recommendations);
  if (moves.length === 0) return null;
  const download = () => {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const ics = buildIcs({ moves, nameOf, lastSafeDay: safe, yearEnd: fam.rules.end }, stamp);
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    const a = document.createElement('a');
    a.href = url; a.download = `harvesting-${fam.rules.label.replace(/^FY /, '')}.ics`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  return <p><button className="btn" type="button" onClick={download}>Add to my calendar</button></p>;
}

export function Plan() {
  const { fam, state, update, nameOf } = useApp();
  const view = planView(fam, state.recommendations);
  const { open, done, nowTotal, laterSaving } = view;
  const gaps = state.isSample ? [] : planGaps(fam, fam.positions, state.brokerSummaries, state.imports);
  const empty = fam.moves.length === 0 && done.length === 0;

  return (
    <>
      <SampleBanner />
      <header className="stack">
        <div className="row-between"><h1>Plan</h1><span className="small muted">{fam.rules.label}</span></div>
        <SavingsHeadline v={view} titleOf={(mv) => describe(mv, nameOf, () => 0).title} gaps={gaps} />
        <LastSafeDay />
        <CalendarButton />
        {/* With gains to make tax-free, the headline carries this line; without, it stands on its own. */}
        {nowTotal > 0 && view.gainTotal <= 0 && <NowLine v={view} className="small" />}
        {laterSaving > 0 && (
          <p className="small muted" style={{ maxWidth: '72ch' }}>
            Gains made tax-free stop being taxed later, when you sell. That is worth up to {inr(laterSaving)} after costs, but only in a year your gains would go past the {inr(fam.rules.ltcgExemption)} exemption.
          </p>
        )}
        <p className="note" style={{ maxWidth: '72ch' }}>
          <strong style={{ color: 'var(--ink)' }}>Not a recommendation to buy or sell.</strong> Each move shows the tax effect of an action on holdings you already own. Whether to act is your decision; check large moves with a CA. <a href="#about">How to read this</a>
        </p>
        {fam.totals.uncertainLots > 0 && gaps.length === 0 && (
          <p className="small" style={{ color: 'var(--time)' }}>{fam.totals.uncertainLots} {fam.totals.uncertainLots === 1 ? 'lot is' : 'lots are'} left out because the purchase date was estimated or the 31 Jan 2018 value is missing. Fix them on the member pages.</p>
        )}
      </header>

      <PlanGaps gaps={gaps} empty={empty} />
      {empty && gaps.length === 0 && (
        <div className="sheet empty">
          <p>Nothing to suggest yet. {fam.totals.freeRoom > 0 ? `There is ${inr(fam.totals.freeRoom)} of tax-free room, but no long-term gains big enough to be worth the trading costs.` : 'Every member has used their tax-free room this year.'}</p>
          <a className="btn" href="#import">Import statements</a>
        </div>
      )}

      {KIND_ORDER.map(({ kind, title, blurb }) => {
        const list = open.filter((m) => m.kind === kind);
        if (list.length === 0) return null;
        const total = kind === 'switch_direct' ? `${inr(list.reduce((a, m) => a + (m.kind === 'switch_direct' ? m.feeSavedPerYear : 0), 0))} a year in fees` : isLaterBenefit(list[0]!) ? `${inr(list.reduce((a, m) => a + taxFreeGainOf(m), 0))} tax-free` : `${inr(list.reduce((a, m) => a + m.saving, 0))} less tax`;
        return (
          <section key={kind} className="stack">
            <div className="row-between"><h2>{title}</h2><span className="fig small muted">{total}</span></div>
            <p className="small muted" style={{ marginTop: -6, maxWidth: '72ch' }}>{blurb}</p>
            <div className="sheet">{list.map((m, i) => <MoveRow key={m.id} move={m} index={i} layout={list.length <= 12} />)}</div>
          </section>
        );
      })}
      {!state.isSample && <UndatedSwitches list={fam.undatedSwitches} />}
      {done.length > 0 && (
        <section className="stack">
          <div className="row-between"><h2>Done this season</h2><span className="fig small muted">{done.length}</span></div>
          <div className="sheet">
            {done.map(({ move, detected, label, note }) => (
              <div key={move.id} className="move done">
                <div className="grow stack" style={{ gap: 4 }}>
                  <p className="move-title">{describe(move, nameOf, () => 0).title}</p>
                  <p className="small muted">{'fromId' in move ? `${nameOf(move.fromId)} to ${nameOf(move.toId)}` : nameOf(move.memberId)}</p>
                  <p className="tiny"><span className="chip room">{label}</span></p>
                  {note && <p className="tiny" style={{ color: 'var(--time)' }}>{note}</p>}
                </div>
                {!detected && (
                  <button
                    className="btn" type="button"
                    onClick={() => update((s) => ({
                      ...s, done: { ...s.done, [move.id]: false },
                      recommendations: [...s.recommendations, statusRecord(move, 'undone', new Date().toISOString())],
                    }))}
                  >Not done</button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
      <Placement />
      <p className="tiny muted">Harvesting never places trades. Costs are estimates for a discount broker: securities transaction tax, stamp duty, exchange charges and the depository fee. “Gift, then sell” moves assume shares in a demat account; mutual fund units are not suggested for them.</p>
      <Disclaimer />
    </>
  );
}
