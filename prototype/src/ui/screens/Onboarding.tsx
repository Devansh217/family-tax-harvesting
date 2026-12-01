import { useEffect, useRef, useState } from 'react';
import { m as motion } from 'motion/react';
import type { Member } from '../../engine/types';
import { sampleState } from '../../sample';
import { removeMember, startOwnFamily } from '../../store';
import { useApp } from '../app-context';
import { Figure } from '../Figure';
import { inr, RELATIONS } from '../format';
import { DUR, fade, Presence, SPRING, useInstant } from '../motion';
import { CHIPS, chipMember, familyRoom, isHalfFilled, whatIsMissing, type ChipKind } from '../onboarding';
import { Avatar } from '../parts';
import { FirstRunNotice } from './About';
import { PersonFields } from './memberFields';

// "Just me for now" hides this screen until the next reload; nothing is saved for it.
let skipped = false;
export const onboardingSkipped = () => skipped;
// How many Onboarding screens are mounted. StrictMode mounts twice in development, so a drop on unmount waits a
// tick and only runs once none is left.
let mounted = 0;

/** Start with you, then add your family: who is in the family, and how much tax-free room that brings. */
export function Onboarding() {
  const { state, update, go, indexOf, asOf, fam, toast } = useApp();
  const still = useInstant();
  // Which chip made each card, for its label ("Mom" and "Dad" are both "parent" once saved).
  const [kinds, setKinds] = useState<Record<string, ChipKind>>({});

  // A signed-in family starts empty: add "You" once, keeping anything else already set (the notice, alerts).
  useEffect(() => {
    if (state.members.length === 0) update((s) => (s.members.length ? s : { ...s, members: startOwnFamily().members }));
  }, [state.members.length, update]);

  const me = state.members.find((x) => x.relation === 'self');
  const rules = fam.rules;
  const room = familyRoom(state.members.length, rules);
  const missing = whatIsMissing(state.members, me?.id, asOf);
  // A card is only kept with its fields filled in: leaving this screen any way (Continue, "Just me for now", the tab
  // bar) drops the half-filled ones. The sample family replaces everything, so it is left alone.
  const updateRef = useRef(update);
  updateRef.current = update;
  useEffect(() => {
    mounted += 1;
    return () => {
      mounted -= 1;
      setTimeout(() => {
        if (mounted > 0) return;
        updateRef.current((s) => (s.isSample ? s : s.members.filter((x) => x.relation !== 'self' && isHalfFilled(x)).reduce((acc, x) => removeMember(acc, x.id), s)));
      }, 0);
    };
  }, []);
  // A new card's first field takes focus, so the keyboard carries on from the card just added.
  const [focusId, setFocusId] = useState<string | null>(null);
  useEffect(() => {
    if (!focusId) return;
    document.querySelector<HTMLElement>(`[data-card="${focusId}"] input, [data-card="${focusId}"] select`)?.focus();
    setFocusId(null);
  }, [focusId]);
  const addHeading = useRef<HTMLHeadingElement>(null);
  // A one-off chip goes once its card exists. After a reload the chip a card came from is gone, so read the cards:
  // one spouse, one HUF, and Mom and Dad both gone once two parents are there.
  const parents = state.members.filter((x) => x.relation === 'parent').length;
  const present = (k: ChipKind) => state.members.some((x) => kinds[x.id] === k)
    || (k === 'spouse' && state.members.some((x) => x.relation === 'spouse'))
    || (k === 'huf' && state.members.some((x) => x.type === 'huf'))
    || ((k === 'mom' || k === 'dad') && parents >= 2);

  const put = (next: Member) => update((s) => ({ ...s, members: s.members.map((x) => (x.id === next.id ? next : x)) }));
  const add = (k: ChipKind) => {
    const n = chipMember(k);
    setKinds((ks) => ({ ...ks, [n.id]: k }));
    update((s) => ({ ...s, members: [...s.members, n] }));
    setFocusId(n.id);
  };
  // Removing is one tap, so it can be undone; focus goes to the add section, as the button it was on is gone.
  const remove = (x: Member) => {
    const before = state.members;
    update((s) => removeMember(s, x.id));
    addHeading.current?.focus();
    toast(`${x.name.trim() || labelOf(x)} removed`, { label: 'Undo', run: () => update((s) => ({ ...s, members: before })) });
  };
  const labelOf = (x: Member) => (x.relation === 'self' ? 'You' : kinds[x.id] ? CHIPS.find((c) => c.kind === kinds[x.id])!.label : x.type === 'huf' ? 'Family HUF' : RELATIONS[x.relation]);

  return (
    <>
      <FirstRunNotice />
      <header className="stack" style={{ gap: 8 }}>
        <h1>Start with you, then add your family</h1>
        <p>Each person, and a family HUF, can take up to {inr(rules.ltcgExemption)} of long-term gains tax-free every year. Everyone you add brings their own room.</p>
      </header>

      <div className="stack" style={{ gap: 12 }}>
        <Presence initial={false} mode="popLayout">
          {state.members.map((x) => (
            <motion.section
              key={x.id}
              data-card={x.id}
              layout="position"
              className="sheet pad stack"
              style={{ gap: 12 }}
              aria-label={labelOf(x)}
              initial={still ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0, transition: still ? fade(0, true) : SPRING.snappy }}
              exit={{ opacity: 0, transition: fade(DUR.out, still) }}
              transition={SPRING.snappy}
            >
              <div className="row" style={{ gap: 10 }}>
                <Avatar member={x.name.trim() ? x : { ...x, name: labelOf(x) }} index={indexOf(x.id)} />
                <strong className="grow">{labelOf(x)}</strong>
                {x.relation !== 'self' && (
                  <button className="btn ghost" type="button" aria-label={`Remove ${x.name.trim() || labelOf(x)}`} onClick={() => remove(x)}>×</button>
                )}
              </div>
              <PersonFields compact member={x} onChange={put} members={state.members} managerId={me?.id} asOf={asOf} />
            </motion.section>
          ))}
        </Presence>
      </div>

      <section className="stack" style={{ gap: 10 }} aria-labelledby="add-h">
        <h2 id="add-h" ref={addHeading} tabIndex={-1}>Who else is in the family?</h2>
        {!state.ackGuidance && <p className="small muted">Read &ldquo;Before you start&rdquo; above first.</p>}
        <div className="row wrap" style={{ gap: 8 }}>
          {CHIPS.map((c) => (
            <button key={c.kind} className="btn" type="button" disabled={!state.ackGuidance || (c.once && present(c.kind))} onClick={() => add(c.kind)}>+ {c.label}</button>
          ))}
        </div>
      </section>

      <section className="hero" aria-labelledby="room-start-h">
        <h2 id="room-start-h" className="hero-line">
          Up to <Figure className="hero-figure" value={room} say={`Up to ${inr(room)} of tax-free room for the family`}>{inr(room)}</Figure> of tax-free room for the family
        </h2>
        <p className="small muted" style={{ marginTop: -10 }}>before any gains already booked this year</p>
        <div className="stackbar" role="img" aria-label={`${state.members.length} ${state.members.length === 1 ? 'member' : 'members'}, ${inr(rules.ltcgExemption)} each`}>
          {state.members.map((x, i) => (
            <span key={x.id} className={i % 2 ? 'alt' : undefined} style={{ flexBasis: `${100 / state.members.length}%` }}>
              {(x.name.trim() || labelOf(x)).charAt(0).toUpperCase()}
            </span>
          ))}
        </div>
        {missing && <p className="small muted" role="status">{missing}</p>}
        {state.members.length > 1 && <button className="btn primary block" type="button" disabled={!!missing} onClick={() => go('import')}>Continue</button>}
        <div className="row wrap" style={{ justifyContent: 'center', gap: 8 }}>
          <button className="btn ghost" type="button" onClick={() => { skipped = true; go('import'); }}>Just me for now</button>
          <button className="btn" type="button" onClick={() => update(() => sampleState())}>
            {state.members.length > 1 ? 'Show the sample family instead (replaces these cards)' : 'Show the sample family'}
          </button>
        </div>
      </section>
    </>
  );
}
