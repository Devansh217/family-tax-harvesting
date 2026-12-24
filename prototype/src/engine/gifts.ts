import { addDays, addMonths, isLongTerm } from './dates';
import { normAccount } from './ledger';
import { countingPositions, isTaxPnlSource, isTradebook, type HeldPosition } from './openingLots';
import { clubbing, isRelative, pairRelation } from './relations';
import { rulesFor } from './rules';
import type { GiftAnswer, ISODate, Member, Paise, PnlExit, Qty, Txn } from './types';

/** What recognising a gift needs beside the trades and holdings files (#31). */
export interface GiftInput { members: Member[]; answers: GiftAnswer[]; exits: PnlExit[] }

/** "Did A gift these to B?" `booked`: A's Tax P&L shows the units as sold on `date`; else `date` is the latest it can be. */
export interface GiftQuestion {
  fromId: string; fromAccount: string; toId: string; toAccount: string; isin: string; qty: Qty; date: ISODate; booked: boolean;
}

/** A yes the files support. `clubbedTo`: whose income the units' gains are. `brokerCost`: what B's broker shows for them. */
export interface GiftInUse extends GiftQuestion { id: string; answer: GiftAnswer; clubbedTo?: string; clubbedMaybe?: true; brokerCost?: Paise }

/** Units that left a member: a sale with no tradebook to check (`sale`), a Tax P&L exit the tradebook lacks (`exit`), or units a holdings file no longer lists (`left`). */
interface Out { fromId: string; account: string; isin: string; date: ISODate; qty: Qty; kind: 'sale' | 'exit' | 'left'; covered: boolean; amount?: Paise; rows: string[] }

/** Units one account shows that its own trades don't explain. */
interface In {
  toId: string; account: string; isin: string; guessed: Qty; longTerm: Qty; used: Qty; ref?: ISODate; file?: HeldPosition;
  /** Units its trades had sold beyond what they bought, up to and including a day. */
  short: (d: ISODate) => Qty;
  firstShort?: ISODate;
  /** The days its own trades bought. */
  bought: ISODate[];
  /** Where the fill-in sits in its queue, before every trade, and the least it costs per unit. */
  front: ISODate; unit?: number;
}

const holding = (t: { memberId: string; account?: string; isin: string }) => `${t.memberId}|${normAccount(t.account)}|${t.isin}`;
const sum = (ts: Array<{ qty: Qty }>) => ts.reduce((a, t) => a + t.qty, 0);
/** The lowest cost per unit among these buys. */
const cheapest = (ts: Txn[]) => (ts.length ? Math.min(...ts.map((t) => t.amount / t.qty)) : undefined);
const group = <T>(list: T[], key: (x: T) => string) => {
  const m = new Map<string, T[]>();
  for (const x of list) { const g = m.get(key(x)); if (g) g.push(x); else m.set(key(x), [x]); }
  return m;
};

/** Every way units left a member. `replayed` are the rows the ledger would use with no gift known. */
function unitsOut(raw: Txn[], replayed: Txn[], exits: PnlExit[]): Out[] {
  const acct = (t: { memberId: string; account?: string }) => `${t.memberId}|${normAccount(t.account)}`;
  const span = new Map<string, { from: ISODate; to: ISODate }>();
  const sold = new Set<string>();
  for (const t of raw) {
    if (!isTradebook(t)) continue;
    const s = span.get(acct(t));
    span.set(acct(t), { from: !s || t.date < s.from ? t.date : s.from, to: !s || t.date > s.to ? t.date : s.to });
    if (t.side === 'sell') sold.add(`${holding(t)}|${t.date}`);
  }
  const day = (t: Txn | PnlExit) => `${holding(t)}|${t.date}`;
  const rows = group(raw.filter((t) => isTaxPnlSource(t.source) && t.side === 'sell' && !t.buyback && !sold.has(day(t))), day);
  // A report saved both as trades and as exits is one exit: the trades win.
  const kept = group(exits.filter((x) => !sold.has(day(x)) && !rows.has(day(x))), day);
  const booked = [...rows.values(), ...kept.values()].map((g: Array<Txn | PnlExit>): Out => {
    const x = g[0]!, s = span.get(acct(x)), isRow = 'side' in x;
    return {
      fromId: x.memberId, account: x.account ?? '', isin: x.isin, date: x.date, qty: sum(g), kind: isRow && !s ? 'sale' : 'exit',
      // Inside the tradebook's dates a missing sale is telling; outside them it may be an ordinary sale.
      covered: !!s && x.date >= s.from && x.date <= s.to, amount: g.reduce((a, t) => a + t.amount, 0), rows: isRow ? g.map((t) => t.id) : [],
    };
  });
  const left = replayed.filter((t) => t.left).flatMap((t): Out[] => {
    const known = sum(booked.filter((o) => o.kind === 'exit' && o.date <= t.date && holding({ ...o, memberId: o.fromId }) === holding(t)));
    return t.qty > known ? [{ fromId: t.memberId, account: t.account ?? '', isin: t.isin, date: t.date, qty: t.qty - known, kind: 'left', covered: true, rows: [] }] : [];
  });
  return [...booked, ...left];
}

