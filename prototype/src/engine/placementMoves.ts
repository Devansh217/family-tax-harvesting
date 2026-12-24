import { classifyFund, equityPickDisputed, type ReturnClass } from './categories';
import { unitStep, type FamilyState, type FamilyView, type HoldingLot, type Move } from './family';
import { accountKey, isOld, newestEvidence, newestRoomEvidence } from './freshness';
import { APPROX_MARGIN } from './openingLots';
import { solvePlacement, type PlaceAsset, type Placement, type PlacementProblem } from './placement';
import { PLACEMENT_YEARS, tenYearTax, type ProjectionStart, type Slice, type TaxClass } from './placementTax';
import { nominalReturn } from './returns';
import { doneThisSeason, moveId, type MoveDraft } from './records';
import { canGift, clubbing, isRelative } from './relations';
import { incomeTooVagueForRoom, normalIncomeOf } from './rules';
import { activeSips, guessSips, type SipGuess } from './sips';
import { QTY_SCALE, type ISODate, type Member, type Paise, type Qty, type Security } from './types';

/**
 * From the family to placement moves (spec 2026-11-24 §5): builds the placement problem from this season's view and
 * turns the solver's placements into `place_sip` and `place_holding` moves.
 *
 * Year 1 starts after this season: each member's planned gains plus the room this season's moves used, cushion
 * included, so a placement never takes room a harvest or gift already uses. Only confirmed SIPs are placed.
 */
export interface PlacementView {
  moves: Move[];
  sipGuesses: SipGuess[];
  /** A guessed SIP the family has not confirmed (or changed, or stopped) yet. */
  unconfirmed: boolean;
  /** Member ids no giver can give to unclubbed: every giver who is their relative would be clubbed (spouse, minor child, son's wife, own HUF). Sorted. */
  clubbedLeftOut: string[];
  /** Member ids with no income entered who could give or receive: placement leaves them out until it is added. Sorted. */
  missingIncome: string[];
  /** Of `missingIncome`, those with money they could give. Sorted. */
  missingGiverIncome: string[];
  /** What happened to each confirmed SIP still running, by member then fund. */
  sips: SipOutcome[];
}

/**
 * One confirmed SIP and what placement did with it, checked in this order:
 * - `not_taxed`: the fund is tax-free, so no other name taxes it less;
 * - `closed`: the fund takes no new SIPs (gold funds of funds since Oct 2026), so none can start in another name;
 * - `unknown_type`: no estimate, as the fund's tax type or category isn't known;
 * - `huf`: an HUF's SIP, and placement never gifts from an HUF;
 * - `placed` / `part`: all or some of it could run in other names (what limits a part isn't known: tax or a rule);
 * - `season_role`: the holder receives a gift this season, so can't give here (D11), income or not;
 * - `no_income`: no estimate until `needIncomeOf` have income entered (the holder, or someone who could receive and
 *   didn't give this season);
 * - `receivers_gave`: everyone the holder could give to gave this season, so can't receive (D11), income or not;
 * - `none`: no saving found in another name; `checked` and `clubbedTo` say why.
 */
export interface SipOutcome {
  memberId: string;
  isin: string;
  monthly: Paise;
  /** The monthly amount the placement moves would run in other names. */
  placedMonthly: Paise;
  toIds: string[];
  savingPerYear: Paise;
  why: 'placed' | 'part' | 'not_taxed' | 'closed' | 'unknown_type' | 'huf' | 'no_income' | 'season_role' | 'receivers_gave' | 'none';
  /** For `no_income`: whose income is needed. Sorted. */
  needIncomeOf: string[];
  /** For `receivers_gave`: the holder's possible receivers who gave this season, so can't receive (D11). Sorted. */
  gaveThisSeason: string[];
  /**
   * For `none`: the members the holder could give to, where no saving worth suggesting was found (none at all, under
   * the solver's floor, or held back by its guards). Sorted.
   */
  checked: string[];
  /**
   * For `none`: relatives a gift to would be taxed as `taxedInId`'s income (spouse, own HUF, son's wife, minor child).
   * Null for a minor whose parents aren't linked in the family: a parent's income, but whose isn't known.
   */
  clubbedTo: Array<{ toId: string; taxedInId: string | null }>;
}

