import { useState } from 'react';
import { isBondLike } from '../../engine/isin';
import { newlyKnownFunds } from '../../engine/market';
import { fundsToCheck, type FundToCheck } from '../fundsToCheck';
import type { TaxType } from '../../engine/types';
import { useApp } from '../app-context';
import { UnknownTermRow, useOpenUnknownTerms } from './UnknownTerms';

const LABEL: Record<TaxType, string> = { equity: 'Equity', slab: 'Slab rate', other_lt: 'Long-term 12.5%', interest: 'Interest', exempt: 'Tax-free', check: 'Check' };

/** A small label for how a holding's gains are taxed. */
export function TaxTypeChip({ taxType }: { taxType: TaxType }) {
  return <span className={`chip ${taxType === 'check' ? 'time' : ''}`} style={{ fontSize: 12, padding: '1px 8px' }}>{LABEL[taxType]}</span>;
}

const CHOICES: Array<[TaxType, string, string]> = [
  ['equity', 'Equity', 'At least 65% in Indian shares (incl. hedged): 20% short-term, 12.5% long-term above ₹1.25 L.'],
  ['other_lt', 'Long-term 12.5%', 'Between 35% and 65% in Indian shares, gold or overseas: slab rate under the holding period, 12.5% after, no ₹1.25 L exemption.'],
  ['slab', 'Slab rate', 'Mostly debt: taxed at your slab rate however long you hold.'],
];

/** Why a suggestion is made (design §4): a fact, never advice. */
const WHY: Record<NonNullable<FundToCheck['suggested']>['why'], string> = {
  fof: 'A fund of ordinary equity funds is not taxed as equity.',
  overseas: 'Funds that invest abroad are not taxed as equity.',
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (ym: string) => { const [y, m] = ym.split('-'); return `${MONTHS[Number(m) - 1] ?? ''} ${y}`.trim(); };

/** The three choices, one button each; what each means is in its tooltip. */
function Choices({ row, pick }: { row: FundToCheck; pick: (t: TaxType) => void }) {
  return (
    <>
      <div className="seg-ctl" role="group" aria-label={`How ${row.name} is taxed`}>
        {CHOICES.map(([t, label, help]) => (
          <button key={t} type="button" title={help} aria-pressed={false} onClick={() => pick(t)}>{label}</button>
        ))}
      </div>
      <span className="tiny muted">The fund&rsquo;s SID has a Taxation section that says which.</span>
    </>
  );
}

function FundRow({ row }: { row: FundToCheck }) {
  const { update } = useApp();
  const [different, setDifferent] = useState(false);
  const pick = (t: TaxType) => update((s) => ({ ...s, taxTypeOverrides: { ...s.taxTypeOverrides, [row.isin]: t } }));
  // Using the curated entry takes the family's pick away, so the cited entry applies (design §1 precedence).
  const useCurated = () => update((s) => { const { [row.isin]: _, ...rest } = s.taxTypeOverrides; return { ...s, taxTypeOverrides: rest }; });
  return (
    <div className="stack" style={{ gap: 6 }}>
      <strong>{row.name}</strong>
      <span className="tiny muted">{row.sold ? 'Sold this tax year · ' : ''}{row.category ?? 'Category not known'}</span>
      {row.curated ? (
        <>
          <span className="small">
            The fund&rsquo;s {row.curated.doc} says <TaxTypeChip taxType={row.curated.taxType} /> (read {monthLabel(row.curated.read)}). You chose <TaxTypeChip taxType={row.pick ?? 'check'} />.
            {row.heldBack ? ' Until this is settled it is taxed as you chose, but gets no harvest or other equity moves.' : ''}
          </span>
          <div><button type="button" className="btn sm" onClick={useCurated}>Use {LABEL[row.curated.taxType]}</button></div>
        </>
      ) : row.suggested && !different ? (
        <>
          <span className="small">Looks like <TaxTypeChip taxType={row.suggested.taxType} />. {WHY[row.suggested.why]}</span>
          <div className="seg-ctl" role="group" aria-label={`Is ${row.name} taxed as ${LABEL[row.suggested.taxType]}?`}>
            <button type="button" aria-pressed={false} onClick={() => pick(row.suggested!.taxType)}>That&rsquo;s right</button>
            <button type="button" aria-pressed={false} onClick={() => setDifferent(true)}>It&rsquo;s different</button>
          </div>
        </>
      ) : <Choices row={row} pick={pick} />}
    </div>
  );
}

/**
 * Funds held or sold this tax year whose tax type could not be worked out from AMFI's category (e.g. balanced
 * advantage, multi-asset, fund of funds), and family picks a curated entry disagrees with (design §3-§5, #91). A
 * suggestion is applied only when the family confirms it; the choice is kept as their override.
 */
export function FundsToCheck({ memberId }: { memberId: string }) {
  const { fam } = useApp();
  const v = fam.members.find((x) => x.member.id === memberId);
  const rows = fundsToCheck(fam, memberId);
  // Gold bonds and bonds have no scheme document to pick from: they are listed, never given the fund picker.
  const bonds = (v?.holdings ?? []).filter((h) => h.taxType === 'check' && isBondLike(h.isin));
  // Sales with an unknown buy date are listed here too while this area shows (spec §5, "Needs checking").
  const unknown = useOpenUnknownTerms(memberId);
  if (!rows.length && !bonds.length) return null;
  const unanswered = rows.some((r) => !r.curated);
  return (
    <section className="sheet pad stack" aria-labelledby="check-h" style={{ borderColor: 'var(--time)' }}>
      <h2 id="check-h">{rows.length ? 'Funds to check' : 'Gold bonds and bonds'}</h2>
      {unanswered && <p className="small muted">How these funds are taxed depends on what they hold. Until you answer, their gains are taxed at slab rate here and they get no moves.</p>}
      {rows.map((r) => <FundRow key={r.isin} row={r} />)}
      {bonds.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          {rows.length > 0 && <strong>Gold bonds and bonds</strong>}
          <p className="small muted">{bonds.map((h) => h.name).join(', ')}: shown as held. Their tax isn&rsquo;t worked out here yet, so they get no moves, and any gain on them this year is counted at the highest tax it could mean for now.</p>
        </div>
      )}
      {unknown.length > 0 && (
        <div className="sheet" aria-label="Sales to check">
          {unknown.map((s) => <UnknownTermRow key={`${s.account}|${s.isin}|${s.sellDate}`} sale={s} needsChecking />)}
        </div>
      )}
    </section>
  );
}

