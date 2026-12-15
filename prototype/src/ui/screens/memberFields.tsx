import { useState } from 'react';
import { ageOn } from '../../engine/dates';
import { m as motion } from 'motion/react';
import { bandInRegime, FY_2026_27, incomeBands, rulesFor, incomeTotal, normalIncomeOf, rebateEligible, slabRate, type IncomeBand } from '../../engine/rules';
import { DUR, fade, Presence, useInstant } from '../motion';
import type { IncomeKind, IncomeSource, ISODate, Member } from '../../engine/types';
import type { TaxRules } from '../../engine/rules';
import { useApp } from '../app-context';
import { autoLink, linkChoices, linkProblems, linkSummary } from '../../engine/links';
import { inrShort, RELATIONS } from '../format';
import { MoneyInput } from '../MoneyInput';

/** Shared by the setup steps and the Family page's member form, so both edit the same fields the same way. */
interface Props { member: Member; onChange: (m: Member) => void }


export const isAdult = (m: Member, asOf: ISODate) => m.type !== 'huf' && ageOn(m, asOf) >= 18;
export const isMinor = (m: Member, asOf: ISODate) => m.type !== 'huf' && ageOn(m, asOf) < 18;

/** The consent tick for a member: a child's needs their parent or guardian (DPDP Act); none for the manager or an HUF. */
export function consentLabel(m: Member, managerId: string | undefined, asOf: ISODate): string | null {
  if (!managerId || m.id === managerId || m.type === 'huf') return null;
  const name = m.name.trim() || 'this member';
  return isMinor(m, asOf) ? `I'm ${name}'s parent or guardian and agree to their data being included` : `${m.name.trim() || 'They'} agreed to be included`;
}
/** An adult still missing what the tax figures need: a date of birth, an income (even "none"), or both. */
export interface SetupGap { member: Member; dob: boolean; income: boolean }

/**
 * The adults setup still has to ask about, in family order; setup is finished when this is empty. "Not sure" leaves
 * income missing (it is `undefined`), so it keeps the Home banner: the engine then assumes the top slab.
 */
export function setupGaps(members: Member[], asOf: ISODate): SetupGap[] {
  return members.filter((m) => isAdult(m, asOf) && (!m.dob || m.income === undefined))
    .map((m) => ({ member: m, dob: !m.dob, income: m.income === undefined }));
}

const andList = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** One line naming who is missing what: "Still to add so the tax figures are right: Ravi's income." */
export function setupGapText(gaps: SetupGap[]): string {
  const items = gaps.map((g) => `${g.member.name.trim() || 'an unnamed member'}'s ${g.dob && g.income ? 'date of birth and income' : g.dob ? 'date of birth' : 'income'}`);
  return `Still to add so the tax figures are right: ${andList(items)}.`;
}

/** Step 1: who the person is and how they are linked to the others. */
/**
 * `compact` (the onboarding cards) asks only what the first screen needs: name, date of birth, "Lives in India", the
 * HUF's members and consent. Relation comes from the chip; type, PAN and links stay on the Family page.
 */