type AssetInfo =
  | { kind: 'holding'; memberId: string; sec: Security; account: string; lots: HoldingLot[] }
  | { kind: 'sip'; memberId: string; sec: Security; account: string; name: string; monthly: Paise };

// A disputed Equity pick (#91) is left out like `check`: placing it would size a yearly harvest in the ₹1.25 L room.
const taxClassOf = (sec: Security): TaxClass | null =>
  equityPickDisputed(sec) ? null
  : sec.taxType === 'equity' ? 'equity'
    : sec.taxType === 'other_lt' ? 'other_lt'
      : sec.taxType === 'slab' || sec.taxType === 'interest' ? 'slab' : null; // `check` and `exempt` are left out

/** The fund's return class from its SEBI category, or equity for shares and equity funds with no category. */
const returnClassOf = (sec: Security): ReturnClass | null =>
  (sec.category ? classifyFund(sec.category, sec.name).returnClass : null) ?? (sec.taxType === 'equity' ? 'equity' : null);
/**
 * Funds closed to new SIPs, so placement never starts one in another name. Since 15–16 Oct 2026 every gold and
 * gold-and-silver fund of funds (an unlisted `other_lt` fund named "gold", not overseas) takes no new SIPs, STPs, lump
 * sums or switch-ins; SIPs already running continue. Silver-only FoFs, gold ETFs and overseas gold-mining FoFs (e.g.
 * "… World Gold Fund", return class `international`) are not covered. No SEBI circular: the fund
 * houses' addenda (e.g. Motilal Oswal Gold and Silver Passive FoF, 15 Oct 2026), "until further notice". Issue #103:
 * remove this when they reopen.
 */
export const closedToNewSips = (sec: Security) =>
  sec.taxType === 'other_lt' && !sec.listed && /\bgold\b/i.test(sec.name) && returnClassOf(sec) !== 'international';
/** Only for an unplaceable asset with no known return class, so its owner's tax still counts it. */
const FALLBACK: Record<TaxClass, ReturnClass> = { equity: 'equity', slab: 'debt', other_lt: 'balanced' };

/** A lot's gain as the room counts it: an approx lot's gain `1 + APPROX_MARGIN` times, a loss on one `1 − APPROX_MARGIN`. */
const roomGain = (l: HoldingLot) => {
  const g = l.gain ?? 0;
  return l.approx ? Math.round(g * (g > 0 ? 1 + APPROX_MARGIN : 1 - APPROX_MARGIN)) : g;
};

/** Part of a lot: cost, value and gain pro rata. */
const cut = (l: HoldingLot, qty: Qty): HoldingLot => {
  if (qty === l.qty) return l;
  const k = qty / l.qty, scale = (p: Paise | null) => (p == null ? null : Math.round(p * k));
  return { ...l, qty, cost: Math.round(l.cost * k), value: scale(l.value), gain: scale(l.gain) };
};
/** Takes `qty` units from the front of `lots` (mutates it) and returns them. */
function takeFront(lots: HoldingLot[], qty: Qty): HoldingLot[] {
  const out: HoldingLot[] = [];
  let left = qty;
  while (left > 0 && lots.length) {
    const l = lots[0]!;
    const take = Math.min(l.qty, left);
    out.push(cut(l, take));
    if (take === l.qty) lots.shift(); else lots[0] = cut(l, l.qty - take);
    left -= take;
  }
  return out;
}
/** A lot sold and bought back today: its gain is booked, so none is left; its cost is now known. */
const rebought = (l: HoldingLot, asOf: ISODate): HoldingLot => {
  const { approx: _approx, ...rest } = l;
  return { ...rest, cost: l.value ?? l.cost, gain: l.value == null ? null : 0, date: asOf, certain: true };
};

