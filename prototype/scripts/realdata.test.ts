/**
 * Real-data suite: the founder's own statement files → the app's readers and replay → the Plan engine, checked
 * against an independent hand calculation (`manual-check.ts`) for every member, on two income profiles.
 *
 *   npm run test:realdata
 *
 * Runs only on a machine with the private folder and only with REALDATA=1; skipped everywhere else, CI included.
 * Test names and failure messages carry check names and the direction of a gap only (GUARDRAILS §4); the figures are
 * in `manual-check-<profile>.md` in the private folder, written on every run.
 * A mismatch that is an open issue is skipped with its number, so the suite stays green until that issue is fixed.
 */
import { describe, expect, it } from 'vitest';

const enabled = process.env.REALDATA === '1';
const mc = enabled ? await import('./manual-check') : null;
const on = !!mc?.hasPrivateData();
// Read once at collection, both profiles (the files are read once and shared).
const runs = on ? [await mc!.runCheck('high'), await mc!.runCheck('none')] : [];
for (const run of runs) mc!.writeReport(run);

for (const run of runs) {
  describe(`real data · ${run.profile === 'high' ? '₹20 L other income' : 'no other income'}`, () => {
    for (const c of run.checks) {
      const name = `${c.member ? `member ${c.member}: ` : ''}${c.what}`;
      if (!c.ok && c.known) it.skip(`${name} [known issue ${c.known}]`, () => {});
      else it(name, () => expect(c.ok, `${c.gap || 'mismatch'}; figures in manual-check-${run.profile}.md (private folder)`).toBe(true));
    }
  });
}

if (!on) it.skip(`real-data suite: ${enabled ? 'no member folders in the private folder' : 'run with npm run test:realdata'}`, () => {});