export function PersonFields({ member: m, onChange, members, managerId, asOf, compact }: Props & { members: Member[]; managerId: string | undefined; asOf: ISODate; compact?: boolean }) {
  const f = `p-${m.id}`;
  const others = members.filter((x) => x.id !== m.id && x.type !== 'huf');
  const set = (patch: Partial<Member>) => onChange({ ...m, ...patch });
  // The links as they will be once saved: auto-linking runs on every change to the members.
  const linked = autoLink(members.some((x) => x.id === m.id) ? members.map((x) => (x.id === m.id ? m : x)) : [...members, m]);
  const lm = linked.find((x) => x.id === m.id)!;
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="form-grid">
        <label className="field" htmlFor={`${f}-name`}>Name<input id={`${f}-name`} value={m.name} onChange={(e) => set({ name: e.target.value })} required /></label>
        {!compact && (
          <label className="field" htmlFor={`${f}-type`}>A person or an HUF
            <select id={`${f}-type`} value={m.type ?? 'person'} onChange={(e) => set({ type: e.target.value as 'person' | 'huf' })}>
              <option value="person">Person</option><option value="huf">HUF (Hindu undivided family)</option>
            </select>
          </label>
        )}
        {m.type !== 'huf' && (
          <>
            {!compact && <label className="field" htmlFor={`${f}-rel`}>Relation to you
              <select id={`${f}-rel`} value={m.relation} onChange={(e) => set({ relation: e.target.value as Member['relation'] })}>
                {Object.entries(RELATIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>}
            <label className="field" htmlFor={`${f}-dob`}>Date of birth
              <input id={`${f}-dob`} type="date" value={m.dob ?? ''} max={asOf} onChange={(e) => set({ dob: e.target.value || undefined, age: e.target.value ? ageOn({ age: m.age, dob: e.target.value }, asOf) : m.age })} />
            </label>
          </>
        )}
        {!compact && <label className="field" htmlFor={`${f}-pan`}>PAN, last 4 characters
          <input id={`${f}-pan`} value={m.panLast4 ?? ''} maxLength={4} autoComplete="off" inputMode="text" placeholder="e.g. 234F"
            onChange={(e) => { const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4); set({ panLast4: v || undefined }); }} />
        </label>}
      </div>
      {!compact && m.type !== 'huf' && <LinkFields member={m} linked={lm} linkedAll={linked} set={set} f={f} />}
      {m.type === 'huf' && (
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ padding: 0, marginBottom: 4 }}>Members of the HUF</legend>
          <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
            {others.map((x) => (
              <label key={x.id} className="row small" style={{ gap: 6 }}>
                <input type="checkbox" checked={!!m.hufMemberIds?.includes(x.id)} onChange={() => set({ hufMemberIds: toggleIn(m.hufMemberIds, x.id) })} />{x.name || 'Unnamed'}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <label className="row small" style={{ gap: 6 }}>
        <input type="checkbox" checked={m.resident !== false} onChange={(e) => set({ resident: e.target.checked ? undefined : false })} />Lives in India (resident for tax)
      </label>
      {m.resident === false && <p className="tiny" style={{ color: 'var(--time)' }}>Non-residents are not covered yet: their figures may be wrong, and no gifts to them are suggested.</p>}
      {managerId && consentLabel(m, managerId, asOf) && (
        <label className="row small" style={{ gap: 6 }}>
          <input type="checkbox" checked={!!m.consent} onChange={(e) => set({ consent: e.target.checked ? { agreedAt: asOf, recordedBy: managerId } : undefined })} />
          {consentLabel(m, managerId, asOf)}{m.consent ? ` (${m.consent.agreedAt})` : ''}
        </label>
      )}
    </div>
  );
}

const toggleIn = (list: string[] | undefined, id: string) => (list?.includes(id) ? list.filter((x) => x !== id) : [...(list ?? []), id]);

/**
 * Spouse and parent links. "Relation to you" fills them in (engine/links.ts), so they show as one line; "Change links"
 * opens the fields, offering only choices that fit the relation. The first change by hand freezes this member's links.
 */
function LinkFields({ member: m, linked: lm, linkedAll, set, f }: { member: Member; linked: Member; linkedAll: Member[]; set: (p: Partial<Member>) => void; f: string }) {
  const choices = linkChoices(lm, linkedAll);
  const problems = linkProblems(lm, linkedAll);
  const problem = (field: 'spouse' | 'parents') => problems.filter((p) => p.field === field).map((p) => <p key={p.text} className="tiny" role="alert" style={{ color: 'var(--tax)', margin: 0 }}>{p.text}</p>);
  // Start from the links as shown, so changing one keeps the rest.
  const byHand = (patch: Partial<Member>) => set({ spouseId: lm.spouseId, parentIds: lm.parentIds, autoLinks: undefined, linksByHand: true, ...patch });
  const nameOf = (x: Member) => x.name || 'Unnamed';
  const needsHusband = choices.husbands.length > 1 && !lm.spouseId;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <p className="small" style={{ margin: 0 }}><span className="muted">Links: </span>{linkSummary(lm, linkedAll)}</p>
      {choices.husbands.length > 1 && (
        <label className="field" htmlFor={`${f}-husband`}>Whose wife?
          <select id={`${f}-husband`} value={lm.spouseId ?? ''} onChange={(e) => byHand({ spouseId: e.target.value || undefined })}>
            <option value="">{needsHusband ? 'Choose' : 'None in the family'}</option>
            {choices.husbands.map((x) => <option key={x.id} value={x.id}>{nameOf(x)}</option>)}
          </select>
        </label>
      )}
      {(choices.spouse.length > 0 || choices.parents.length > 0) && (
        <details open={problems.length > 0 || undefined}>
          <summary className="small">Change links</summary>
          <div className="stack" style={{ gap: 10, marginTop: 8 }}>
            {choices.spouse.length > 0 && choices.husbands.length <= 1 && (
              <label className="field" htmlFor={`${f}-spouse`}>Spouse
                <select id={`${f}-spouse`} value={lm.spouseId ?? ''} onChange={(e) => byHand({ spouseId: e.target.value || undefined })}>
                  <option value="">None in the family</option>
                  {choices.spouse.map((x) => <option key={x.id} value={x.id}>{nameOf(x)}</option>)}
                </select>
                {problem('spouse')}
              </label>
            )}
            {choices.parents.length > 0 && (
              <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend style={{ padding: 0, marginBottom: 4 }}>Parents in the family</legend>
                <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
                  {choices.parents.map((x) => (
                    <label key={x.id} className="row small" style={{ gap: 6 }}>
                      <input type="checkbox" checked={!!lm.parentIds?.includes(x.id)} onChange={() => { const next = toggleIn(lm.parentIds, x.id); byHand({ parentIds: next.length ? next : undefined }); }} />{nameOf(x)}
                    </label>
                  ))}
                </div>
                {problem('parents')}
              </fieldset>
            )}
            {m.linksByHand && (
              <button className="btn sm ghost" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => set({ linksByHand: undefined, autoLinks: undefined, spouseId: undefined, parentIds: undefined })}>Use links from &ldquo;Relation to you&rdquo;</button>
            )}
          </div>
        </details>
      )}
    </div>
  );
}

const KINDS: Array<[IncomeKind, string]> = [['salary', 'Salary'], ['pension', 'Pension'], ['interest', 'Interest'], ['rent', 'Rent'], ['business', 'Business'], ['other', 'Other']];

export type IncomeChoice = 'sources' | 'band' | 'none' | 'unknown';

const CHOICES: Array<[IncomeChoice, string]> = [['sources', 'Amounts'], ['band', 'Tax slab'], ['none', 'No income'], ['unknown', 'Not sure']];

/** The one line under the picked answer, saying what it means. */
export function incomeChoiceLine(choice: IncomeChoice, name: string): string {
  const n = name.trim();
  switch (choice) {
    case 'sources': return `Add each income ${n || 'they get'}${n ? ' gets' : ''} in a year. Salary and pension go in before the standard deduction, which the app takes off.`;
    case 'band': return `Pick the slab ${n ? `${n}’s` : 'their'} other income falls in after deductions. We read it at its top end, so tax-free room is never overstated.`;
    case 'none': return `${n || 'They'} ${n ? 'has' : 'have'} no salary, pension, interest, rent or business income: only investments.`;
    case 'unknown': return `Until you add it, we assume the top tax slab, so the figures may show more tax than ${n || 'they'} really ${n ? 'pays' : 'pay'}, and no harvest is suggested. If there is none, choose “No income”.`;
  }
}

/**
 * Under Amounts: the slab rate the plan uses for this income, from the same engine function (`slabRate`), which reads
 * income after deductions (#140). Says which deductions it took off: only the standard deduction, or more.
 */
export function planSlabLine(m: Member, r: TaxRules = FY_2026_27): string {
  const rate = slabRate(m, r) ?? 0.3;
  const n = m.name.trim();
  const gross = incomeTotal(m) ?? 0;
  const net = normalIncomeOf(m, r, r.end) ?? gross;
  const wages = (m.income ?? []).filter((s) => s.kind === 'salary' || s.kind === 'pension').reduce((a, s) => a + s.amount, 0);
  const afterStandard = gross - Math.min(wages, r.standardDeduction[m.regime]);
  const after = net === gross ? '' : net === afterStandard ? ' after the standard deduction' : ' after deductions';
  return `The plan uses the ${Math.round(rate * 100)}% slab rate for ${n ? `${n}’s` : 'this'} income${after}.`;
}

/**
 * The note under tax on gains when income is not entered or is the open top slab (#223). The figure is worked out at a
 * very high income (`UNKNOWN_INCOME`); just under a surcharge line, marginal relief takes almost every extra rupee, so
 * the tax there can be far higher, as it can just under the rebate line. The note names those lines and never calls the
 * figure the most it can be.
 */
export function vagueIncomeTaxLine(m: Member, r: TaxRules = FY_2026_27): string {
  const n = m.name.trim();
  const whose = n.toLowerCase() === 'you' ? 'your' : n ? `${n}’s` : 'this';
  // The new regime's surcharge stops at its cap, so a line past it changes nothing there.
  // Not entered, income may also sit just under the rebate line, where gains can cost the whole rebate. The open top
  // slab is above it.
  const rebate = m.income == null && rebateEligible(m) ? [inrShort(r.rebate[m.regime].limit)] : [];
  const lines = [...rebate, ...r.surcharge.bands.filter((b) => m.regime === 'old' || b.rate <= r.surcharge.newRegimeMax).map((b) => inrShort(b.over))];
  const list = lines.length > 1 ? `${lines.slice(0, -1).join(', ')} or ${lines.at(-1)}` : lines[0];
  const asAmounts = m.income == null ? '' : ' as amounts';
  return `Worked out as if ${whose} income were very high. Near ${list} of income it can be much higher. Add ${whose} income${asAmounts} for the real figure.`;
}

/** The member on another regime. A slab answer moves to that regime's list, never to a lower rate (`bandInRegime`). */
export function withRegime(m: Member, regime: Member['regime'], r: TaxRules = FY_2026_27): Member {
  const band = m.income?.find((s) => s.from === 'band');
  if (!band || regime === m.regime) return { ...m, regime };
  const b = bandInRegime(band.band ?? '', m, regime, r);
  return { ...m, regime, income: [{ kind: 'other', amount: b.assumed, from: 'band', band: b.label }] };
}

/**
 * Step 2: income sources (or a slab, or none), regime, and old-regime deductions. A member who hasn't answered
 * (`income === undefined`) starts with nothing pressed; the engine still assumes the top slab for them.
 */
export function IncomeFields({ member: m, onChange }: Props) {
  const rules = rulesFor(useApp().asOf);
  const f = `i-${m.id}`;
  const still = useInstant();
  const [perMonth, setPerMonth] = useState<Record<number, boolean>>({});
  const [regimeChoice, setRegimeChoice] = useState<'new' | 'old' | 'unsure'>(m.regime);
  // A press the saved income can't show: "Tax slab" before a slab is picked, or "Not sure". Both leave income unanswered.
  const [pressed, setPressed] = useState<IncomeChoice | null>(null);
  // Amounts set aside by another answer, so pressing "Amounts" again brings them back.
  const [kept, setKept] = useState<IncomeSource[]>([]);
  // The slab a regime change moved to, until the person picks one themselves.
  const [moved, setMoved] = useState<string | null>(null);
  const band = m.income?.find((s) => s.from === 'band');
  const sources = m.income?.filter((s) => s.from !== 'band') ?? [];
  const bands = incomeBands(m, rules);
  const setSources = (list: IncomeSource[]) => onChange({ ...m, income: list });
  const setBand = (b: IncomeBand) => onChange({ ...m, income: [{ kind: 'other', amount: b.assumed, from: 'band', band: b.label }] });
  const saved: IncomeChoice | null = m.income === undefined ? null : band ? 'band' : m.income.length === 0 ? 'none' : 'sources';
  const mode = saved ?? (pressed === 'band' || pressed === 'unknown' ? pressed : null);
  const pick = (c: IncomeChoice) => {
    setPressed(c);
    setMoved(null);
    if (c !== 'sources' && saved === 'sources') setKept(sources);
    if (c === 'sources') setSources(sources.length ? sources : kept.length ? kept : [{ kind: 'salary', amount: 0, from: 'manual' }]);
    // No slab is assumed for them: income stays unanswered until one is picked from the list.
    else if (c === 'band') { if (saved !== 'band') onChange({ ...m, income: undefined }); }
    else if (c === 'none') setSources([]);
    else onChange({ ...m, income: undefined });
  };
  const name = m.name.trim();
  return (
    <div className="stack" style={{ gap: 10 }}>
      <p id={`${f}-q`} className="small" style={{ margin: 0, fontWeight: 600 }}>How would you like to give {name ? `${name}’s` : 'their'} income? Pick one.</p>
      <div className="seg-ctl" role="group" aria-labelledby={`${f}-q`}>
        {CHOICES.map(([c, label]) => <button key={c} type="button" aria-pressed={mode === c} onClick={() => pick(c)}>{label}</button>)}
      </div>
      <Presence mode="wait" initial={false}>
        {mode && (
          <motion.p key={mode} className="small muted" style={{ margin: 0 }}
            initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={fade(DUR.cue, still)}>
            {incomeChoiceLine(mode, m.name)}
          </motion.p>
        )}
      </Presence>
      {mode === 'sources' && sources.map((s, i) => (
        <div key={i} className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
          <label className="field" htmlFor={`${f}-k${i}`}>Kind
            <select id={`${f}-k${i}`} value={s.kind} onChange={(e) => setSources(sources.map((x, j) => (j === i ? { ...x, kind: e.target.value as IncomeKind } : x)))}>
              {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className="field" htmlFor={`${f}-a${i}`}>{perMonth[i] ? 'Per month (₹)' : 'Per year (₹)'}
            <MoneyInput key={perMonth[i] ? 'm' : 'y'} id={`${f}-a${i}`} value={perMonth[i] ? Math.round(s.amount / 12) : s.amount}
              onValue={(p) => setSources(sources.map((x, j) => (j === i ? { ...x, amount: p * (perMonth[i] ? 12 : 1), from: 'manual' } : x)))} />
          </label>
          <button className="btn sm" type="button" onClick={() => setPerMonth({ ...perMonth, [i]: !perMonth[i] })}>{perMonth[i] ? 'Per year' : 'Per month'}</button>
          <button className="btn sm ghost" type="button" style={{ color: 'var(--tax)' }} onClick={() => setSources(sources.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      {mode === 'sources' && <button className="btn sm" type="button" onClick={() => setSources([...sources, { kind: 'interest', amount: 0, from: 'manual' }])}>Add another income</button>}
      {mode === 'sources' && sources.some((s) => s.amount > 0) && <p className="small" style={{ margin: 0 }}>{planSlabLine(m, rules)}</p>}
      {mode === 'band' && (
        <select aria-label="Tax slab" value={band?.band ?? ''} onChange={(e) => { const b = bands.find((x) => x.label === e.target.value); if (b) { setMoved(null); setBand(b); } }}>
          {!band && <option value="" disabled>Choose a slab</option>}
          {bands.slice(1).map((b) => <option key={b.label} value={b.label}>{b.label}</option>)}
        </select>
      )}
      {mode === 'band' && moved && <p className="small muted" role="status" style={{ margin: 0 }}>We moved the slab to the matching one in the {m.regime} regime, {moved}. Please check it.</p>}
      <label className="field" htmlFor={`${f}-reg`}>Tax regime
        <select id={`${f}-reg`} value={regimeChoice} onChange={(e) => {
          const v = e.target.value as 'new' | 'old' | 'unsure';
          const next = withRegime(m, v === 'old' ? 'old' : 'new', rules);
          const was = band?.band, now = next.income?.find((s) => s.from === 'band')?.band;
          setRegimeChoice(v);
          if (now && now !== was) setMoved(now);
          onChange(next);
        }}>
          <option value="new">New regime</option><option value="old">Old regime</option><option value="unsure">Not sure (we use new)</option>
        </select>
      </label>
      {regimeChoice !== 'new' && mode !== 'band' && (
        <label className="field" htmlFor={`${f}-ded`}>Total deductions you claim (80C, health insurance, rent, NPS…), ₹ a year
          <MoneyInput id={`${f}-ded`} value={m.deductions ?? 0} onValue={(p) => onChange({ ...m, deductions: p || undefined })} />
        </label>
      )}
      {mode === 'sources' && <p className="tiny muted">Interest: from savings, deposits and bonds. Rent: the app takes off 30% for repairs.</p>}
    </div>
  );
}

/** Step 3: losses carried forward from last year's return into this tax year. Another year's figures start empty (#182). */
export function LossFields({ member: m, onChange }: Props) {
  const f = `l-${m.id}`;
  const year = rulesFor(useApp().asOf).label;
  const cl = m.carriedLoss && (!m.carriedLoss.year || m.carriedLoss.year === year) ? { ...m.carriedLoss, year } : { st: 0, lt: 0, year };
  return (
    <div className="form-grid">
      <label className="field" htmlFor={`${f}-st`}>Short-term loss carried forward (₹)
        <MoneyInput id={`${f}-st`} value={cl.st} onValue={(p) => onChange({ ...m, carriedLoss: { ...cl, st: p } })} />
      </label>
      <label className="field" htmlFor={`${f}-lt`}>Long-term loss carried forward (₹)
        <MoneyInput id={`${f}-lt`} value={cl.lt} onValue={(p) => onChange({ ...m, carriedLoss: { ...cl, lt: p } })} />
      </label>
    </div>
  );
}