/**
 * Device-only memory of member and fund pairs already named in the notice below, as short hashes rather than plain ISINs.
 * Not secret: public ISINs could be hashed to match them. It sits beside the device copy, whose key is stored on the device too (L5).
 */
const SEEN_KEY = 'fundTypesSeen-v2';
const hash = (isin: string) => { let h = 2166136261; for (const ch of isin) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return (h >>> 0).toString(36); };
const readSeen = (): string[] => { try { return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[]; } catch { return []; } };

/**
 * Names, once per member, the funds held or sold this year whose tax type the app now works out (a name rule or a curated SID entry,
 * Nov 2026). They were taxed at slab rate with no moves until now, so a member's tax figures can change, and go up when
 * the ₹12 L rebate was hiding a 12.5% gain (design §2, GUARDRAILS §3).
 */
export function NewlyKnownFunds({ memberId }: { memberId: string }) {
  const { fam } = useApp();
  const [seen, setSeen] = useState(readSeen);
  const v = fam.members.find((x) => x.member.id === memberId);
  const isins = new Set([
    ...(v?.holdings ?? []).map((h) => h.isin),
    ...fam.booked.filter((r) => r.memberId === memberId && r.sellDate >= fam.rules.start && r.sellDate <= fam.rules.end).map((r) => r.isin),
  ]);
  const secs = [...isins].map((i) => fam.securities.get(i)).filter((x) => x != null);
  const key = (isin: string) => hash(`${memberId}|${isin}`);
  const fresh = newlyKnownFunds(secs).filter((s) => !seen.includes(key(s.isin)));
  if (!fresh.length) return null;
  const dismiss = () => {
    const next = [...seen, ...fresh.map((s) => key(s.isin))];
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(next)); } catch { /* private mode: shows again next visit */ }
    setSeen(next);
  };
  const n = fresh.length;
  return (
    <div className="banner" role="status" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <strong>We now work out how {n === 1 ? 'this fund is' : `these ${n} funds are`} taxed.</strong>
      <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
        {fresh.map((s) => (
          <li key={s.isin}>{s.name}: <TaxTypeChip taxType={s.taxType} />{s.taxTypeSource === 'override' ? ' from the fund\u2019s own scheme document' : ' from its category and name'}</li>
        ))}
      </ul>
      <p className="tiny muted" style={{ margin: 0 }}>This is an estimate. If you used the app before this update, these funds were taxed at slab rate here and got no moves, so your tax figures may have changed. Gains taxed at 12.5% are not covered by the &#8377;12 L rebate, so tax can go up.</p>
      <div><button type="button" className="btn sm" onClick={dismiss}>Got it</button></div>
    </div>
  );
}
