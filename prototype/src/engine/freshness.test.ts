import { describe, expect, it } from 'vitest';
import { QTY_SCALE, type Txn } from './types';
import type { HeldPosition } from './openingLots';
import { OLD_DATA_DAYS, accountKey, isOld, newestEvidence, newestRoomEvidence } from './freshness';

const buy = (date: string, source: string, account: string): Txn => ({
  id: `${source}|${date}`, memberId: 'a', isin: 'INE000A01010', date, side: 'buy', qty: QTY_SCALE, amount: 100_00, source, account,
});
const held = (asOf: string | undefined, account = ' zerodha '): HeldPosition => ({
  memberId: 'a', isin: 'INE000A01010', account, qty: QTY_SCALE, asOf, source: 'Zerodha holdings',
});
const pnl = (from: string | null, to: string | null, account = 'Zerodha') => ({ memberId: 'a', account, importId: `${from}${to}`, summary: { from, to } });

describe('newest evidence per account', () => {
  it('takes the latest of holdings file, last tradebook trade and P&L end', () => {
    const m = newestEvidence({
      txns: [buy('2026-03-31', 'Trade history (Zerodha)', 'Zerodha')],
      positions: [held('2026-04-15')],
      brokerSummaries: [pnl('2026-04-01', '2026-06-30')],
    });
    expect(m.get('a|zerodha')).toBe('2026-06-30');
    expect(m.size).toBe(1);
  });

  it('ignores undated holdings, non-tradebook txns and P&Ls with no end', () => {
    const m = newestEvidence({
      txns: [buy('2026-05-01', 'test', 'Zerodha')],
      positions: [held(undefined)],
      brokerSummaries: [pnl('2026-04-01', null)],
    });
    expect(m.size).toBe(0);
  });

  it('ignores a superseded P&L and an older holdings file', () => {
    const pnls = newestEvidence({ txns: [], brokerSummaries: [pnl('2026-04-01', '2026-09-30'), pnl('2026-04-01', '2026-06-30')] });
    expect(pnls.get('a|zerodha')).toBe('2026-09-30');
    const files = newestEvidence({ txns: [], positions: [held('2026-05-01'), held('2026-03-01')] });
    expect(files.get('a|zerodha')).toBe('2026-05-01');
  });

  it('a fund CAS alone dates its account', () => {
    const m = newestEvidence({ txns: [buy('2026-01-15', 'Mutual fund CAS (CAMS / KFintech)', 'Folio 123/45'), buy('2026-03-31', 'Mutual fund CAS (CAMS / KFintech)', 'Folio 123/45')] });
    expect(m.get(accountKey('a', 'Folio 123/45'))).toBe('2026-03-31');
    expect(isOld('2026-03-31', '2026-11-24')).toBe(true);
  });

  it('room evidence leaves out holdings files: they date the units, not gains booked since', () => {
    const state = {
      txns: [buy('2026-03-31', 'Trade history (Zerodha)', 'Zerodha'), buy('2026-02-01', 'Mutual fund CAS (CAMS / KFintech)', 'Folio 123/45')],
      positions: [held('2026-11-20'), held('2026-11-20', 'Angel One')],
      brokerSummaries: [pnl('2026-04-01', '2026-06-30', 'Upstox')],
    };
    const room = newestRoomEvidence(state);
    // One trade each, not reaching back to 1 April of its year: the room is dated the day before it (#48).
    expect(room.get('a|zerodha')).toBe('2025-03-31');
    expect(room.get(accountKey('a', 'Folio 123/45'))).toBe('2025-03-31');
    expect(room.get('a|upstox')).toBe('2026-06-30');
    expect(room.has('a|angel one')).toBe(false);
    expect(newestEvidence(state).get('a|zerodha')).toBe('2026-11-20');
  });

  it('a combined CAS dates its folio accounts too', () => {
    const m = newestEvidence({ txns: [buy('2026-03-31', 'Combined CAS', 'Folio 123/45')] });
    expect(m.get(accountKey('a', 'Folio 123/45'))).toBe('2026-03-31');
  });

  it('isOld: 29 days is not old, 30 is', () => {
    expect(OLD_DATA_DAYS).toBe(30);
    expect(isOld('2026-10-16', '2026-11-14')).toBe(false);
    expect(isOld('2026-10-15', '2026-11-14')).toBe(true);
  });
});