/**
 * Each member's lots after this season: planned sales gone, then every move in the order computeFamily sized it,
 * each from the front of the account's queue past the units earlier moves used (as `usedQty` skips them there).
 * A harvest, a loss harvest or a switch now sells and buys back, so its units stay with no gain left (a loss sale of a
 * close-ended or interval scheme only sells: its units leave); a gift's units
 * leave the giver and land with the receiver, who sells and buys them back the same way. Units switched now move to
 * the direct plan this season, so they are kept apart (`switchedOf`): they count, but are not placed under the old ISIN.
 */
function afterSeason(fam: FamilyView) {
  const key = (memberId: string, isin: string, account: string) => `${memberId}|${isin}|${account}`;
  const pending = new Map<string, HoldingLot[]>();
  const kept = new Map<string, HoldingLot[]>();
  const switched = new Map<string, HoldingLot[]>();
  const gifted: Array<{ fromId: string; toId: string; isin: string; account: string; lots: HoldingLot[] }> = [];
  for (const v of fam.members) for (const h of v.holdings) for (const l of h.lots) {
    const k = key(v.member.id, h.isin, l.account);
    pending.set(k, [...(pending.get(k) ?? []), l]);
  }
  for (const r of fam.plannedRealised) takeFront(pending.get(key(r.memberId, r.isin, r.account ?? '')) ?? [], r.qty);
  for (const m of fam.moves) {
    if (m.noRoom || m.qty <= 0) continue;
    const from = 'fromId' in m ? m.fromId : m.memberId;
    const front = pending.get(key(from, m.isin, m.account)) ?? [];
    if (m.kind === 'gift') gifted.push({ fromId: m.fromId, toId: m.toId, isin: m.isin, account: m.account, lots: takeFront(front, m.qty).map((l) => rebought(l, fam.asOf)) });
    // A loss sale of a close-ended or interval scheme can't be bought back: its units leave, as cash.
    else if (m.kind === 'harvest_loss' && m.closedScheme) takeFront(front, m.qty);
    else if (m.kind === 'harvest_gain' || m.kind === 'harvest_loss' || (m.kind === 'switch_direct' && m.when === 'now')) {
      const k = key(from, m.isin, m.account);
      const to = m.kind === 'switch_direct' ? switched : kept;
      to.set(k, [...(to.get(k) ?? []), ...takeFront(front, m.qty).map((l) => rebought(l, fam.asOf))]);
    }
  }
  const lotsOf = (memberId: string, isin: string, account: string) => {
    const k = key(memberId, isin, account);
    return [...(pending.get(k) ?? []), ...(kept.get(k) ?? [])];
  };
  const switchedOf = (memberId: string, isin: string, account: string) => switched.get(key(memberId, isin, account)) ?? [];
  return { lotsOf, switchedOf, gifted };
}

