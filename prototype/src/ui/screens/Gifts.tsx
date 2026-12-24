import { useRef, useState } from 'react';
import type { GiftInUse } from '../../engine/gifts';
import { clearGiftAnswer, setGiftAnswer } from '../../store';
import { useApp } from '../app-context';
import { dateLabel, inr, possessive, units, unitWord } from '../format';
import { Section } from '../parts';

/** "You" reads as "you" mid-sentence. */
const mid = (name: string) => (name.trim().toLowerCase() === 'you' ? 'you' : name);
const whose = (name: string) => (mid(name) === 'you' ? 'your' : possessive(name));

/**
 * "Did A gift these to B?" for one member, as giver or receiver, and the answers already given (#31). A yes gives the
 * receiver the giver's cost and buy dates; the giver's booked figures don't change yet, and the answer says so.
 */
export function Gifts({ memberId }: { memberId: string }) {
  const { fam, state, update, nameOf } = useApp();
  const [said, setSaid] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const mine = (g: { fromId: string; toId: string }) => g.fromId === memberId || g.toId === memberId;
  const open = fam.gifts.open.filter(mine);
  const answers = state.giftAnswers.filter(mine);
  if (!open.length && !answers.length && !said) return null;

  const share = (isin: string) => fam.securities.get(isin)?.name ?? isin;
  const count = (g: { isin: string; qty: number }) => `${units(g.qty)} ${unitWord(g.isin, g.qty)} of ${share(g.isin)}`;
  // The button pressed goes away: focus moves to the box, which says what happened.
  const after = (msg: string) => { setSaid(msg); box.current?.focus(); };
  const undated = (g: GiftInUse) => fam.members.find((m) => m.member.id === g.toId)?.holdings.find((h) => h.isin === g.isin)?.lots.some((l) => l.giftId === g.id && !l.certain);
  const answerLines = (a: (typeof answers)[number]): string[] => {
    const from = nameOf(a.fromId), to = nameOf(a.toId), g = fam.gifts.used.find((x) => x.answer === a);
    if (!a.gift) return [`You said ${mid(from)} didn't gift ${count(a)} to ${mid(to)}.`];
    if (!g) return [`You said ${mid(from)} gifted ${count(a)} to ${mid(to)}. The files here don't show it now, so the answer isn't used.`];
    return [
      `${from} gifted ${count(a)} to ${mid(to)}.${undated(g) ? '' : ` ${possessive(to)} cost and buy dates for them are ${whose(from)}.`}${g.brokerCost ? ` ${possessive(to)} broker shows ${inr(g.brokerCost)} as the cost.` : ''}`,
      ...(undated(g) ? [`We can't tell when some of these were given or which purchases they came from, so the plan leaves out units we can't be sure of. ${possessive(from)} tax P&L would date the gift.`] : []),
      ...(g.clubbedTo ? [g.clubbedMaybe
        ? `If ${mid(to)} is ${whose(from)} son's wife, a gain on them counts as ${whose(nameOf(g.clubbedTo))} income. The app can't tell, so it suggests no move on them and counts a gain for both. A loss is left out: check it with your CA.`
        : `A gain on them counts as ${whose(nameOf(g.clubbedTo))} income, and the app counts it there. A loss is left out, so ask your CA about one. The plan suggests no move on them.`] : []),
      g.booked
        ? `${possessive(from)} tax P&L lists this as a sale, and ${whose(from)} booked figures still count it.`
        : `If ${whose(from)} tax P&L lists this as a sale, ${whose(from)} booked figures still count it.`,
    ];
  };

  return (
    <Section title="Gifts in the family" id="gifts-h">
      <div className="sheet" ref={box} tabIndex={-1} aria-label="Gifts in the family">
        <p role="status" className={said ? 'li small' : undefined}>{said}</p>
        {open.map((g) => {
          const from = nameOf(g.fromId), to = nameOf(g.toId);
          const { toAccount: _a, booked: _b, ...key } = g;
          const answer = (gift: boolean) => {
            update((s) => setGiftAnswer(s, { ...key, gift }));
            after(gift ? `Saved. ${possessive(to)} cost and buy dates for ${share(g.isin)} are now ${whose(from)}.` : 'Saved. Nothing changes in the figures.');
          };
          return (
            <div className="li" key={`${g.fromId}|${g.fromAccount}|${g.toId}|${g.isin}|${g.date}|${g.qty}`} style={{ flexWrap: 'wrap', gap: 8 }}>
              <div className="grow small stack" style={{ minWidth: 220, gap: 4 }}>
                <p style={{ fontWeight: 600 }}>Did {mid(from)} gift {count(g)} to {mid(to)}?</p>
                <p>
                  {g.booked ? `${possessive(from)} tax P&L shows them sold on ${dateLabel(g.date)}` : `They left ${whose(from)} account by ${dateLabel(g.date)}`}, and {whose(to)} account shows units that {whose(to)} own trades don&rsquo;t explain.
                </p>
                <p className="muted">A gift isn&rsquo;t a sale for tax: {whose(from)} cost and buy dates carry on.</p>
              </div>
              <span className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button className="btn sm" type="button" onClick={() => answer(true)}>Yes, a gift</button>
                <button className="btn sm" type="button" onClick={() => answer(false)}>No, sold and bought</button>
              </span>
            </div>
          );
        })}
        {answers.map((a) => (
          <div className="li" key={`a|${a.fromId}|${a.fromAccount}|${a.toId}|${a.isin}|${a.date}|${a.qty}`} style={{ gap: 8 }}>
            <div className="grow small stack" style={{ gap: 4 }}>{answerLines(a).map((l, i) => <p key={l} className={i ? 'muted' : undefined}>{l}</p>)}</div>
            <button className="btn sm ghost" type="button" aria-label={`Change the answer about ${share(a.isin)}`} onClick={() => { update((s) => clearGiftAnswer(s, a)); after('Answer removed.'); }}>Change</button>
          </div>
        ))}
      </div>
    </Section>
  );
}