describe('a fund statement is dated by its period end', () => {
  const F = 'Folio 1234567/89';
  const fundBuy = buy('2025-06-01', 'Mutual fund CAS (CAMS / KFintech)', F);
  const st = (statementFrom: string, statementTo: string, accounts = [F, 'Folio 7654321']) => ({ memberId: 'a', statementFrom, statementTo, accounts });
  const at = (m: Map<string, string>, folio = F) => m.get(accountKey('a', folio));

  it('a statement from before the first trade dates the folio in both maps', () => {
    const imports = [st('2020-04-01', '2026-11-15')];
    for (const m of [newestEvidence({ txns: [fundBuy], imports }), newestRoomEvidence({ txns: [fundBuy], imports })]) expect(at(m)).toBe('2026-11-15');
  });

  it('a folio with no trades in any file is not dated by a statement alone', () => {
    expect(at(newestEvidence({ txns: [fundBuy], imports: [st('2020-04-01', '2026-11-15')] }), 'Folio 7654321')).toBeUndefined();
  });

  it('a statement that leaves a gap after the earlier evidence does not date the folio', () => {
    for (const imports of [[st('2020-04-01', '2026-06-30'), st('2026-11-01', '2026-11-15')], [st('2026-11-01', '2026-11-15'), st('2020-04-01', '2026-06-30')]]) {
      expect(at(newestRoomEvidence({ txns: [fundBuy], imports }))).toBe('2026-06-30');
    }
  });

  it('a statement that starts after 1 April of the year it reaches does not date the folio: an earlier sale may be in no file', () => {
    const augBuy = buy('2026-08-01', 'Mutual fund CAS (CAMS / KFintech)', F);
    expect(at(newestRoomEvidence({ txns: [augBuy], imports: [st('2026-07-01', '2026-11-15')] }))).toBe('2026-03-31'); // nor its trade (#48)
    expect(at(newestRoomEvidence({ txns: [augBuy], imports: [st('2026-04-01', '2026-11-15')] }))).toBe('2026-11-15');
  });

  it('a chain may cross 1 April, and a statement ending in Jan–Mar starts from the April before', () => {
    const oldBuy = buy('2025-02-01', 'Mutual fund CAS (CAMS / KFintech)', F);
    expect(at(newestRoomEvidence({ txns: [oldBuy], imports: [st('2024-04-01', '2026-03-31'), st('2026-04-01', '2026-11-15')] }))).toBe('2026-11-15');
    expect(at(newestRoomEvidence({ txns: [oldBuy], imports: [st('2024-04-01', '2025-02-15')] }))).toBe('2025-02-15');
    expect(at(newestRoomEvidence({ txns: [oldBuy], imports: [st('2024-05-01', '2025-02-15')] }))).toBe('2024-03-31'); // nor its trade (#48)
  });

  it('back-to-back monthly statements carry the date forward, in any import order', () => {
    const chain = [st('2020-04-01', '2026-09-30'), st('2026-10-01', '2026-10-31'), st('2026-11-01', '2026-11-30')];
    expect(at(newestRoomEvidence({ txns: [fundBuy], imports: chain }))).toBe('2026-11-30');
    expect(at(newestRoomEvidence({ txns: [fundBuy], imports: [...chain].reverse() }))).toBe('2026-11-30');
  });

  it('an import saved before the period was read dates by its transactions as before', () => {
    expect(at(newestEvidence({ txns: [fundBuy], imports: [{ memberId: 'a' }] }))).toBe('2025-06-01');
  });
});

describe('room is dated only by files that cover the tax year from 1 April (#48)', () => {
  const at = (m: Map<string, string>, k = 'a|zerodha') => m.get(k);
  const tb = (date: string) => buy(date, 'Trade history (Zerodha)', 'Zerodha');

  it('a tradebook of the last month alone does not date the room: an earlier sale this year may be in no file', () => {
    const room = newestRoomEvidence({ txns: [tb('2026-11-10'), tb('2026-11-20')] });
    expect(at(room)).toBe('2026-03-31');
    expect(at(newestEvidence({ txns: [tb('2026-11-10'), tb('2026-11-20')] }))).toBe('2026-11-20'); // the units are still dated by it
  });

  it('a tradebook whose trades reach back across 1 April dates the room by its newest trade', () => {
    expect(at(newestRoomEvidence({ txns: [tb('2026-03-20'), tb('2026-11-20')] }))).toBe('2026-11-20');
  });

  it('a fund statement of 1 Jul to 15 Nov with a 10 Nov trade does not clear the room, even with older trades', () => {
    const F = 'Folio 1';
    const cas = (date: string) => buy(date, 'Mutual fund CAS (CAMS / KFintech)', F);
    const room = newestRoomEvidence({ txns: [cas('2024-06-01'), cas('2026-11-10')], imports: [{ memberId: 'a', statementFrom: '2026-07-01', statementTo: '2026-11-15', accounts: [F] }] });
    expect(at(room, accountKey('a', F))).toBe('2026-03-31');
  });

  it('a P&L dates the room only when it starts by 1 April of its year', () => {
    expect(at(newestRoomEvidence({ txns: [], brokerSummaries: [pnl('2026-10-01', '2026-11-30')] }))).toBe('2026-03-31');
    expect(at(newestRoomEvidence({ txns: [], brokerSummaries: [pnl('2026-04-01', '2026-11-30')] }))).toBe('2026-11-30');
    expect(at(newestRoomEvidence({ txns: [tb('2026-11-10')], brokerSummaries: [pnl('2026-04-01', '2026-10-31')] }))).toBe('2026-10-31');
  });

  it('the answer is the same whatever order the files came in', () => {
    const t = (date: string, importId: string) => ({ ...tb(date), importId });
    const a = [t('2026-03-10', 'A'), t('2026-10-20', 'A')], b = [t('2026-12-05', 'B')];
    expect(at(newestRoomEvidence({ txns: [...a, ...b] }))).toBe('2026-12-05');
    expect(at(newestRoomEvidence({ txns: [...b, ...a] }))).toBe('2026-12-05');
  });

  it('a room date from last year still moves up to the day before this 1 April', () => {
    expect(at(newestRoomEvidence({ txns: [tb('2026-11-10')], brokerSummaries: [pnl('2025-04-01', '2025-11-30')] }))).toBe('2026-03-31');
  });
});

