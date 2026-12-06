import { startOwnFamily } from '../../store';
import { useApp } from '../app-context';
import { inr, inrShort, ltLabel } from '../format';
import { Avatar, Disclaimer, Icon, RoomMeter, Section, Svg } from '../parts';
import { LastSafeDay, MoveRow } from './Plan';
import { setupGapText, setupGaps } from './memberFields';
import { FirstRunNotice } from './About';
import { SinceClose } from './SinceClose';
import { isMarked } from '../../engine/family';
import { heldLine, visibleGapCount } from '../warnings';
import { isBondLike } from '../../engine/isin';
import { rememberOrigin } from '../expand';
import { useOnboarding } from '../onboarding';
import { Onboarding } from './Onboarding';
import { Figure } from '../Figure';
import { homeHeadline, homeMoves, movesNotDone, planView } from '../plan';
import { Basket } from './Savings';

export function SampleBanner() {
  const { state, update, go, toast } = useApp();
  if (!state.isSample) return null;
  return (
    <div className="banner" role="status">
      <span className="grow">You are looking at a <strong>sample family</strong>. Start your own to import your statements; the files are read in this browser and never uploaded.</span>
      <button className="btn sm primary" type="button" onClick={() => { update(() => startOwnFamily()); go('home'); toast('Sample cleared. Start with you, then add your family.'); }}>
        Start my own family
      </button>
    </div>
  );
}