/** Per account and share, the units its trades don't explain. */
function unitsIn(replayed: Txn[], positions: HeldPosition[], asOf: ISODate, isins: Set<string>): In[] {
  const counting = countingPositions(positions);
  return [...group(replayed.filter((t) => isins.has(t.isin) && !t.left), holding).values()].flatMap((rows): In[] => {
    const first = rows[0]!, isOpening = (t: Txn) => t.id.includes('|opening');
    const opening = rows.filter((t) => isOpening(t) && !t.answered);
    const net = new Map<ISODate, Qty>();
    for (const t of rows) if (!isOpening(t)) net.set(t.date, (net.get(t.date) ?? 0) + (t.side === 'buy' ? t.qty : -t.qty));
    const shorts: Array<{ date: ISODate; qty: Qty }> = [];
    let held = 0, short = 0;
    for (const [date, q] of [...net].sort(([a], [b]) => a.localeCompare(b))) {
      held += q;
      if (held < 0) { short -= held; held = 0; shorts.push({ date, qty: short }); }
    }
    if (!opening.length && !shorts.length) return [];
    const file = counting.filter((p) => p.memberId === first.memberId && p.isin === first.isin && p.qty > 0
      && (normAccount(p.account) === normAccount(first.account) || opening.some((t) => t.id.endsWith(`|opening|${p.importId}`))))
      .reduce<HeldPosition | undefined>((b, p) => (!b || (p.asOf ?? asOf) >= (b.asOf ?? asOf) ? p : b), undefined);
    // Of the file's long-term units, those the member's own trades explain say nothing about the rest.
    const ref = file && (file.asOf ?? asOf), own = rows.filter((t) => !isOpening(t) && ref && t.date <= ref);
    const ownOld = ref ? Math.max(0, sum(own.filter((t) => t.side === 'buy' && isLongTerm(t.date, ref, rulesFor(ref).longTermMonths))) - sum(own.filter((t) => t.side === 'sell'))) : 0;
    const dated = sum(opening.filter((t) => !t.estimated));
    const longTerm = file?.ltQty != null ? Math.min(dated, Math.max(0, file.ltQty - ownOld)) : dated;
    return [{
      toId: first.memberId, account: first.account ?? '', isin: first.isin, used: 0, file, ref,
      guessed: sum(opening) - longTerm, longTerm, bought: rows.filter((t) => !isOpening(t) && t.side === 'buy').map((t) => t.date),
      front: opening.length ? opening.map((t) => t.date).sort()[0]! : addDays(rows.map((t) => t.date).sort()[0]!, -1), unit: cheapest(opening),
      short: (d) => shorts.filter((s) => s.date <= d).at(-1)?.qty ?? 0, firstShort: shorts[0]?.date,
    }];
  });
}

/** Units of `r` that could have arrived on `d`, or with `orBefore` by then: held in a file since, or sold after it. */
function arrivedOn(r: In, d: ISODate, orBefore = false): Qty {
  const total = r.short('9999-12-31');
  if (!r.ref || d > r.ref) {
    const had = r.guessed + r.longTerm;
    return Math.max(total, had) - Math.max(r.short(d), had) - r.used;
  }
  // Units the broker calls long-term had been there a year: only a gift that old can be among them.
  const old = orBefore || isLongTerm(d, r.ref, rulesFor(r.ref).longTermMonths) ? r.longTerm : 0;
  return Math.max(r.guessed + old, total - (r.longTerm - old)) - r.short(d) - r.used;
}

/**
 * Pairs units that left one member with units another can't explain (#31). `open` are the questions to ask, `used` the
 * yes answers the files support, `rows` the gift rows those add to the replay, and `tagged` the giver's own sale rows
 * (by id) whose lots are handed over while the sale stays booked. A yes or no the files no longer support does nothing.
 */