describe('tradebook spans per file: a gap between two tradebooks is seen (#225)', () => {
  const at = (m: Map<string, string>, k = 'a|zerodha') => m.get(k);
  const tb = (date: string) => buy(date, 'Trade history (Zerodha)', 'Zerodha');
  const span = (from: string, to: string, account = 'Zerodha') => ({ memberId: 'a', tradeSpans: [{ account, from, to }] });

  it('an old tradebook plus one of the last month does not clear the mark', () => {
    // File A: 1 Jun 2025. File B: 10 and 20 Nov 2026. A sale between them may be in no file.
    const room = newestRoomEvidence({ txns: [tb('2025-06-01'), tb('2026-11-10'), tb('2026-11-20')], imports: [span('2025-06-01', '2025-06-01'), span('2026-11-10', '2026-11-20')] });
    expect(at(room)).toBe('2026-03-31');
  });

  it('a re-exported full-year tradebook clears it, in either import order', () => {
    const txns = [tb('2025-06-01'), tb('2026-03-20'), tb('2026-11-20')];
    const older = span('2025-06-01', '2025-06-01'), full = span('2025-06-01', '2026-11-20');
    expect(at(newestRoomEvidence({ txns, imports: [older, full] }))).toBe('2026-11-20');
    expect(at(newestRoomEvidence({ txns, imports: [full, older] }))).toBe('2026-11-20');
  });

  it('spans are matched by account, whatever its spaces and case', () => {
    expect(at(newestRoomEvidence({ txns: [tb('2026-03-20'), tb('2026-11-20')], imports: [span('2026-03-20', '2026-11-20', ' zerodha ')] }))).toBe('2026-11-20');
  });

  it('older saves, with no span on any import, keep the account-wide rule', () => {
    expect(at(newestRoomEvidence({ txns: [tb('2025-06-01'), tb('2026-11-10'), tb('2026-11-20')], imports: [{ memberId: 'a' }] }))).toBe('2026-11-20');
  });

  it('a family saved with a tradebook that has no span keeps the account-wide rule after a new tradebook (#225 review)', () => {
    // Saved before spans: trades 2 Apr 2025 to 30 Oct 2026. Then a November file with its span.
    const legacy = { memberId: 'a', format: 'Trade history (Zerodha)' };
    const room = newestRoomEvidence({ txns: [tb('2025-04-02'), tb('2026-10-30'), tb('2026-11-10'), tb('2026-11-28')], imports: [legacy, span('2026-11-10', '2026-11-28')] });
    expect(at(room)).toBe('2026-11-28');
  });

  it('spans that overlap or meet chain into one; a gap between them does not', () => {
    const txns = [tb('2025-06-01'), tb('2026-05-01'), tb('2026-11-20')];
    expect(at(newestRoomEvidence({ txns, imports: [span('2025-06-01', '2026-05-01'), span('2026-05-02', '2026-11-20')] }))).toBe('2026-11-20');
    expect(at(newestRoomEvidence({ txns, imports: [span('2025-06-01', '2026-05-01'), span('2026-04-20', '2026-11-20')] }))).toBe('2026-11-20');
    // One file per tax year: its first trade on 7 Apr says nothing about 1 to 6 Apr, so the mark stays until this year's tax P&L.
    expect(at(newestRoomEvidence({ txns, imports: [span('2025-04-03', '2026-03-27'), span('2026-04-07', '2026-11-20')] }))).toBe('2026-03-31');
  });

  it('the units are still dated by the newest trade', () => {
    expect(at(newestEvidence({ txns: [tb('2025-06-01'), tb('2026-11-20')], imports: [span('2025-06-01', '2025-06-01'), span('2026-11-20', '2026-11-20')] }))).toBe('2026-11-20');
  });
});