export function Home({ days }: { days: number }) {
  const { state, fam, asOf, cloud, viewing } = useApp();
  const onboarding = useOnboarding();

  if (viewing && state.members.length === 0) return <div className="sheet empty"><p>This family has no members yet.</p></div>;
  if (!viewing && onboarding) return <Onboarding />;

  const { totals } = fam;
  const used = totals.limit - totals.freeRoom;
  const notDone = movesNotDone(fam.moves, state.done, state.recommendations);
  // Moves on old data are left out of the figures, as on the Plan headline.
  const open = notDone.filter((m) => !isMarked(m));
  const leftOut = notDone.length - open.length;
  // The same figure as the Plan headline (#108): counted moves only, done or not.
  const view = planView(fam, state.recommendations);
  const family = state.isSample ? 'Mehta family' : 'Your family';
  const head = homeHeadline(view, { family, isSample: state.isSample, rules: fam.rules, ended: days < 0 });
  const uncertain = fam.totals.uncertainLots;
  const gaps = setupGaps(state.members, asOf);
  const toCheck = new Set(fam.members.flatMap((v) => v.holdings.filter((h) => h.taxType === 'check' && !isBondLike(h.isin)).map((h) => h.isin))).size;
  const unchecked = fam.members.reduce((a, v) => a + v.year.unchecked, 0);
  const adjusted = new Set(fam.brokerAdjustments.map((a) => a.memberId)).size;
  // Only the gaps the member pages show: this year's, not covered by a Tax P&L, one per share.
  const warnings = visibleGapCount(fam.ledger.warnings, fam.rules, state.brokerSummaries);
  const unpriced = fam.members.flatMap((v) => v.holdings).filter((h) => h.price == null).length;

  return (
    <>
      <SampleBanner />
      <header className="home-head">
        <div className="home-kicker">
          <span className="kicker">{family} · {fam.rules.label}</span>
          <span className={`chip time ${days <= 30 ? 'urgent' : ''}`}>
            <Svg size={15}>{Icon.clock}</Svg>
            {days >= 0 ? `${days} days left` : `${fam.rules.label} has ended`}
          </span>
        </div>
        <div className="home-title">
          <h1>
            {!head ? family : (
              <>
                {head.lead}
                <Figure className="good" value={head.figure} say={head.say}>{inr(head.figure)}</Figure>
                {head.tail}
              </>
            )}
          </h1>
          {head && <Basket v={view} size={64} quiet />}
        </div>
        {leftOut > 0 && (
          <p className="small muted">
            {leftOut === 1 ? 'Leaves out 1 move that rests on old data. See the plan.' : `Leaves out ${leftOut} moves that rest on old data. See the plan.`}
          </p>
        )}
      </header>
      <FirstRunNotice />

      {cloud.session && !state.isSample && !state.alerts?.seasonHelp && !state.alerts?.chosen && (
        <p className="small" role="note"><a href="#account">Turn on harvest season help (Account)</a></p>
      )}
      <LastSafeDay />
      <div className="grid-2">
        <section className="stack" style={{ gap: 14 }}>
          <div className="room-card" aria-labelledby="room-h">
            <span id="room-h" className="room-label">Tax-free room left this year</span>
            <Figure className="room-num" value={totals.freeRoom} say={`Tax-free room left this year is now ${inr(totals.freeRoom)}`}>{inr(totals.freeRoom)}</Figure>
            <div className="room-seg" role="img" aria-label={`Free room by member, and ${inr(used)} already used`}>
              {fam.members.map((v) => v.plan.room.free > 0 && (
                <span key={v.member.id} style={{ flexGrow: v.plan.room.free }} title={`${v.member.name}: ${inr(v.plan.room.free)}`} />
              ))}
              {used > 0 && <span className="used" style={{ flexGrow: used }} title={`${inr(used)} used`} />}
            </div>
            <p className="small">
              {inr(fam.rules.ltcgExemption)} a person each year{used > 0 ? `; ${inr(used)} already used` : ''}.
              {totals.bonusFree > 0 && <> Plus <strong className="fig">{inr(totals.bonusFree)}</strong> of unused basic exemption that low-income members can set against gains.</>}
            </p>
          </div>
          <a className="btn cta block" href="#plan">See the plan <Svg size={18}>{Icon.arrow}</Svg></a>
        </section>

        <Section title="Room by member" id="mem-h" action={<a href="#family" className="small link-action" style={{ fontWeight: 600, textDecoration: 'none' }}>Manage</a>}>
          <div className="sheet"><div className="stagger">
            {fam.members.map((v, i) => (
              <a key={v.member.id} className="li" href={`#member-${v.member.id}`} onClick={(e) => rememberOrigin(v.member.id, e.currentTarget.querySelector('.av'))}>
                <Avatar member={v.member} index={i} />
                <span className="grow stack" style={{ gap: 6 }}>
                  <span className="row-between"><span style={{ fontWeight: 600 }}>{v.member.name}</span><span className="fig good">{inr(v.plan.room.free)}</span></span>
                  <RoomMeter used={v.year.room.used} planned={v.planned.roomUsed} free={v.plan.room.free} bonus={v.plan.bonus.free} />
                  <span className="tiny muted">
                    {v.year.room.used > 0 ? `${inr(v.year.room.used)} used` : 'Nothing used yet'}
                    {v.planned.roomUsed > 0 ? ` · ${inr(v.planned.roomUsed)} for planned sales` : ''}
                    {v.holdings.length === 0 ? ' · no holdings' : ltLabel(v.holdings.reduce((a, h) => a + h.ltGain, 0))}
                    {v.plan.bonus.free > 0 ? ` · +${inrShort(v.plan.bonus.free)} bonus room` : ''}
                  </span>
                </span>
              </a>
            ))}
          </div></div>
        </Section>
      </div>

      <SinceClose />

      {gaps.length > 0 && (
        <div className="banner" role="status">
          <span className="grow">{setupGapText(gaps)}</span>
          <a className="btn sm primary" href="#setup">Finish family setup</a>
        </div>
      )}

      {(toCheck > 0 || unchecked > 0 || fam.heldMembers.length > 0) && (
        <div className="banner warn" role="status">
          <span className="grow">
            {toCheck > 0 && <>{toCheck} {toCheck === 1 ? 'fund needs' : 'funds need'} a tax type checked before they get moves. </>}
            {unchecked > 0 && <>Includes gains on holdings still to check, counted at the highest tax they could mean for now. </>}
            {fam.heldMembers.length > 0 && <>{heldLine(fam.members.filter((v) => fam.heldMembers.includes(v.member.id)).map((v) => v.member.name))} </>}
            Open the member pages to check them.
          </span>
        </div>
      )}

      {(warnings > 0 || unpriced > 0 || uncertain > 0 || adjusted > 0) && (
        <div className="banner warn" role="status">
          <span className="grow">
            {warnings > 0 && <>{warnings} {warnings === 1 ? 'share was' : 'shares were'} sold this year beyond the purchase history, so {warnings === 1 ? 'its' : 'their'} gain is left out. </>}
            {unpriced > 0 && <>{unpriced} {unpriced === 1 ? 'holding has' : 'holdings have'} no current price, so their gains are not counted. </>}
            {adjusted > 0 && <>Booked gains for {adjusted} {adjusted === 1 ? 'member use' : 'members use'} the broker&rsquo;s tax P&amp;L because some purchase history is missing. </>}
            {uncertain > 0 && <>{uncertain} {uncertain === 1 ? 'lot has' : 'lots have'} an estimated purchase date or no 31 Jan 2018 value, so no moves use {uncertain === 1 ? 'it' : 'them'}. </>}
            Import more statements or add prices on the member pages.
          </span>
        </div>
      )}

      <Section title="Act before it lapses" id="act-h" action={<a href="#plan" className="small link-action" style={{ fontWeight: 600, textDecoration: 'none' }}>All {fam.moves.length} moves</a>}>
        {notDone.length === 0 ? (
          <div className="sheet empty"><p>No moves left. Every member's room is used or there are no long-term gains to harvest.</p></div>
        ) : (
          <div className="sheet">{homeMoves(notDone).map((m) => <MoveRow key={m.id} move={m} />)}</div>
        )}
        <Disclaimer />
      </Section>
    </>
  );
}