export function matchGifts(raw: Txn[], replayed: Txn[], positions: HeldPosition[], asOf: ISODate, input: GiftInput): {
  open: GiftQuestion[]; used: GiftInUse[]; rows: Txn[]; tagged: Map<string, string>;
} {
  const { members } = input;
  const byId = new Map(members.map((m) => [m.id, m]));
  const outs = unitsOut(raw, replayed, input.exits).filter((o) => byId.has(o.fromId) && byId.get(o.fromId)!.type !== 'huf');
  const ins = outs.length ? unitsIn(replayed, positions, asOf, new Set(outs.map((o) => o.isin))) : [];
  const canAsk = (o: Out, toId: string) => {
    const from = byId.get(o.fromId)!, to = byId.get(toId);
    return !!to && to.id !== from.id && to.resident !== false && isRelative(from, to, members);
  };
  const heldBy = (o: Out, d: ISODate) => replayed
    .filter((t) => !t.left && t.date <= d && holding(t) === holding({ ...o, memberId: o.fromId }))
    .reduce((a, t) => a + (t.side === 'buy' ? t.qty : -t.qty), 0);
  /**
   * The day `qty` units of `o` can have reached `r`, or undefined. Units that merely left have no date of their own: they
   * take the latest day possible. `asked` is the day an answer already knew them gone by, so they may be older still.
   */
  const dayFor = (o: Out, r: In, qty: Qty, fits: (arrived: Qty) => boolean, asked?: ISODate): ISODate | undefined => {
    if (o.kind !== 'left') return fits(arrivedOn(r, o.date)) ? o.date : undefined;
    const latest = [asked ?? o.date, o.date, ...(r.ref ? [r.ref] : [])].sort()[0]!;
    const beforeSale = r.firstShort && r.firstShort <= latest ? addDays(r.firstShort, -1) : latest;
    return [latest, beforeSale].find((d) => fits(arrivedOn(r, d, !!asked)) && heldBy(o, d) >= qty);
  };
  /**
   * An undated gift can have been made any day up to `date`. Its lots are known only if no other trade or unexplained
   * unit, on either side and however old, could change which they were or where they stand in the receiver's queue.
   */
  const lotsUnsure = (o: Out, r: In, qty: Qty, date: ISODate): boolean => {
    if (o.kind !== 'left') return false;
    const giver = holding({ ...o, memberId: o.fromId });
    return o.qty !== qty || Math.max(r.guessed + r.longTerm, r.short('9999-12-31')) !== qty || r.bought.some((d) => d <= date)
      || outs.some((x) => x !== o && x.date <= date && holding({ ...x, memberId: x.fromId }) === giver)
      || replayed.some((t) => t.side === 'sell' && !t.left && t.date <= date && holding(t) === giver);
  };
  /** The least `qty` such units can have cost: the giver's cheapest, and never more than the guess they replace. */
  const leastCost = (o: Out, r: In, qty: Qty, date: ISODate): Paise => Math.floor(qty * Math.min(r.unit ?? Infinity,
    cheapest(replayed.filter((t) => t.side === 'buy' && t.date <= date && holding(t) === holding({ ...o, memberId: o.fromId }))) ?? 0));
  const receivers = (o: Out, toId: string) => ins.filter((r) => r.isin === o.isin && r.toId === toId);

  const used: GiftInUse[] = [];
  const rows: Txn[] = [];
  const tagged = new Map<string, string>();
  const given = new Map<Out, Qty>();
  const refused = new Map<string, Qty>();
  const pair = (o: Out, toId: string) => `${outs.indexOf(o)}|${toId}`;
  const free = (o: Out, toId: string) => o.qty - (given.get(o) ?? 0) - (refused.get(pair(o, toId)) ?? 0);

  const settle = (a: GiftAnswer, o: Out): boolean => {
    if (free(o, a.toId) < a.qty || (o.kind !== 'left' && o.qty !== a.qty) || !canAsk(o, a.toId)) return false;
    if (!a.gift) { refused.set(pair(o, a.toId), (refused.get(pair(o, a.toId)) ?? 0) + a.qty); return true; }
    for (const r of receivers(o, a.toId)) {
      const date = dayFor(o, r, a.qty, (n) => n >= a.qty, a.date);
      if (!date) continue;
      const from = byId.get(o.fromId)!, id = `gift|${holding({ ...o, memberId: o.fromId })}|${a.toId}|${date}|${used.length}`;
      const to = byId.get(a.toId)!, clubbedTo = clubbing(from, to, members, asOf)?.taxedInId;
      const clubbedMaybe = clubbedTo && to.relation !== 'daughter_in_law' && pairRelation(from, to, members) === 'child_in_law';
      // A child who has turned 18 this tax year: sales before the birthday were still a parent's income.
      const adult = !clubbedTo && to.dob ? addMonths(to.dob, 18 * 12) : '';
      const asMinor = adult > rulesFor(asOf).start ? clubbing(from, to, members, addDays(adult, -1)) : null;
      const unsure = lotsUnsure(o, r, a.qty, date);
      // The file's average for its own units; the exit's value where the file mixes in others.
      const share = r.file?.cost != null ? Math.floor((r.file.cost * a.qty) / r.file.qty) : undefined;
      const onlyGift = !!r.file && r.file.qty <= a.qty;
      // An average that mixes in the receiver's own units isn't what the broker holds the gifted ones at: not known.
      const brokerCost = unsure ? undefined : o.amount == null ? (onlyGift ? share : undefined) : onlyGift && share != null ? Math.min(o.amount, share) : o.amount;
      given.set(o, (given.get(o) ?? 0) + a.qty);
      r.used += a.qty;
      used.push({ id, answer: a, fromId: o.fromId, fromAccount: o.account, toId: a.toId, toAccount: r.account, isin: o.isin, qty: a.qty, date, booked: o.kind !== 'left', ...(clubbedTo ? { clubbedTo } : {}), ...(clubbedMaybe ? { clubbedMaybe: true as const } : {}), ...(brokerCost != null ? { brokerCost } : {}) });
      const base = { isin: o.isin, date, qty: a.qty, source: `Gift from ${from.name}` };
      if (o.kind === 'sale') for (const row of o.rows) tagged.set(row, id);
      else rows.push({ ...base, id: `${id}|out`, memberId: o.fromId, account: o.account, side: 'sell', amount: 0, left: true, giftOut: id });
      rows.push({
        ...base, ...(unsure ? { date: r.front } : {}), id: `${id}|in`, memberId: a.toId, account: r.account, side: 'buy', amount: brokerCost ?? share ?? 0,
        giftIn: { id, fromId: o.fromId, on: date, ...(clubbedTo ? { clubbedTo } : {}), ...(clubbedMaybe ? { clubbedMaybe: true as const } : {}), ...(asMinor ? { clubbedBefore: { to: asMinor.taxedInId, until: adult } } : {}), ...(unsure ? { unsureCost: leastCost(o, r, a.qty, date) } : {}), ...(brokerCost != null ? { broker: { cost: brokerCost, qty: a.qty } } : {}) },
      });
      return true;
    }
    return false;
  };
  const sameUnits = (a: GiftAnswer, o: Out) => o.fromId === a.fromId && o.isin === a.isin && normAccount(o.account) === normAccount(a.fromAccount);
  // An answer goes to the exit of its own day first, then to units with no date, whose day moves with newer files. Only
  // then to an exit before the day asked: a Tax P&L imported since has dated those units.
  const rest = input.answers.filter((a) => !outs.some((o) => o.kind !== 'left' && o.date === a.date && sameUnits(a, o) && settle(a, o)));
  for (const a of rest) {
    if (!outs.some((o) => o.kind === 'left' && sameUnits(a, o) && settle(a, o))) outs.some((o) => o.kind !== 'left' && o.date < a.date && sameUnits(a, o) && settle(a, o));
  }

  const open = outs.flatMap((o) => members.flatMap((to): GiftQuestion[] => {
    const qty = free(o, to.id);
    if (qty <= 0 || !canAsk(o, to.id)) return [];
    const no = refused.get(pair(o, to.id)) ?? 0;
    // A sale already answered in part has nothing more to ask.
    if (o.kind !== 'left' && qty !== o.qty) return [];
    for (const r of receivers(o, to.id)) {
      const date = dayFor(o, r, qty, (n) => (o.covered ? n - no >= qty : n === qty));
      if (date) return [{ fromId: o.fromId, fromAccount: o.account, toId: to.id, toAccount: r.account, isin: o.isin, qty, date, booked: o.kind !== 'left' }];
    }
    return [];
  }));
  return { open, used, rows, tagged };
}