function build(state: FamilyState, fam: FamilyView) {
  const { asOf, rules } = fam;
  // A member with a sale of unknown fund type this year is left out, so no placement moves in or out (#190).
  const live = fam.members.filter((v) => !fam.heldMembers.includes(v.member.id));
  const members = live.map((v) => v.member);
  const starts: Record<string, ProjectionStart | null> = {};
  for (const v of live) {
    const normal = normalIncomeOf(v.member, rules, asOf);
    // The open top slab is left out too: it can't say how near ₹50 L the income is, so neither the yearly room nor the
    // tax of keeping can be sized (#194, founder 6 Dec 2026). They are asked for amounts, like a missing income.
    if (normal == null || incomeTooVagueForRoom(v.member, rules)) { starts[v.member.id] = null; continue; }
    // Room this season's moves used, cushion included (`roomAfterPlan` drops by each move's `used`). It also counts a
    // long-term loss carried forward (`freeRoom`), which absorbs the first gains: leaving it out here keeps only the
    // gain that lands in the year's long-term bucket.
    const used = Math.max(0, v.plan.room.free + v.plan.bonus.free - v.roomAfterPlan);
    starts[v.member.id] = { normal, year1: { ...v.plan.buckets, equityLt: v.plan.buckets.equityLt + used } };
  }

  const assets: PlaceAsset[] = [];
  const info = new Map<string, AssetInfo>();
  const needSoon = (memberId: string, isin: string) => !!state.needSoon?.[`${memberId}|${isin}`];
  const season = afterSeason(fam);
  // A holding with a season move still to do waits for it: a gift made first would take the move's units from the
  // front of the queue, and the move would then sell newer units and pay tax it says it won't (GUARDRAILS §1).
  // A planned sale is the same: it was costed on the oldest lots.
  const seasonOpen = new Set([
    ...fam.moves.filter((m) => !m.noRoom && m.qty > 0 && m.kind !== 'place_sip' && m.kind !== 'place_holding')
      .map((m) => `${'fromId' in m ? m.fromId : m.memberId}|${m.isin}|${m.account}`),
    ...fam.plannedRealised.map((r) => `${r.memberId}|${r.isin}|${r.account ?? ''}`),
  ]);
  // Shares a family member holds units of that a gift answer leaves unsure (#31): no more of them move within the family.
  const giftUnsure = new Set([...fam.ledger.lots.values()].flat().filter((l) => l.giftUnsure).map((l) => l.isin));
  for (const v of live) {
    for (const h of v.holdings) {
      const sec = fam.securities.get(h.isin);
      const taxClass = sec ? taxClassOf(sec) : null;
      if (!sec || !taxClass || h.price == null) continue;
      const rc = returnClassOf(sec);
      const annualReturn = nominalReturn(rc ?? FALLBACK[taxClass], rules);
      const canMove = rc != null && v.member.type !== 'huf' && !needSoon(v.member.id, h.isin) && !giftUnsure.has(h.isin);
      for (const account of [...new Set(h.lots.map((l) => l.account))].sort()) {
        const lots = season.lotsOf(v.member.id, h.isin, account);
        const switchedNow = season.switchedOf(v.member.id, h.isin, account);
        // Known lots only: never an estimated lot or an ELSS lot still locked (GUARDRAILS §1). A transfer takes units
        // first in, first out, as a sale does, so only the lots in front of the first unknown one can move.
        const ok = (l: HoldingLot) => l.certain && !l.clubbedTo && !(l.lockedUntil && l.lockedUntil > asOf);
        const stop = lots.findIndex((l) => !ok(l));
        const front = stop < 0 ? lots : lots.slice(0, stop);
        const movable = canMove && !seasonOpen.has(`${v.member.id}|${h.isin}|${account}`);
        const parts: Array<[string, HoldingLot[], boolean]> = [
          [`holding|${v.member.id}|${h.isin}|${account}`, front, movable],
          [`fixed|${v.member.id}|${h.isin}|${account}`, [...lots.slice(front.length), ...switchedNow], false],
        ];
        for (const [id, ls, movable] of parts) {
          const value = ls.reduce((a, l) => a + (l.value ?? 0), 0);
          if (!ls.length || value <= 0) continue;
          assets.push({ id, ownerId: v.member.id, kind: 'holding', movable, taxClass, annualReturn, value, gain: ls.reduce((a, l) => a + roomGain(l), 0), yearlyAdd: 0 });
          if (movable) info.set(id, { kind: 'holding', memberId: v.member.id, sec, account, lots: ls });
        }
      }
    }
  }

  // Units a season gift moves: the receiver's now, to count in their tax, but not placed again.
  const gifts = new Map<string, { ownerId: string; sec: Security; value: Paise; gain: Paise }>();
  for (const g of season.gifted) {
    const sec = fam.securities.get(g.isin);
    if (!sec || !taxClassOf(sec)) continue;
    const id = `gifted|${g.toId}|${g.isin}|${g.account}|${g.fromId}`;
    const was = gifts.get(id) ?? { ownerId: g.toId, sec, value: 0, gain: 0 };
    gifts.set(id, { ...was, value: was.value + g.lots.reduce((a, l) => a + (l.value ?? 0), 0), gain: was.gain + g.lots.reduce((a, l) => a + roomGain(l), 0) });
  }
  for (const [id, g] of [...gifts].sort(([a], [b]) => a.localeCompare(b))) {
    const taxClass = taxClassOf(g.sec)!;
    if (g.value <= 0) continue;
    assets.push({ id, ownerId: g.ownerId, kind: 'holding', movable: false, taxClass, annualReturn: nominalReturn(returnClassOf(g.sec) ?? FALLBACK[taxClass], rules), value: g.value, gain: g.gain, yearlyAdd: 0 });
  }

  const sipGuesses = guessSips(state.txns, state.securities, asOf);
  const confirmed = state.confirmedSips ?? [];
  const sipList: Array<{ memberId: string; isin: string; monthly: Paise; known: boolean; exempt: boolean; closed: boolean }> = [];
  for (const s of activeSips(sipGuesses, confirmed)) {
    if (!members.some((m) => m.id === s.memberId)) continue;
    const sec = fam.securities.get(s.isin);
    const taxClass = sec ? taxClassOf(sec) : null;
    const rc = sec ? returnClassOf(sec) : null;
    const closed = !!sec && closedToNewSips(sec);
    sipList.push({ memberId: s.memberId, isin: s.isin, monthly: s.monthly, known: !!taxClass && rc != null, exempt: sec?.taxType === 'exempt', closed });
    if (!sec || !taxClass) continue;
    const id = `sip|${s.memberId}|${s.isin}`;
    const guess = sipGuesses.filter((g) => g.memberId === s.memberId && g.isin === s.isin).sort((a, b) => a.account.localeCompare(b.account))[0];
    // A closed fund's SIP stays with its holder and still counts in their tax.
    assets.push({ id, ownerId: s.memberId, kind: 'sip', movable: rc != null && !closed, taxClass, annualReturn: nominalReturn(rc ?? FALLBACK[taxClass], rules), value: 0, gain: 0, yearlyAdd: s.monthly * 12 });
    // A SIP is per member and fund, whatever account the guess saw: a fixed '' keeps its move id stable when the guess
    // comes and goes (GUARDRAILS §3).
    if (rc != null && !closed) info.set(id, { kind: 'sip', memberId: s.memberId, sec, account: '', name: guess?.name ?? sec.name, monthly: s.monthly });
  }

  // This season's gifts set roles placement keeps: a season giver never receives here, a season receiver never gives (D11).
  // A gift or placement already done this season counts too: once done it can leave the suggested moves (or show as no
  // room), but the money has still moved one way.
  type Directed = Extract<Move, { kind: 'gift' | 'place_sip' | 'place_holding' }>;
  const seasonGifts = fam.moves.filter((m): m is Extract<Move, { kind: 'gift' }> => m.kind === 'gift' && !m.noRoom && m.qty > 0);
  const doneMoves = doneThisSeason(state.recommendations ?? [], rules).map((d) => d.move)
    .filter((m): m is Directed => m.kind === 'gift' || m.kind === 'place_sip' || m.kind === 'place_holding');
  const roleMoves: Directed[] = [...seasonGifts, ...doneMoves];
  const fixedGivers = [...new Set(roleMoves.map((m) => m.fromId))].sort();
  const fixedReceivers = [...new Set(roleMoves.map((m) => m.toId))].sort();
  const problem: PlacementProblem = { members, starts, assets, asOf, fixedGivers, fixedReceivers };
  const unconfirmed = sipGuesses.some((g) => !confirmed.some((c) => c.memberId === g.memberId && c.isin === g.isin));

  // Who could give: individuals with something they could place. Those with no income entered can't yet (their tax is
  // unknown), so they are asked for it, as is any member they or another giver could give to.
  const mayGive = members.filter((g) => g.type !== 'huf' && assets.some((a) => a.movable && a.ownerId === g.id));
  // Clubbed: some giver is a relative, and every such giver's gift would be clubbed back, so no one can give unclubbed.
  const clubbedBy = new Set<string>(), unclubbed = new Set<string>(), missing = new Set<string>(), missingGiver = new Set<string>();
  for (const g of mayGive) for (const m of members) {
    if (m.id === g.id) continue;
    const gives = canGift(g, m, members, asOf);
    // D11: a season giver can't receive and a season receiver can't give, so no income is asked for on that account.
    const open = gives && !fixedGivers.includes(m.id) && !fixedReceivers.includes(g.id);
    if (open && starts[g.id] == null) { missing.add(g.id); missingGiver.add(g.id); }
    if (open && starts[m.id] == null) missing.add(m.id);
    if (starts[g.id] != null && isRelative(g, m, members) && m.resident !== false) (clubbing(g, m, members, asOf) !== null ? clubbedBy : unclubbed).add(m.id);
  }
  const clubbed = [...clubbedBy].filter((id) => !unclubbed.has(id));
  sipList.sort((a, b) => a.memberId.localeCompare(b.memberId) || a.isin.localeCompare(b.isin));
  // For each SIP holder, the members they could give to: open ones (not a season giver, D11) and those barred because
  // they gave this season.
  const receiversOf = (g: Member) => members.filter((m) => m.id !== g.id && canGift(g, m, members, asOf));
  const openReceivers = new Map(members.map((g) => [g.id, receiversOf(g).filter((m) => !fixedGivers.includes(m.id))]));
  const gaveReceivers = new Map(members.map((g) => [g.id, receiversOf(g).filter((m) => fixedGivers.includes(m.id)).map((m) => m.id).sort()]));
  return { problem, info, sipGuesses, sipList, openReceivers, gaveReceivers, unconfirmed, clubbedLeftOut: clubbed.sort(), missingIncome: [...missing].sort(), missingGiverIncome: [...missingGiver].sort() };
}

