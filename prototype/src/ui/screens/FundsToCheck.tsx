import { useState } from 'react';
import { isBondLike } from '../../engine/isin';
import { newlyKnownFunds } from '../../engine/market';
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

/**
 * Funds whose tax type could not be worked out from AMFI's category (e.g. balanced advantage, multi-asset, fund of
 * funds). The person checks the fund's factsheet and picks; the choice is kept as their override.
 */
export function FundsToCheck({ memberId }: { memberId: string }) {
  const { fam, update } = useApp();
  const v = fam.members.find((x) => x.member.id === memberId);
  const toCheck = (v?.holdings ?? []).filter((h) => h.taxType === 'check');
  // Gold bonds and bonds have no factsheet to pick from: they are listed, never given the fund picker.
  const list = toCheck.filter((h) => !isBondLike(h.isin));
  const bonds = toCheck.filter((h) => isBondLike(h.isin));
  // Sales with an unknown buy date are listed here too while this area shows (spec §5, "Needs checking").
  const unknown = useOpenUnknownTerms(memberId);
  if (!toCheck.length) return null;
  return (
    <section className="sheet pad stack" aria-labelledby="check-h" style={{ borderColor: 'var(--time)' }}>
      <h2 id="check-h">{list.length ? 'Funds to check' : 'Gold bonds and bonds'}</h2>
      {list.length > 0 && <p className="small muted">How these funds are taxed depends on what they hold. Until you pick, their gains are taxed at slab rate here and they get no moves. The fund&rsquo;s factsheet shows its equity share.</p>}
      {list.map((h) => {
        const sec = fam.securities.get(h.isin);
        return (
          <div key={h.isin} className="stack" style={{ gap: 6 }}>
            <strong>{h.name}</strong>
            <span className="tiny muted">{sec?.category ?? 'Category not known'}</span>
            <div className="seg-ctl" role="group" aria-label={`How ${h.name} is taxed`}>
              {CHOICES.map(([t, label, help]) => (
                <button key={t} type="button" title={help} aria-pressed={false}
                  onClick={() => update((s) => ({ ...s, taxTypeOverrides: { ...s.taxTypeOverrides, [h.isin]: t } }))}>{label}</button>
              ))}
            </div>
            <ul className="tiny muted" style={{ margin: 0, paddingLeft: 18 }}>{CHOICES.map(([t, label, help]) => <li key={t}><strong>{label}:</strong> {help}</li>)}</ul>
          </div>
        );
      })}
      {bonds.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          {list.length > 0 && <strong>Gold bonds and bonds</strong>}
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