/** The placement problem `computePlacement` solves: starts after this season, assets, members. Exported for tests. */
export const placementProblem = (state: FamilyState, fam: FamilyView): PlacementProblem => build(state, fam).problem;

/** Placement moves for the family, after this season's moves (spec 2026-11-24 §5.3 step 5). */
export function computePlacement(state: FamilyState, fam: FamilyView): PlacementView {
  const { problem, info, sipGuesses, sipList, openReceivers, gaveReceivers, unconfirmed, clubbedLeftOut, missingIncome, missingGiverIncome } = build(state, fam);
  const { asOf, rules } = fam;
  const result = problem.assets.some((a) => a.movable) ? solvePlacement(problem) : { placements: [] as Placement[] };
  const years = problem.years ?? PLACEMENT_YEARS;
  const byId = new Map(problem.members.map((m) => [m.id, m]));
  const nameOf = (id: string) => byId.get(id)?.name ?? 'This member';
  const rupees = (p: Paise) => `₹${Math.round(p / 100).toLocaleString('en-IN')}`;

  // What a placement costs in tax in each name, against where everything sits today, averaged per year.
  const sliceOf = (a: PlaceAsset, k: number): Slice => ({
    assetId: a.id, taxClass: a.taxClass, annualReturn: a.annualReturn,
    value: Math.round(a.value * k), gain: Math.round(a.gain * k), yearlyAdd: Math.round(a.yearlyAdd * k),
  });
  const own = (id: string) => problem.assets.filter((a) => a.ownerId === id);
  const taxOf = (id: string, slices: Slice[]) => tenYearTax(byId.get(id)!, problem.starts[id]!, slices, asOf, years);
  const perYear = (p: Paise) => Math.round(p / years / 100) * 100;
  const inEachName = (p: Placement) => {
    const a = problem.assets.find((x) => x.id === p.assetId)!;
    const mine = own(p.fromId).map((x) => sliceOf(x, 1));
    const giver = taxOf(p.fromId, mine) - taxOf(p.fromId, own(p.fromId).map((x) => sliceOf(x, x.id === a.id ? 1 - p.share : 1)));
    const theirs = own(p.toId).map((x) => sliceOf(x, 1));
    const receiver = taxOf(p.toId, [...theirs, sliceOf(a, p.share)]) - taxOf(p.toId, theirs);
    return { giver: perYear(Math.max(0, giver)), receiver: perYear(Math.max(0, receiver)) };
  };

  const drafts: MoveDraft[] = [];
  for (const p of result.placements) {
    const x = info.get(p.assetId);
    if (!x) continue;
    const g = nameOf(p.fromId), r = nameOf(p.toId);
    const each = inEachName(p);
    const common = [
      `Could save about ${rupees(p.savingPerYear)} a year in tax, at assumed average returns: in ${g}'s name this would cost about ${rupees(each.giver)} a year in tax, in ${r}'s about ${rupees(each.receiver)}`,
      `A gift between these relatives is not taxed, and what it earns is not added back to ${g}'s income`,
      `It becomes ${r}'s money for good: it counts as ${r}'s income and passes by ${r}'s will or nominee`,
    ];
    const base = { fromId: p.fromId, toId: p.toId, isin: x.sec.isin, account: x.account, costs: 0, savingPerYear: p.savingPerYear, saving10y: p.saving10y, taxAvoided: p.savingPerYear, saving: p.savingPerYear };
    if (x.kind === 'sip') {
      const yearlyGift = Math.round(x.monthly * 12 * p.share);
      const monthly = Math.round(yearlyGift / 12);
      drafts.push({
        ...base, kind: 'place_sip', name: x.name, qty: 0, value: yearlyGift, monthly, yearlyGift,
        reasons: [...common, `Paperwork: each year ${g} sends ${r} ${rupees(yearlyGift)} by bank transfer from ${g}'s own account, with a signed gift letter. ${r} then runs the ${rupees(monthly)} a month SIP from their own bank account`],
      });
    } else {
      const step = unitStep(x.sec);
      const total = x.lots.reduce((a, l) => a + l.qty, 0);
      const qty: Qty = Math.floor((total * p.share) / step) * step;
      if (qty <= 0) continue;
      // The transfer takes the oldest lots first; the move is approx if any of them is.
      let left = qty, approx = false, giftId: string | undefined;
      for (const l of x.lots) {
        if (left <= 0) break;
        approx ||= !!l.approx;
        giftId ??= l.giftId;
        left -= Math.min(left, l.qty);
      }
      const demat = x.sec.listed || !x.sec.isin.startsWith('INF');
      drafts.push({
        ...base, kind: 'place_holding', name: x.sec.name, qty, value: Math.round(((x.sec.price ?? 0) * qty) / QTY_SCALE),
        ...(approx ? { approx: true as const } : {}),
        reasons: [
          ...(approx ? ['Some units were bought before your trade history, so their cost is the broker\'s average cost and this saving is an estimate. Import the full tradebook or a CAS for exact figures'] : []),
          ...(giftId ? [`Uses ${nameOf(fam.gifts.used.find((x) => x.id === giftId)!.fromId)}'s cost and buy dates for units you said were a gift`] : []),
          ...common,
          demat
            ? `Paperwork: a signed gift letter, and an off-market transfer of the units from ${g}'s demat account to ${r}'s`
            : `Paperwork: a signed gift letter, and a transfer of the units to ${r}: off-market if they are in a demat account, or through the fund house (AMC) if they are in a folio`,
          `${r} takes over ${g}'s cost and holding period, as under the old Act; check with your CA how the new Act treats this`,
        ],
      });
    }
  }

  // Old-data marks, as computeFamily sets them: labels only; sizes, ids and totals are untouched.
  const evidence = newestEvidence(state);
  const roomEvidence = newestRoomEvidence(state);
  const oldFor = (memberId: string, account?: string) => {
    const d = evidence.get(accountKey(memberId, account));
    return d && isOld(d, asOf) ? d : undefined;
  };
  const oldestOldOf = (memberId: string) => {
    let oldest: ISODate | undefined;
    for (const [k, held] of evidence) {
      if (!k.startsWith(`${memberId}|`)) continue;
      const d = roomEvidence.get(k) ?? held;
      if (isOld(d, asOf) && (!oldest || d < oldest)) oldest = d;
    }
    return oldest;
  };
  const moves: Move[] = drafts.map((m) => {
    if (m.kind !== 'place_holding') return { ...m, id: moveId(m, rules) } as Move;
    const oldData = oldFor(m.fromId, m.account);
    const roomMayBeSmaller = oldestOldOf(m.toId);
    return { ...m, id: moveId(m, rules), ...(oldData ? { oldData } : {}), ...(roomMayBeSmaller ? { roomMayBeSmaller } : {}) };
  });
  moves.sort((a, b) => b.saving - a.saving || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // Relatives a gift from `g` would be taxed back from, and in whose name.
  const clubbedOf = (g: Member) => problem.members
    .filter((m) => m.id !== g.id && isRelative(g, m, problem.members) && m.resident !== false)
    .flatMap((m) => {
      const c = clubbing(g, m, problem.members, asOf);
      if (!c) return [];
      // A minor with no linked parent: clubbing falls back to the giver, which is only a gate, not whose income it is.
      const unlinked = c.reason.startsWith('A minor') && !(m.parentIds ?? []).some((id) => problem.members.some((x) => x.id === id));
      return [{ toId: m.id, taxedInId: unlinked ? null : c.taxedInId }];
    })
    .sort((a, b) => a.toId.localeCompare(b.toId));
  const sips: SipOutcome[] = sipList.map((s) => {
    const mine = moves.filter((m): m is Extract<Move, { kind: 'place_sip' }> => m.kind === 'place_sip' && m.fromId === s.memberId && m.isin === s.isin);
    const placedMonthly = mine.reduce((a, m) => a + m.monthly, 0);
    const holder = problem.members.find((m) => m.id === s.memberId)!;
    const open = openReceivers.get(s.memberId) ?? [];
    const gaveOnly = open.length === 0 ? gaveReceivers.get(s.memberId) ?? [] : [];
    const openMissing = open.filter((m) => problem.starts[m.id] == null).map((m) => m.id).sort();
    const waiting = problem.starts[s.memberId] == null ? [s.memberId] : openMissing;
    let why: SipOutcome['why'];
    if (s.exempt) why = 'not_taxed';
    else if (s.closed) why = 'closed';
    else if (!s.known) why = 'unknown_type';
    else if (holder.type === 'huf') why = 'huf';
    // Each receiver's share is rounded to the paisa, so a rupee's tolerance tells all from part.
    else if (placedMonthly > 0) why = placedMonthly >= s.monthly - 100 ? 'placed' : 'part';
    // The role rules (D11) hold whatever anyone's income, so they come before any income ask.
    else if (problem.fixedReceivers?.includes(s.memberId)) why = 'season_role';
    // The holder's income is asked for only when there is someone they could give to, as the section's income link does.
    else if (problem.starts[s.memberId] == null) why = open.length > 0 ? 'no_income' : gaveOnly.length > 0 ? 'receivers_gave' : 'none';
    else if (waiting.length > 0) why = 'no_income';
    else if (gaveOnly.length > 0) why = 'receivers_gave';
    else why = 'none';
    return {
      memberId: s.memberId, isin: s.isin, monthly: s.monthly, placedMonthly, toIds: [...new Set(mine.map((m) => m.toId))].sort(),
      savingPerYear: mine.reduce((a, m) => a + m.savingPerYear, 0), why, needIncomeOf: why === 'no_income' ? waiting : [],
      gaveThisSeason: why === 'receivers_gave' ? gaveOnly : [],
      checked: why === 'none' ? open.map((m) => m.id).sort() : [],
      clubbedTo: why === 'none' ? clubbedOf(holder) : [],
    };
  });
  return { moves, sipGuesses, unconfirmed, clubbedLeftOut, missingIncome, missingGiverIncome, sips };
}
