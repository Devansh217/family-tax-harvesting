import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { computeFamily } from '../src/engine/family';
import { statusRecord, type RecommendationRecord } from '../src/engine/records';
import { FY_2026_27 } from '../src/engine/rules';
import type { Member, Security, Txn } from '../src/engine/types';

// Smoke tests on the sample (Mehta) family: every new browser context starts with an empty IndexedDB, signed out,
// so the app opens the sample. Each screen must show its main heading, log no console errors and not scroll sideways.

// Every test runs on one fixed day (#215). The sample's dates are fixed, so on the real date its plan changes as lots
// turn long-term (Arjun's HDFC Bank wait ends 7 Dec 2026) and the tax year rolls over on 1 Apr 2027. 3 Dec 2026 is
// after the newest close the tests serve (2 Dec) and before that wait ends. Timers still run (Playwright's setFixedTime).
const NOW = new Date('2026-12-03T10:00:00+05:30');
const TODAY = '2026-12-03';

const SIZES = [
  { name: 'desktop', use: { viewport: { width: 1280, height: 860 } } },
  { name: 'phone', use: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } },
];

const SCREENS: Array<{ route: string; heading: string | RegExp }> = [
  // Home's h1 is the headline sentence, "The Mehta family can make ₹X …" (#141).
  { route: 'home', heading: /Mehta family/ },
  { route: 'plan', heading: 'Plan' },
  { route: 'simulate', heading: 'Simulate a sale' },
  { route: 'family', heading: 'Family' },
  { route: 'import', heading: 'Import statements' },
  { route: 'about', heading: 'About and privacy' },
  { route: 'account', heading: 'Sign in to Harvesting' },
  { route: 'setup', heading: 'Family setup' },
  // The sample's members (src/sample.ts).
  { route: 'member-a', heading: 'Arjun' },
  { route: 'member-m', heading: 'Meera' },
  { route: 'member-r', heading: 'Ramesh' },
  { route: 'member-s', heading: 'Sunita' },
  { route: 'member-k', heading: 'Kabir' },
];

/** Collects console errors and uncaught page errors from the moment the page is created. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

async function open(page: Page, route: string) {
  await page.goto(`./#${route}`);
  // "Opening your family…" shows while the encrypted copy is read; the screen follows.
  await expect(page.getByRole('status').filter({ hasText: 'Opening your family' })).toHaveCount(0);
}

/** The first screen of a real family with no files. */
const ONBOARDING = 'Start with you, then add your family';

const h1 = (page: Page, name: string | RegExp) => page.getByRole('heading', { level: 1, name, ...(typeof name === 'string' ? { exact: true } : {}) });

/** Plan's "Done this season" list. */
const doneSection = (page: Page) => page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Done this season' }) });

/** Plan's "Gifts to family who pay less tax" section. */
const placementSection = (page: Page) => page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Gifts to family who pay less tax' }) });

/** Restores a made-up family from a backup built in the test. */
async function restore(page: Page, state: unknown) {
  await open(page, 'family');
  await page.locator('input[type="file"]').setInputFiles({ name: 'family.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(state)) });
  await expect(page.getByText('Backup restored')).toBeVisible();
}

/** Leaves the sample for an own family and opens the Import screen's family table. */
async function startOwnFamilyImport(page: Page) {
  await open(page, 'home');
  await page.getByRole('button', { name: 'Start my own family' }).click();
  // Leaving the sample opens "Start with you", which adds "You" to the family.
  await expect(page).toHaveURL(/#home$/);
  await expect(h1(page, ONBOARDING)).toBeVisible();
  await page.evaluate(() => { location.hash = 'import'; });
  await expect(h1(page, 'Import statements')).toBeVisible();
}

/** The family table's member rows. */
const memberRows = (page: Page) => page.getByRole('button', { name: /: open checklist$/ });

/**
 * A tiny PDF with the standard security handler and a user-password check that no password passes, so the reader asks
 * for one. It holds no content: it only needs to be locked.
 */
function lockedPdf(): Buffer {
  const hex = (b: number) => b.toString(16).padStart(2, '0').repeat(32);
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [] /Count 0 >>',
    `<< /Filter /Standard /V 1 /R 2 /O <${hex(0x11)}> /U <${hex(0x22)}> /P -4 >>`,
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Encrypt 3 0 R /ID [<${'ab'.repeat(16)}> <${'ab'.repeat(16)}>] >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** A one-page PDF with each word drawn at its own position (x, y in points), for the PDF table reader. */
function textPdf(words: [string, number, number][]): Buffer {
  const esc = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`);
  const stream = words.map(([t, x, y]) => `BT /F1 7 Tf ${x} ${y} Td (${esc(t)}) Tj ET`).join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** A made-up Tax P&L in an Angel-like layout: title lines, a delivery section and three sold lots. */
const TAX_PNL_COLS = ['ISIN', 'Scrip Name', 'Qty', 'Buy Date', 'Sell Date', 'Buy Value', 'Sell Value', 'Charges', 'Long Term', 'Short Term'];
const TAX_PNL_LOTS = [
  ['INE000T01011', 'TESTA', '10', '02-01-2025', '05-05-2026', '1000.00', '1500.00', '20.00', '480.00', '0.00'],
  ['INE000T01029', 'TESTB', '5', '01-04-2026', '06-06-2026', '2000.00', '1800.00', '10.00', '0.00', '-210.00'],
  ['INE000T01037', 'TESTC', '8', '10-04-2026', '07-07-2026', '800.00', '1000.00', '5.00', '0.00', '195.00'],
];
function taxPnlPdf(lots = TAX_PNL_LOTS): Buffer {
  const xs = [30, 110, 190, 230, 290, 350, 420, 490, 550, 620];
  const words: [string, number, number][] = [['Angel One', 30, 560], ['Tax P&L', 30, 548], ['Delivery P&L', 30, 520]];
  TAX_PNL_COLS.forEach((c, i) => words.push([c, xs[i]!, 500]));
  lots.forEach((lot, r) => lot.forEach((c, i) => words.push([c, xs[i]!, 485 - r * 14])));
  return textPdf(words);
}

async function expectNoSideScroll(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(scroll, 'page scrolls sideways').toBeLessThanOrEqual(client);
}

for (const size of SIZES) {
  test.describe(size.name, () => {
    test.use(size.use);
    let errors: string[] = [];
    test.beforeEach(async ({ page }) => { errors = watchErrors(page); await page.clock.setFixedTime(NOW); });
    test.afterEach(() => { expect(errors, 'console errors').toEqual([]); });

    test.describe('screens', () => {
      for (const s of SCREENS) {
        test(`#${s.route}`, async ({ page }) => {
          await open(page, s.route);
          await expect(h1(page, s.heading)).toBeVisible();
          await expectNoSideScroll(page);
        });
      }
    });

    test.describe('flows', () => {
      test('tick a move on Home', async ({ page }) => {
        await open(page, 'home');
        const first = page.getByRole('button', { name: /^Mark done: / }).first();
        const title = (await first.getAttribute('aria-label'))!.replace(/^Mark done: /, '');
        await first.click();
        // Home lists only moves still to do, so the ticked one leaves the list and shows under "Done this season" on Plan.
        await expect(page.getByRole('button', { name: `Mark done: ${title}`, exact: true })).toHaveCount(0);
        await open(page, 'plan');
        await expect(doneSection(page).getByText(title, { exact: true })).toBeVisible();
      });

      test('tick and untick a move on Plan', async ({ page }) => {
        // The sample's only "cut this year's tax" move is Arjun's HDFC Bank wait, which ends 7 Dec 2026: the suite's day is before it.
        await open(page, 'plan');
        // Nothing ticked yet: the line says what the moves can cut, not that tax was cut (GUARDRAILS §1).
        const nowLine = page.getByTestId('now-total');
        await expect(nowLine).toContainText(/^Moves can cut ₹[\d,]+ from this year’s tax, estimated$/);
        const first = page.getByRole('button', { name: /^Mark done: / }).first();
        const title = (await first.getAttribute('aria-label'))!.replace(/^Mark done: /, '');
        await first.click();
        const row = doneSection(page).locator('.move').filter({ hasText: title });
        await expect(row).toBeVisible();
        await row.getByRole('button', { name: 'Not done' }).click();
        await expect(page.getByRole('button', { name: `Mark done: ${title}`, exact: true })).toHaveAttribute('aria-pressed', 'false');
        await expectNoSideScroll(page);
      });

      test('Simulate amount with the 25/50/75/All picks', async ({ page }) => {
        await open(page, 'simulate');
        const amount = page.getByLabel('Amount to sell (₹)');
        const picks = page.getByRole('group', { name: 'Share of the largest holding' });
        // Opens at All of the largest holding.
        await expect(picks.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');
        const all = Number(await amount.inputValue());
        expect(all).toBeGreaterThan(0);
        const seen: number[] = [];
        for (const label of ['25%', '50%', '75%', 'All']) {
          const b = picks.getByRole('button', { name: new RegExp(`^${label}`) });
          await b.click();
          await expect(b).toHaveAttribute('aria-pressed', 'true');
          seen.push(Number(await amount.inputValue()));
        }
        // Each pick sells more, and All comes back to the full holding.
        expect(seen[0]).toBeLessThan(seen[1]!);
        expect(seen[1]).toBeLessThan(seen[2]!);
        expect(seen[2]).toBeLessThan(seen[3]!);
        expect(seen[3]).toBe(all);
        await expectNoSideScroll(page);
      });

      test('Compare is gone: no nav item, and an old #compare link opens Home', async ({ page }) => {
        await open(page, 'compare');
        await expect(h1(page, /Mehta family/)).toBeVisible();
        await expect(page.locator('nav a[href="#compare"]')).toHaveCount(0);
        await expect(page.getByRole('link', { name: 'Compare', exact: true })).toHaveCount(0);
      });

      test('Before you start: Show details, then I understand', async ({ page }) => {
        await open(page, 'home');
        const card = page.getByRole('region', { name: 'Before you start' });
        await expect(card).toBeVisible();
        const body = card.getByText('It does not recommend buying', { exact: false });
        await expect(body).toBeHidden();
        await card.getByText('Show details').click();
        await expect(body).toBeVisible();
        await card.getByRole('button', { name: 'I understand' }).click();
        await expect(card).toHaveCount(0);
        // The choice is saved in this browser.
        await page.reload();
        await expect(h1(page, /Mehta family/)).toBeVisible();
        await expect(page.getByRole('region', { name: 'Before you start' })).toHaveCount(0);
      });

      test('a missing screen file after a deploy reloads once, inside the screen transition', async ({ page }) => {
        // The first request for Simulate's code fails, as it does when a deploy has replaced the file.
        let failed = 0;
        await page.route(/\/assets\/Simulate-[^/]+\.js$/, (route) => (failed++ === 0 ? route.abort() : route.continue()));
        await open(page, 'home');
        const reloaded = page.waitForEvent('load');
        await page.evaluate(() => { location.hash = 'simulate'; });
        await reloaded;
        await expect(h1(page, 'Simulate a sale')).toBeVisible();
        expect(failed).toBe(2);
        // The failed file and the screen that could not load log errors before the reload (as on main), and WebKit
        // reports the prices fetch the reload cut short; nothing after.
        expect(errors.every((e) => /Failed to load resource|Simulate'\)|Failed to fetch|Importing a module script failed|error loading dynamically imported module|prices\/\S+ due to access control checks|Fetch API cannot load \S+\/prices\//i.test(e)), errors.join('\n')).toBe(true);
        errors.length = 0;
      });

      test('Start my own family through setup', async ({ page }) => {
        await open(page, 'home');
        await page.getByRole('button', { name: 'Start my own family' }).click();
        await expect(page).toHaveURL(/#home$/);
        await expect(h1(page, ONBOARDING)).toBeVisible();
        await open(page, 'setup');
        await expect(h1(page, 'Family setup')).toBeVisible();
        const name = page.getByLabel('Name', { exact: true });
        await expect(name).toHaveValue('You');
        await name.fill('Priya');
        await page.getByRole('button', { name: 'Next' }).click();
        await expect(page.getByText('Step 2 of 3')).toBeVisible();
        await page.getByRole('button', { name: 'Next' }).click();
        await expect(page.getByText('Step 3 of 3')).toBeVisible();
        await expectNoSideScroll(page);
        await page.getByRole('button', { name: 'Done' }).click();
        await expect(page).toHaveURL(/#home$/);
        // A family of one with no files lands on "Start with you", with the name from setup on the first card.
        await expect(h1(page, ONBOARDING)).toBeVisible();
        await expect(page.getByRole('button', { name: 'Start my own family' })).toHaveCount(0);
        await expect(page.getByLabel('Name', { exact: true }).first()).toHaveValue('Priya');
        await page.getByRole('button', { name: 'Just me for now' }).click();
        await expect(page).toHaveURL(/#import$/);
        // The skip lasts until a reload, so go back without one.
        await page.evaluate(() => { location.hash = 'home'; });
        await expect(h1(page, /^Your family/)).toBeVisible();
        await expect(page.getByRole('link', { name: /Priya/ }).first()).toBeVisible();
      });

      test('onboarding: a removed card can be undone, and a half-filled card is dropped on leaving', async ({ page }) => {
        await open(page, 'home');
        await page.getByRole('button', { name: 'Start my own family' }).click();
        await expect(h1(page, ONBOARDING)).toBeVisible();
        const ack = page.getByRole('button', { name: 'I understand' });
        if (await ack.count()) await ack.click();
        await page.getByRole('button', { name: '+ Sibling' }).click();
        await expect(page.getByRole('region', { name: 'Sibling' })).toBeVisible();
        // The new card's first field takes focus.
        await expect(page.getByRole('region', { name: 'Sibling' }).getByLabel('Name', { exact: true })).toBeFocused();
        await page.getByRole('button', { name: 'Remove Sibling' }).click();
        await expect(page.getByRole('region', { name: 'Sibling' })).toHaveCount(0);
        await page.getByRole('button', { name: 'Undo' }).click();
        await expect(page.getByRole('region', { name: 'Sibling' })).toBeVisible();
        // Leaving by the tab bar with the card still empty drops it.
        await page.evaluate(() => { location.hash = 'family'; });
        await expect(h1(page, 'Family')).toBeVisible();
        await expect(page.getByText('Sibling', { exact: true })).toHaveCount(0);
        expect(await page.locator('.li a.grow').count()).toBe(1);
      });

      test('the animation code failing to load leaves every screen visible', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        // It fails before and after the one reload a missing file gets.
        let tries = 0;
        await page.route(/\/assets\/motionFeatures-[^/]+\.js$/, (route) => { tries++; return route.abort(); });
        await open(page, 'home');
        await expect.poll(() => tries).toBe(2);
        await page.waitForLoadState('load');
        await expect(page.locator('[data-screen="home"]')).toBeVisible();
        await page.evaluate(() => { location.hash = 'plan'; });
        await expect(page.locator('[data-screen]')).toHaveCount(1);
        await expect(page.locator('[data-screen="plan"]')).toHaveCSS('opacity', '1');
        errors.length = 0; // the failed file logs before motion turns off
      });

      test('member page: one quiet note, and an unknown-term sale answered short-term', async ({ page }) => {
        // A synthetic family (e2e/fixtures): a ₹10,000 gain from a lot with a guessed date, sold this year, and Test
        // Share B sold three times this year (and once last year) with no purchase history.
        await open(page, 'family');
        await page.locator('input[type="file"]').setInputFiles(new URL('./fixtures/unknown-term-family.json', import.meta.url).pathname);
        await expect(page.getByText('Backup restored')).toBeVisible();
        await open(page, 'member-p');
        await expect(h1(page, 'Priya')).toBeVisible();
        // One calm note, not a red list: this year's gaps grouped per share, older ones behind a closed toggle.
        const note = page.getByRole('note', { name: 'About the imported files' });
        await expect(note).toHaveCount(1);
        await expect(page.locator('.banner.warn')).toHaveCount(0);
        await expect(note.getByText('Test Share B: sold 12 more units than the history shows (Jul–Aug 2026).', { exact: false })).toBeVisible();
        await expect(note.locator('li', { hasText: 'Test Share B: sold' })).toHaveCount(1);
        await expect(note.locator('details')).not.toHaveAttribute('open', '');
        await expect(note.getByText('Older history gaps (no effect on this year\'s tax)')).toBeVisible();
        // The guessed-date gain counts long-term, so it uses room.
        await expect(page.getByText('Free ₹1,15,000', { exact: true })).toBeVisible();
        await expect(page.getByText(/Test Share A, sold 10 Jun 2026: buy date unknown, so we assumed long-term/)).toBeVisible();
        await page.getByRole('button', { name: 'Short-term', exact: true }).click();
        await expect(page.getByText('Only choose this if your contract note or broker P&L shows the shares were held under a year. If it\'s wrong, a move can create tax.')).toBeVisible();
        // Nothing changes until confirmed.
        await expect(page.getByText('Free ₹1,15,000', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Yes, short-term' }).click();
        await expect(page.getByText('Free ₹1,25,000', { exact: true })).toBeVisible();
        await expect(page.getByText(/Test Share A, sold 10 Jun 2026: Term set by you/)).toBeVisible();
        await expectNoSideScroll(page);
        // Change brings the question back and the room with it.
        await page.getByRole('button', { name: 'Change', exact: true }).click();
        await expect(page.getByText('Free ₹1,15,000', { exact: true })).toBeVisible();
        // A buy date under a year before the sale makes it short-term: it asks first, like the Short-term button.
        await page.getByRole('button', { name: 'Add buy date' }).click();
        await page.getByLabel(/Buy date of Test Share A sold 10 Jun 2026/).fill('2026-01-10');
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(page.getByText('Only choose this if your contract note or broker P&L shows the shares were held under a year. If it\'s wrong, a move can create tax.')).toBeVisible();
        await expect(page.getByText('Free ₹1,15,000', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Yes, short-term' }).click();
        await expect(page.getByText('Free ₹1,25,000', { exact: true })).toBeVisible();
        await expect(page.getByText(/Test Share A, sold 10 Jun 2026: Buy date entered by you/)).toBeVisible();
      });

      test('a possible gift is asked about, a yes moves the cost and dates, and Change asks again (#31)', async ({ page }) => {
        // Made-up: Asha's 100 units left her account and Ravi, her father, has 100 his trades don't explain.
        const income = [{ kind: 'other', amount: 5_00_000_00, from: 'manual' }];
        const buy = { id: 'g1', importId: 'i1', memberId: 'a', isin: 'INE000A01011', date: '2022-05-02', side: 'buy', qty: 1_000_000, amount: 10_000_00, source: 'Trade history · x', account: 'Zerodha' };
        const held = (memberId: string, isin: string, qty: number, cost: number) =>
          ({ memberId, isin, account: 'Zerodha', qty, ltQty: 0, cost, asOf: '2026-11-20', source: 'Zerodha holdings', importId: `h-${memberId}`, canTrim: true });
        await restore(page, {
          version: 1, isSample: false, ackGuidance: true, done: {},
          members: [
            { id: 'a', name: 'Asha', relation: 'self', age: 40, dob: '1986-04-10', regime: 'new', income },
            { id: 'r', name: 'Ravi', relation: 'parent', age: 68, dob: '1958-02-01', regime: 'new', income, consent: true },
          ],
          securities: [
            { isin: 'INE000A01011', name: 'Test Share A', taxType: 'equity', listed: true, price: 260_00 },
            { isin: 'INE000B01019', name: 'Test Share B', taxType: 'equity', listed: true, price: 100_00 },
          ],
          txns: [buy], positions: [held('a', 'INE000B01019', 10_000, 100_00), held('r', 'INE000A01011', 1_000_000, 25_000_00)],
        });
        await open(page, 'plan');
        const all = page.getByRole('button', { name: 'Show all' });
        const card = page.getByRole('heading', { name: 'Possible gift in the family' });
        // The card may sit behind "Show all": wait for either before looking.
        await expect(all.or(card).first()).toBeVisible();
        if (await all.count()) await all.click();
        await expect(card).toBeVisible();
        await page.getByRole('link', { name: 'Answer', exact: true }).click();
        await expect(page.getByText('Did Asha gift 100 shares of Test Share A to Ravi?')).toBeVisible();
        await expectNoSideScroll(page);
        const holding = page.getByRole('row').filter({ has: page.getByLabel('Price of Test Share A') });
        await expect(holding.getByText('₹16,000')).toHaveCount(0);
        await page.getByRole('button', { name: 'Yes, a gift' }).click();
        await expect(page.getByText("Asha gifted 100 shares of Test Share A to Ravi. Ravi's cost and buy dates for them are Asha's. Ravi's broker shows ₹25,000 as the cost.")).toBeVisible();
        // The broker counts gifted units from the day they arrived: not a mismatch to warn about.
        await expect(page.getByText(/broker counts/)).toHaveCount(0);
        // ₹26,000 now less Asha's ₹10,000.
        await expect(holding.getByText('₹16,000')).toBeVisible();
        await expectNoSideScroll(page);
        await page.screenshot({ path: test.info().outputPath('gift-answered.png'), fullPage: true });
        await page.getByRole('button', { name: 'Change the answer about Test Share A' }).click();
        await expect(page.getByText('Did Asha gift 100 shares of Test Share A to Ravi?')).toBeVisible();
        await page.screenshot({ path: test.info().outputPath('gift-question.png'), fullPage: true });
        await page.getByRole('button', { name: 'No, sold and bought' }).click();
        await expect(page.getByText("You said Asha didn't gift 100 shares of Test Share A to Ravi.")).toBeVisible();
        await expect(holding.getByText('₹16,000')).toHaveCount(0);
      });

      test('an old account\'s moves are marked and listed as a gap', async ({ page }) => {
        // Synthetic family: Olga's only account has data to 31 Mar 2026, so its harvest rests on old data.
        await open(page, 'family');
        await page.locator('input[type="file"]').setInputFiles(new URL('./fixtures/old-data-family.json', import.meta.url).pathname);
        await expect(page.getByText('Backup restored')).toBeVisible();
        await open(page, 'plan');
        await expect(page.getByText('Based on data from 31 Mar 2026. Check you still hold these before acting.').first()).toBeVisible();
        await expect(page.getByText(/the tax-free room may be smaller/).first()).toBeVisible();
        // The gaps are a deck, one card at a time (#180): lay them all out.
        await expect(page.getByRole('heading', { name: '2 things to clear up' })).toBeVisible();
        await page.getByRole('button', { name: 'Show all' }).click();
        await expect(page.getByText(/Olga's Zerodha: newest data from 31 Mar 2026/)).toBeVisible();
        await expect(page.getByText("Olga's tax-free room: gains booked since 31 Mar 2026 may not be counted. Import this year's tax P&L.")).toBeVisible();
        await open(page, 'home');
        await expect(page.getByText('Based on data from 31 Mar 2026. Check you still hold these before acting.').first()).toBeVisible();
        await expect(page.getByText(/^Leaves out (1 move that rests|\d+ moves that rest) on old data\. See the plan\.$/)).toBeVisible();
      });

      test('the setup banner names who is missing what, and setup clears it (#136)', async ({ page }) => {
        // The sample is complete: no setup banner.
        await open(page, 'home');
        await expect(page.getByRole('link', { name: 'Finish family setup' })).toHaveCount(0);
        // A made-up family as onboarding leaves it: names and dates of birth, no income yet.
        await restore(page, {
          version: 1, isSample: false, ackGuidance: true,
          members: [
            { id: 'a', name: 'Asha', relation: 'self', age: 40, dob: '1986-04-10', regime: 'new' },
            { id: 'r', name: 'Ravi', relation: 'spouse', age: 42, dob: '1984-02-01', regime: 'new', consent: true },
          ],
          securities: [], txns: [], positions: [], done: {},
        });
        await open(page, 'home');
        await expect(page.getByText("Still to add so the tax figures are right: Asha's income and Ravi's income.")).toBeVisible();
        await page.getByRole('link', { name: 'Finish family setup' }).click();
        await expect(h1(page, 'Family setup')).toBeVisible();
        await page.getByRole('button', { name: 'Next' }).click();
        await page.getByRole('group', { name: /give Asha.s income/ }).getByRole('button', { name: 'No income' }).click();
        await page.getByRole('button', { name: 'Next' }).click();
        // The last step says what is still missing before Done.
        await expect(page.getByText("Still to add so the tax figures are right: Ravi's income.")).toBeVisible();
        await page.getByRole('button', { name: 'Back' }).click();
        await page.getByRole('group', { name: /give Ravi.s income/ }).getByRole('button', { name: 'Tax slab' }).click();
        await page.getByRole('combobox', { name: 'Tax slab' }).selectOption('₹8–12 L (10%)');
        await page.getByRole('button', { name: 'Next' }).click();
        await expect(page.getByText(/Still to add/)).toHaveCount(0);
        await page.getByRole('button', { name: 'Done' }).click();
        await expect(page).toHaveURL(/#home$/);
        await expect(page.getByRole('link', { name: 'Finish family setup' })).toHaveCount(0);
        await page.reload();
        await expect(page.getByRole('status').filter({ hasText: 'Opening your family' })).toHaveCount(0);
        await expect(page.getByText('Asha', { exact: false }).first()).toBeVisible();
        await expect(page.getByRole('link', { name: 'Finish family setup' })).toHaveCount(0);
      });

      test('income is a pick-one question: nothing pressed until answered, and a regime change keeps the slab safe (#137)', async ({ page }) => {
        // A made-up member as onboarding leaves her: no income answer yet.
        await restore(page, {
          version: 1, isSample: false, ackGuidance: true,
          members: [{ id: 'a', name: 'Asha', relation: 'self', age: 40, dob: '1986-04-10', regime: 'new' }],
          securities: [], txns: [], positions: [], done: {},
        });
        await open(page, 'setup');
        await page.getByRole('button', { name: 'Next' }).click();
        const choice = page.getByRole('group', { name: 'How would you like to give Asha’s income? Pick one.' });
        await expect(choice).toBeVisible();
        for (const name of ['Amounts', 'Tax slab', 'No income', 'Not sure']) await expect(choice.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');

        // "Not sure" is pressed and says what it means, but still counts as not answered.
        await choice.getByRole('button', { name: 'Not sure' }).click();
        await expect(choice.getByRole('button', { name: 'Not sure' })).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByText(/^Until you add it, we assume the top tax slab/)).toBeVisible();
        // "Tax slab" assumes nothing until a slab is picked: the setup banner still names her.
        await choice.getByRole('button', { name: 'Tax slab' }).click();
        await expect(page.getByText('Pick the slab Asha’s other income falls in after deductions.', { exact: false })).toBeVisible();
        const slab = page.getByRole('combobox', { name: 'Tax slab' });
        await expect(slab).toHaveValue('');
        await page.getByRole('button', { name: 'Next' }).click();
        await expect(page.getByText("Still to add so the tax figures are right: Asha's income.")).toBeVisible();
        await page.getByRole('button', { name: 'Back' }).click();
        await choice.getByRole('button', { name: 'Tax slab' }).click();
        await slab.selectOption('₹8–12 L (10%)');

        // New to old: ₹12 L sits in the old regime's top slab. Back to new: "Above ₹10 L" could be any amount, so the top.
        const regime = page.getByRole('combobox', { name: 'Tax regime' });
        await regime.selectOption('old');
        await expect(slab).toHaveValue('Above ₹10 L (30%)');
        await expect(page.getByText('We moved the slab to the matching one in the old regime, Above ₹10 L (30%). Please check it.')).toBeVisible();
        // A slab is already after deductions, so the old regime's deductions field is not asked for (#165).
        await expect(page.getByLabel(/Total deductions you claim/)).toHaveCount(0);
        await regime.selectOption('new');
        await expect(slab).toHaveValue('Above ₹24 L (30%)');
        await slab.selectOption('₹20–24 L (25%)');
        await expect(page.getByText(/We moved the slab/)).toHaveCount(0);

        // Amounts: the slab rate the plan uses (slabRate, on income after deductions; #140). ₹12,75,000 less ₹75,000 is ₹12 L: 10%.
        await choice.getByRole('button', { name: 'Amounts' }).click();
        const amount = page.getByRole('textbox', { name: 'Per year (₹)' });
        await amount.fill('1275000');
        await expect(page.getByText('The plan uses the 10% slab rate for Asha’s income after the standard deduction.')).toBeVisible();
        await page.screenshot({ path: test.info().outputPath('income-amounts.png'), fullPage: true });
        // Another answer sets the amounts aside; Amounts brings them back.
        await choice.getByRole('button', { name: 'No income' }).click();
        await choice.getByRole('button', { name: 'Amounts' }).click();
        await expect(page.getByText('The plan uses the 10% slab rate for Asha’s income after the standard deduction.')).toBeVisible();
        await page.getByRole('button', { name: 'Next' }).click();
        await expect(page.getByText(/Still to add/)).toHaveCount(0);
      });

      test('a regular fund with a guessed buy date shows the switch card with the tax both ways (#82)', async ({ page }) => {
        // A made-up family: 1,000 units of a regular-plan equity fund at ₹180, cost ₹1,00,000, buy date guessed.
        await restore(page, {
          version: 1, isSample: false, ackGuidance: true,
          members: [{ id: 'a', name: 'Asha', relation: 'self', age: 40, regime: 'new', income: [{ kind: 'other', amount: 20_00_000_00, from: 'manual' }] }],
          securities: [{ isin: 'INF000A01RG1', name: 'Example Flexi Cap Fund', taxType: 'equity', listed: false, plan: 'regular', category: 'Equity Scheme - Flexi Cap Fund', price: 180_00 }],
          txns: [{ id: 'a|INF000A01RG1|opening|i1', importId: 'i1', memberId: 'a', isin: 'INF000A01RG1', date: '2025-10-29', side: 'buy', qty: 1000_0000, amount: 1_00_000_00, source: 'Opening balance (estimated date)', account: 'Angel One', estimated: true }],
          positions: [], done: {},
        });
        await open(page, 'plan');
        const card = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Switch to direct: buy dates needed' }) });
        await expect(card).toBeVisible();
        await expect(card.getByText('Tax on switching: no tax if held over a year, about ₹16,640 if not', { exact: false })).toBeVisible();
        await expect(card.getByText('saves about ₹1,800 a year in fees (estimate)', { exact: false })).toBeVisible();
        await expect(card.getByRole('link', { name: 'Import the fund statement' })).toHaveAttribute('href', '#import-a');
        await expect(card.getByRole('button')).toHaveCount(0); // nothing to tick or date
        await page.screenshot({ path: test.info().outputPath('undated-switch.png'), fullPage: true });
      });

      test('placement section shows a gift to a parent', async ({ page }) => {
        // Synthetic family: Gita (high income) runs a confirmed SIP in a debt fund; Pushpa (parent) has a low income;
        // Hari is Gita's spouse, so money given to him is clubbed back.
        await open(page, 'family');
        await page.locator('input[type="file"]').setInputFiles(new URL('./fixtures/placement-family.json', import.meta.url).pathname);
        await expect(page.getByText('Backup restored')).toBeVisible();
        await open(page, 'plan');
        const section = placementSection(page);
        await expect(section).toBeVisible();
        await expect(section.locator('.move-title').filter({ hasText: "Run ₹16,000 a month of the SIP in Test Bond Fund from Pushpa's account · Gita gifts Pushpa ₹1.92 L a year for it" })).toBeVisible();
        await expect(section.getByText(/^about ₹[\d,]+$/)).toBeVisible();
        await expect(section.getByText('less tax a year', { exact: true })).toBeVisible();
        await expect(section.getByText("Not suggested for Hari: income on money given to them is still taxed as the giver's, or a parent's for a child under 18.")).toBeVisible();
        await section.getByText('Why?').click();
        await expect(section.getByText(/over 10 years, at assumed average returns$/)).toBeVisible();
        await expectNoSideScroll(page);
      });

      test('a switch names the direct plan to buy; a loss on a fund, not a share, says to check the exit load (#76, #115)', async ({ page }) => {
        // A made-up family: one member, a regular-plan fund with a direct twin in the funds file, short-term gains booked
        // this year, and a fund and a share each at a short-term loss.
        await page.route('**/prices/funds.json', (route) => route.fulfill({ json: { date: '2026-11-27', funds: {
          INF0TESTR002: { n: 'Test Flexi Cap Fund', c: 'Equity Scheme - Flexi Cap Fund', p: 'r', o: 'growth' },
          INF0TESTD002: { n: 'Test Flexi Cap Fund', c: 'Equity Scheme - Flexi Cap Fund', p: 'd', o: 'growth' },
          INF0TESTL003: { n: 'Test Midcap Fund', c: 'Equity Scheme - Mid Cap Fund', p: 'd', o: 'growth' },
        } } }));
        const base = JSON.parse(readFileSync(new URL('./fixtures/placement-family.json', import.meta.url), 'utf8')) as { members: unknown[] };
        const t = (id: string, isin: string, date: string, side: 'buy' | 'sell', units: number, rupees: number) =>
          ({ id, memberId: 'g', isin, date, side, qty: units * 10_000, amount: rupees * 100, source: 'Tradebook', account: '' });
        await restore(page, {
          ...base, members: [base.members[0]], confirmedSips: [],
          securities: [
            { isin: 'INF0TESTR002', name: 'Test Flexi Cap Fund - Regular Plan - Growth', taxType: 'equity', listed: false, price: 180_00 },
            { isin: 'INF0TESTL003', name: 'Test Midcap Fund', taxType: 'equity', listed: false, price: 500_00 },
            { isin: 'INETSTC01015', name: 'Test Share A', taxType: 'equity', listed: true, price: 100_00 },
            { isin: 'INETSTD01013', name: 'Test Share B', taxType: 'equity', listed: true, price: 500_00 },
          ],
          txns: [
            t('r1', 'INF0TESTR002', '2023-01-02', 'buy', 1000, 1_00_000),
            t('a1', 'INETSTC01015', '2026-05-04', 'buy', 1000, 50_000),
            t('a2', 'INETSTC01015', '2026-08-03', 'sell', 1000, 1_50_000),
            t('l1', 'INF0TESTL003', '2026-06-01', 'buy', 100, 1_00_000),
            t('b1', 'INETSTD01013', '2026-06-01', 'buy', 100, 1_00_000),
          ],
        });
        await open(page, 'plan');
        const card = (title: RegExp) => page.locator('.move').filter({ has: page.locator('.move-title').filter({ hasText: title }) });
        const sw = card(/^Switch .* of Test Flexi Cap Fund - Regular Plan - Growth to the direct plan$/);
        await expect(sw.getByText('Direct plan to buy: Test Flexi Cap Fund · ISIN INF0TESTD002')).toBeVisible();
        await expect(sw.getByText(/find the direct plan at the fund house/)).toHaveCount(0);
        const exitLoad = 'Check the exit load in your fund statement before selling. Any exit load is not in the figures here.';
        await expect(card(/^Sell and buy back .* of Test Midcap Fund at a loss$/).getByText(exitLoad)).toBeVisible();
        await expect(card(/^Sell and buy back .* of Test Share B at a loss$/)).toBeVisible();
        await expect(card(/^Sell and buy back .* of Test Share B at a loss$/).getByText(/Buy back on the next trading day, not the same day/)).toBeVisible();
        await expect(card(/^Sell and buy back .* of Test Share B at a loss$/).getByText(/exit load/)).toHaveCount(0);
        await expectNoSideScroll(page);
      });

      test('a move seen done in a statement leaves Home, as it does Plan (#154)', async ({ page }) => {
        // A made-up family: one member with two shares held since 2023 at a long-term gain, so the plan has two
        // sell-and-buy-back moves. The statement shows the first one done (a detected_done record, no tick).
        const base = JSON.parse(readFileSync(new URL('./fixtures/placement-family.json', import.meta.url), 'utf8')) as { members: Member[] };
        const t = (id: string, isin: string, units: number, rupees: number): Txn =>
          ({ id, memberId: 'g', isin, date: '2023-01-02', side: 'buy', qty: units * 10_000, amount: rupees * 100, source: 'Tradebook', account: '' });
        const family = {
          ...base, members: [base.members[0]!], confirmedSips: [], recommendations: [] as RecommendationRecord[],
          // An import on file, so Home shows the plan rather than onboarding.
          imports: [{ id: 'i1', memberId: 'g', fileName: 'tradebook.csv', format: 'Trade history', txns: 2, prices: 0, warnings: [], at: '2026-04-01T10:00:00.000Z' }],
          securities: [
            { isin: 'INETSTC01015', name: 'Test Share A', taxType: 'equity', listed: true, price: 100_00 },
            { isin: 'INETSTD01013', name: 'Test Share B', taxType: 'equity', listed: true, price: 100_00 },
          ] as Security[],
          txns: [t('a1', 'INETSTC01015', 500, 25_000), t('b1', 'INETSTD01013', 500, 25_000)],
        };
        const moves = computeFamily(family, TODAY, FY_2026_27).moves.filter((m) => m.kind === 'harvest_gain');
        const seen = moves.find((m) => m.isin === 'INETSTC01015')!;
        expect(moves.map((m) => m.isin).sort()).toEqual(['INETSTC01015', 'INETSTD01013']);
        await restore(page, { ...family, recommendations: [statusRecord(seen, 'detected_done', '2026-12-01T00:00:00.000Z')] });
        const titles = page.locator('.move-title');
        await open(page, 'home');
        await expect(titles.filter({ hasText: 'Test Share B' })).toHaveCount(1);
        await expect(titles.filter({ hasText: 'Test Share A' })).toHaveCount(0);
        await open(page, 'plan');
        await expect(doneSection(page).locator('.move-title').filter({ hasText: 'Test Share A' })).toHaveCount(1);
      });

      test('a reload shows no rupee figure or move until the price files arrive (#142)', async ({ page }) => {
        await restore(page, JSON.parse(readFileSync(new URL('./fixtures/placement-family.json', import.meta.url), 'utf8')));
        // Hold every price file until the test lets them through.
        let release = () => {};
        const arrived = new Promise<void>((r) => { release = r; });
        await page.route('**/prices/*.json', async (route) => {
          await arrived;
          const funds = route.request().url().endsWith('funds.json');
          await route.fulfill({ json: funds ? { date: '2026-12-02', funds: {} } : { date: '2026-12-02', prices: {} } });
        });
        await page.goto('./#plan');
        // Plan shows once this page's own price files are in (or after 4 s): a reload that cuts them short is a page error in WebKit (#208).
        await expect(h1(page, 'Plan')).toBeVisible();
        await page.reload();
        await expect(page.getByRole('status').filter({ hasText: 'Opening your family' })).toHaveCount(0);
        const waiting = page.getByRole('status').filter({ hasText: 'Getting the latest closing prices' });
        await expect(waiting).toHaveCount(1);
        await expect(page.getByText('Getting the latest closing prices…')).toBeVisible();
        await expect(page.locator('main')).not.toContainText('₹');
        await expect(page.locator('.move')).toHaveCount(0);
        await page.evaluate(() => { location.hash = 'home'; });
        await expect(waiting).toHaveCount(1);
        await expect(page.locator('main')).not.toContainText('₹');
        await page.evaluate(() => { location.hash = 'plan'; });
        release();
        await expect(waiting).toHaveCount(0);
        await expect(h1(page, 'Plan')).toBeVisible();
        await expect(page.locator('main')).toContainText('₹');
        await expect(page.locator('.move').first()).toBeVisible();
      });

      test('a latest close that lands after the 4 s wait still re-prices, with an old-price line meanwhile (#142)', async ({ page }) => {
        await restore(page, JSON.parse(readFileSync(new URL('./fixtures/placement-family.json', import.meta.url), 'utf8')));
        let release = () => {};
        const held = new Promise<void>((r) => { release = r; });
        await page.route('**/prices/*.json', async (route) => {
          if (!route.request().url().endsWith('latest.json')) return route.fulfill({ json: {} });
          await held;
          await route.fulfill({ json: { date: '2026-12-02', source: 'test', prices: {} } });
        });
        await page.goto('./#plan');
        // Plan shows once this page's own price files are in (or after 4 s): a reload that cuts them short is a page error in WebKit (#208).
        await expect(h1(page, 'Plan')).toBeVisible();
        await page.reload();
        const line = page.getByText(/^Prices are from your statements; the latest close hasn.t loaded\.$/);
        // The wait ends at about 4 s: the Plan shows, marked as using old prices.
        await expect(h1(page, 'Plan')).toBeVisible({ timeout: 10_000 });
        await expect(line).toBeVisible();
        await expect(page.locator('.move').first()).toBeVisible();
        await page.evaluate(() => { location.hash = 'simulate'; });
        await expect(line).toBeVisible();
        release();
        await expect(line).toHaveCount(0);
      });

      test('no move is recorded as shown until a late funds file lands (#142)', async ({ page }) => {
        let release = () => {};
        const held = new Promise<void>((r) => { release = r; });
        await page.route('**/prices/*.json', async (route) => {
          if (!route.request().url().endsWith('funds.json')) return route.fulfill({ json: {} });
          await held;
          await route.fulfill({ json: { date: '2026-12-02', funds: {} } });
        });
        const records = async () => {
          await page.evaluate(() => { location.hash = 'family'; });
          const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.getByRole('button', { name: /Download a backup/ }).click(),
          ]);
          const { readFile } = await import('node:fs/promises');
          return (JSON.parse(await readFile(await download.path(), 'utf8')).recommendations ?? []) as Array<{ event: string }>;
        };
        await restore(page, JSON.parse(readFileSync(new URL('./fixtures/placement-family.json', import.meta.url), 'utf8')));
        // The wait ends at about 4 s and the Plan shows its moves, but funds.json is still on its way.
        await page.evaluate(() => { location.hash = 'plan'; });
        await expect(h1(page, 'Plan')).toBeVisible({ timeout: 10_000 });
        await expect(page.locator('.move').first()).toBeVisible();
        expect((await records()).filter((r) => r.event === 'shown')).toEqual([]);
        // Placement records its moves while the Plan is open: stay on it while funds.json lands.
        await page.evaluate(() => { location.hash = 'plan'; });
        await expect(h1(page, 'Plan')).toBeVisible();
        const landed = page.waitForResponse('**/prices/funds.json');
        release();
        await landed;
        await page.waitForTimeout(500);
        expect((await records()).filter((r) => r.event === 'shown').length).toBeGreaterThan(0);
      });

      test('placement on the sample: shares for a share, a fund waits for its harvest, one clubbed name', async ({ page }) => {
        await open(page, 'plan');
        const section = placementSection(page);
        await expect(section.locator('.move-title').filter({ hasText: "Move 300 shares of ITC into Kabir's name, as a gift" })).toBeVisible();
        // The index fund has a harvest still to do this season, so it isn't gifted until that's done.
        await expect(section.locator('.move-title').filter({ hasText: /Nifty 50 index fund \(sample\)/ })).toHaveCount(0);
        await expect(section.getByText("Not suggested for Meera: income on money given to them is still taxed as the giver's, or a parent's for a child under 18.")).toBeVisible();
      });

      test('placement: confirm a guessed SIP, and sleep on a big gift', async ({ page }) => {
        // The same synthetic family, with no SIP confirmed: three monthly buys of ₹25,000 in the last three months, and
        // an older ₹12 L buy whose units are worth about ₹15 L, so gifting them asks first.
        const base = JSON.parse(readFileSync(new URL('./fixtures/placement-family.json', import.meta.url), 'utf8')) as Record<string, unknown>;
        // The app's today is India's (todayISO), so count months in IST from the suite's fixed day.
        const now = new Date(NOW.getTime() + 5.5 * 3600_000);
        const sip = [3, 2, 1].map((k, i) => ({
          id: `sip${i}`, memberId: 'g', isin: 'INF0TESTD009', date: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 5)).toISOString().slice(0, 10),
          side: 'buy', qty: 2_500_000, amount: 25_000_00, source: 'Fund statement', account: 'Folio A',
        }));
        const big = { id: 'big', memberId: 'g', isin: 'INF0TESTD009', date: '2024-01-10', side: 'buy', qty: 1_500_000_000, amount: 12_00_000_00, source: 'Fund statement', account: 'Folio A' };
        await restore(page, { ...base, confirmedSips: [], txns: [...sip, big] });
        await open(page, 'plan');
        const section = placementSection(page);
        await expect(section.getByText('You invest about ₹25,000 a month. Right?')).toBeVisible();
        await section.getByRole('button', { name: 'Yes', exact: true }).click();
        await expect(section.getByText(/^You invest about/)).toHaveCount(0);
        await expect(section.locator('.move-title').filter({ hasText: /^Run .* a month of the SIP in Test Bond Fund from Pushpa's account · Gita gifts Pushpa .* a year for it$/ })).toBeVisible();

        const gift = section.getByRole('button', { name: /^Mark done: Move [\d,.]+ units of Test Bond Fund into Pushpa's name, as a gift$/ });
        await gift.click();
        await expect(section.getByText(/^This is ₹[\d,]+ that becomes Pushpa's for good\. Sleep on it\?$/)).toBeVisible();
        await section.getByRole('button', { name: 'Not yet' }).click();
        await expect(gift).toHaveAttribute('aria-pressed', 'false');
        await gift.click();
        await section.getByRole('button', { name: 'Mark as done', exact: true }).click();
        await expect(section.getByRole('button', { name: /^Mark not done: Move .* into Pushpa's name/ })).toHaveAttribute('aria-pressed', 'true');
        // Placement moves stay out of the season's lists.
        await expect(doneSection(page)).toHaveCount(0);
        await expectNoSideScroll(page);
      });

      test('placement asks for a missing income', async ({ page }) => {
        // Pushpa with no income entered: no move to her, a link to add it instead.
        const base = JSON.parse(readFileSync(new URL('./fixtures/placement-family.json', import.meta.url), 'utf8')) as { members: Array<Record<string, unknown>> };
        await restore(page, { ...base, members: base.members.map((m) => (m.id === 'p' ? { ...m, income: undefined } : m)) });
        await open(page, 'plan');
        const section = placementSection(page);
        await expect(section.getByRole('link', { name: "Add Pushpa's income to see what moving money to them could save." })).toHaveAttribute('href', '#member-p');
        await expect(section.getByText('No other gift to suggest this season.')).toHaveCount(0);

        // Gita, who runs the SIP, with no income entered: she is asked for hers, and the money is not called placed.
        await restore(page, { ...base, members: base.members.map((m) => (m.id === 'g' ? { ...m, income: undefined } : m)) });
        await open(page, 'plan');
        await expect(section.getByRole('link', { name: "Add Gita's income to see what moving their money could save." })).toHaveAttribute('href', '#member-g');
        await expect(section.locator('.move-title')).toHaveCount(0);
        await expect(section.getByText('No other gift to suggest this season.')).toHaveCount(0);
      });

      test('placement: stop a confirmed SIP the files no longer show', async ({ page }) => {
        // The fixture's confirmed ₹20,000 SIP has no buys behind it, so no guess shows it; it can still be stopped.
        const base = JSON.parse(readFileSync(new URL('./fixtures/placement-family.json', import.meta.url), 'utf8')) as Record<string, unknown>;
        await restore(page, base);
        await open(page, 'plan');
        const section = placementSection(page);
        const sipMove = section.locator('.move-title').filter({ hasText: /SIP in Test Bond Fund from / });
        await expect(sipMove).toBeVisible();
        await section.getByRole('button', { name: 'Change your SIPs' }).click();
        const row = section.getByRole('group', { name: 'Gita · Test Bond Fund' });
        await expect(row.getByLabel('₹ a month')).toHaveValue('20000');
        await row.getByLabel('Stopped').check();
        await section.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(sipMove).toHaveCount(0);
        await expect(section.getByText('No other gift to suggest this season.')).toBeVisible();
      });

      test('placement: add a SIP the files don\'t show', async ({ page }) => {
        // Gita holds 1,000 units of the bond fund from an old buy and has no SIP confirmed or guessed.
        const base = JSON.parse(readFileSync(new URL('./fixtures/placement-family.json', import.meta.url), 'utf8')) as Record<string, unknown>;
        const held = { id: 'old', memberId: 'g', isin: 'INF0TESTD009', date: '2024-01-10', side: 'buy', qty: 1_000_000, amount: 9_000_00, source: 'Fund statement', account: 'Folio A' };
        await restore(page, { ...base, confirmedSips: [], txns: [held] });
        await open(page, 'plan');
        const section = placementSection(page);
        await section.getByRole('button', { name: 'Add your SIPs' }).click();
        await section.getByRole('button', { name: 'Add a SIP' }).click();
        const row = section.getByRole('group', { name: 'New SIP' });
        await expect(row.getByLabel('Whose SIP')).toHaveValue('g');
        await expect(row.getByLabel('Fund')).toHaveValue('INF0TESTD009');
        await expect(section.getByText(/^Add a SIP the files missed, in a fund the person already holds\./)).toBeVisible();
        // A slip of the keyboard is caught before it is saved (#111).
        await row.getByLabel('₹ a month').fill('99999999');
        await expect(row.getByRole('alert')).toHaveText('Enter an amount from ₹1 to ₹10,00,000 a month.');
        await expect(section.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
        await row.getByLabel('₹ a month').fill('16000');
        await expect(row.getByRole('alert')).toHaveCount(0);
        await expectNoSideScroll(page);
        await section.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(section.locator('.move-title').filter({ hasText: /^Run .* a month of the SIP in Test Bond Fund from Pushpa's account · Gita gifts Pushpa .* a year for it$/ })).toBeVisible();
        await expect(section.getByRole('button', { name: 'Change your SIPs' })).toBeVisible();
        const sip = section.getByRole('listitem').filter({ hasText: 'Gita · Test Bond Fund · ₹16,000 a month' });
        await expect(sip.getByText(/^All of it could run in Pushpa's name: about ₹[\d,]+ less tax a year \(see below\)\.$/)).toBeVisible();
        await expect(sip.getByText(/^Kept from your answer: the files show no buys for it in the last 4 months\./)).toBeVisible();
      });

      test('placement: a SIP with nowhere to go says so', async ({ page }) => {
        // Only Hari (the spouse) is left besides Gita: his gift would be clubbed back, so the SIP stays with her.
        const base = JSON.parse(readFileSync(new URL('./fixtures/placement-family.json', import.meta.url), 'utf8')) as { members: Array<{ id: string }> };
        await restore(page, { ...base, members: base.members.filter((m) => m.id !== 'p') });
        await open(page, 'plan');
        const section = placementSection(page);
        const sip = section.getByRole('listitem').filter({ hasText: 'Gita · Test Bond Fund · ₹20,000 a month' });
        await expect(sip.getByText("No saving found: a gift to Hari would still be taxed as Gita's income.")).toBeVisible();
        await expect(section.getByText(/^Not suggested for Hari:/)).toBeVisible();
      });

      test('placement: a SIP whose only receiver gave this season names the role rule (#101)', async ({ page }) => {
        // A done gift from Pushpa this season makes her a giver, so she can't receive Gita's SIP (D11). The season is
        // India's financial year, counted in IST as the app does.
        const ist = new Date(NOW.getTime() + 5.5 * 3600_000);
        const fy = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
        const move = { kind: 'place_holding', id: `FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')}|place_holding|p|h|INF0TESTD009|`, fromId: 'p', toId: 'h', isin: 'INF0TESTD009' };
        const base = JSON.parse(readFileSync(new URL('./fixtures/placement-family.json', import.meta.url), 'utf8')) as Record<string, unknown>;
        await restore(page, { ...base, recommendations: [{ moveId: move.id, at: ist.toISOString().slice(0, 10), event: 'done', move }] });
        await open(page, 'plan');
        const sip = placementSection(page).getByRole('listitem').filter({ hasText: 'Gita · Test Bond Fund · ₹20,000 a month' });
        await expect(sip.getByText('Not moved: Pushpa gives a gift this season, and the plan never has someone both give and receive in one season.')).toBeVisible();
      });

      test('importing the same tradebook twice names the earlier file the second time', async ({ page }) => {
        await startOwnFamilyImport(page);
        // The family table's first row opens that member's checklist.
        const row = memberRows(page).first();
        const name = (await row.getAttribute('aria-label'))!.replace(/: open checklist$/, '');
        await row.click();
        await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
        // Live regions are mounted empty, so what lands in them later is announced.
        const addedRegion = page.getByRole('status', { name: 'File added' });
        await expect(addedRegion).toHaveCount(1);
        await expect(addedRegion).toHaveText('');
        const csv = 'symbol,isin,trade_date,segment,trade_type,quantity,price\nINFY,INE009A01021,2024-03-12,EQ,buy,10,1500\nINFY,INE009A01021,2024-03-14,EQ,buy,5,1510\n';
        const addFile = async (file: string) => {
          // Every drop zone takes any file.
          await page.locator('input[type="file"]').first().setInputFiles({ name: file, mimeType: 'text/csv', buffer: Buffer.from(csv) });
          const card = page.getByRole('article', { name: file });
          await expect(card.getByRole('status', { name: 'Notes on this file' })).toHaveText('');
          await card.getByRole('button', { name: /^Add to / }).click();
          return card;
        };
        const first = await addFile('tradebook-a.csv');
        await expect(first.getByText('Added', { exact: true })).toBeVisible();
        // The file's card says what was read and whose file it is.
        await expect(first.getByText(/^Tradebook · 2 trades, /)).toBeVisible();
        await expect(first.locator('.chip.member')).toHaveText(name);
        // The card's line is the one people see; the page-level "Read: …" is only announced (#124).
        await expect(addedRegion).toContainText(/Read: .*trades/);
        await expect(addedRegion.getByText(/^Read: .*trades/)).toHaveClass(/\bsr-only\b/);
        await expect(page.locator('p:not(.sr-only)').filter({ hasText: /^Read: / })).toHaveCount(0);
        const second = await addFile('tradebook-b.csv');
        await expect(second.getByText(/^Same as tradebook-a.csv you added on /)).toBeVisible();
        await expect(second.getByRole('status', { name: 'Notes on this file' })).toContainText(/^Same as tradebook-a.csv/);
        // A file that changed nothing gets no success card.
        await expect(page.getByRole('status').filter({ hasText: /Read: / })).toHaveCount(0);
        await expectNoSideScroll(page);
      });

      test('a member with no next step can still add a file', async ({ page }) => {
        await startOwnFamilyImport(page);
        await memberRows(page).first().click();
        // A synthetic holdings export from another broker: holdings done, trade history a suggestion, no step next.
        const csv = 'symbol,isin,quantity,ltp\nTEST,INE009A01021,10,1500\n';
        await page.locator('input[type="file"]').first().setInputFiles({ name: 'groww-holdings.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
        const card = page.getByRole('article', { name: 'groww-holdings.csv' });
        await card.getByRole('button', { name: /^Add to / }).click();
        await expect(card.getByText('Added', { exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { level: 3, name: 'Groww', exact: true })).toBeVisible();
        await expect(page.locator('.step.next')).toHaveCount(0);
        // The checklist always has a drop zone, and the trade-history suggestion has its own.
        await expect(page.getByRole('region', { name: 'Add another file' }).locator('input[type="file"]')).toHaveCount(1);
        await expect(page.locator('.step.quiet').filter({ hasText: 'Trade history' }).locator('input[type="file"]')).toHaveCount(1);
        await expectNoSideScroll(page);
      });

      test("any broker's Tax P&L reads from CSV and from PDF", async ({ page }) => {
        await startOwnFamilyImport(page);
        await memberRows(page).first().click();
        const csv = ['Angel One,Tax P&L', 'Delivery P&L', TAX_PNL_COLS.join(','), ...TAX_PNL_LOTS.map((l) => l.join(','))].join('\n') + '\n';
        for (const [name, mimeType, buffer] of [['angel-tax-pnl.csv', 'text/csv', Buffer.from(csv)], ['angel-tax-pnl.pdf', 'application/pdf', taxPnlPdf()]] as const) {
          await page.locator('input[type="file"]').first().setInputFiles({ name, mimeType, buffer });
          const card = page.getByRole('article', { name });
          await expect(card.getByText(/3 sold lots read/)).toBeVisible();
          await card.getByRole('button', { name: /^Add to / }).click();
          await expect(card.getByText(/^(Added|Same as angel-tax-pnl.csv)/).first()).toBeVisible();
        }
        await expect(page.getByRole('status', { name: 'File added' })).toContainText('Tax P&L');
        await expectNoSideScroll(page);
      });

      test('a Tax P&L PDF that does not read reliably points to the Excel or CSV version', async ({ page }) => {
        await startOwnFamilyImport(page);
        await memberRows(page).first().click();
        // Every lot sold before it was bought: the table is found, but nothing in it reads.
        const bad = TAX_PNL_LOTS.map((l) => [l[0]!, l[1]!, l[2]!, '01-08-2026', '01-05-2026', ...l.slice(5)]);
        await page.locator('input[type="file"]').first().setInputFiles({ name: 'bad-tax-pnl.pdf', mimeType: 'application/pdf', buffer: taxPnlPdf(bad) });
        const card = page.getByRole('article', { name: 'bad-tax-pnl.pdf' });
        await expect(card.getByText(/Download the Excel or CSV version/)).toBeVisible();
        await expect(card.getByRole('button', { name: /^Add to / })).toBeDisabled();
      });

      test('a locked PDF asks for the password the statement was ordered with', async ({ page }) => {
        await startOwnFamilyImport(page);
        await memberRows(page).first().click();
        await page.locator('input[type="file"]').first().setInputFiles({ name: 'locked.pdf', mimeType: 'application/pdf', buffer: lockedPdf() });
        const card = page.getByRole('article', { name: 'locked.pdf' });
        await expect(card.getByLabel(/This PDF is locked/)).toBeVisible();
        await expect(card.getByText('From MF Central, CAMS or KFintech: the password you chose. NSDL / CDSL CAS: your PAN in capitals.')).toBeVisible();
        await expect(card.getByText(/usually your PAN/)).toHaveCount(0);
      });

      test("where's the file: a new member's checklist shows each broker's files", async ({ page }) => {
        await startOwnFamilyImport(page);
        await memberRows(page).first().click();
        const where = page.getByRole('region', { name: /^Where.s the file\?$/ });
        await expect(where.getByText('Console → Portfolio → Holdings → Download (.xlsx)')).toBeVisible();
        await where.getByRole('button', { name: 'Mutual funds' }).click();
        await expect(where.getByRole('button', { name: 'Mutual funds' })).toHaveAttribute('aria-pressed', 'true');
        await expect(where.getByText(/^MF Central, CAMS or KFintech: the detailed statement/)).toBeVisible();
        await expect(where.getByText('Console → Portfolio → Holdings → Download (.xlsx)')).toHaveCount(0);
        await expect(where.getByText('Files are read on this device and never uploaded')).toBeVisible();
        await expectNoSideScroll(page);
      });

      test('switching members: the leaving checklist cannot be reached while it fades out', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await restore(page, JSON.parse(readFileSync(new URL('./fixtures/placement-family.json', import.meta.url), 'utf8')));
        await page.evaluate(() => { location.hash = 'import-g'; });
        await expect(page.getByRole('heading', { level: 2, name: 'Gita', exact: true })).toBeVisible();
        await expect(page.locator('[data-screen]')).toHaveCount(1);
        const caught = page.waitForFunction(() => {
          const screens = [...document.querySelectorAll<HTMLElement>('[data-screen]')];
          if (screens.length < 2) return null;
          return screens.map((s) => ({ gita: !!s.textContent?.includes('Nothing to import for Gita'), inert: s.inert, hidden: s.getAttribute('aria-hidden') }));
        }, null, { polling: 'raf', timeout: 3000 });
        await page.getByRole('navigation', { name: 'Members' }).getByRole('link', { name: 'Hari' }).click();
        const screens = await (await caught).jsonValue();
        // During the 120 ms fade, Gita's old checklist is inert and hidden from screen readers; Hari's is not.
        expect(screens).toEqual(expect.arrayContaining([
          { gita: true, inert: true, hidden: 'true' },
          { gita: false, inert: false, hidden: null },
        ]));
        await expect(page.getByRole('button', { name: /^Nothing to import for / })).toHaveCount(1);
        await expect(page.getByRole('heading', { level: 2, name: 'Hari', exact: true })).toBeVisible();
      });

      test('"Nothing to import" counts as done: the toast, See the plan, and a second tap undoes it', async ({ page }) => {
        await startOwnFamilyImport(page);
        // "Start with you" makes a family of one.
        await expect(memberRows(page)).toHaveCount(1);
        await memberRows(page).first().click();
        const nothing = page.getByRole('button', { name: /^Nothing to import for / });
        await expect(nothing).toHaveAttribute('aria-pressed', 'false');
        await nothing.click();
        await expect(nothing).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('.toast')).toHaveText("That's everything we need.");
        await expect(page.getByRole('button', { name: 'Stop here, show my plan' })).toHaveCount(0);
        await nothing.click();
        await expect(nothing).toHaveAttribute('aria-pressed', 'false');
        await expect(page.getByRole('button', { name: 'See the plan' })).toHaveCount(0);
        await nothing.click();
        // The family table counts it as done too.
        await page.getByRole('link', { name: '← Family' }).click();
        await expect(page.getByRole('cell').filter({ hasText: '✓ Nothing to import' })).toBeVisible();
        await expectNoSideScroll(page);
        await page.getByRole('button', { name: 'See the plan' }).click();
        await expect(page).toHaveURL(/#plan$/);
      });

      test('#import shows a row per member, and Stop here opens the plan', async ({ page }) => {
        await startOwnFamilyImport(page);
        const table = page.getByRole('table');
        await expect(table).toBeVisible();
        const rows = memberRows(page);
        expect(await rows.count()).toBeGreaterThan(0);
        await expect(table.locator('tbody tr')).toHaveCount(await rows.count());
        await expectNoSideScroll(page);
        await page.getByRole('button', { name: 'Stop here, show my plan' }).click();
        await expect(page).toHaveURL(/#plan$/);
        await expect(h1(page, 'Plan')).toBeVisible();
      });

      test('download a backup on Family', async ({ page }) => {
        await open(page, 'family');
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: /Download a backup/ }).click(),
        ]);
        expect(download.suggestedFilename()).toMatch(/^harvesting-backup-\d{4}-\d{2}-\d{2}\.json$/);
        const path = await download.path();
        const { readFile } = await import('node:fs/promises');
        const backup = JSON.parse(await readFile(path, 'utf8'));
        expect(backup.members?.map((m: { name: string }) => m.name)).toEqual(['Arjun', 'Meera', 'Ramesh', 'Sunita', 'Kabir']);
      });

      test('a saved copy that cannot be opened is never saved over until the person chooses (#181)', async ({ page }) => {
        // A damaged encrypted copy: the app shows the sample, says so, and leaves the stored copy alone.
        const damaged = JSON.stringify({ v: 1, kid: 'device', iv: 'AAAAAAAAAAAAAAAA', ct: 'AAAAAAAAAAAAAAAAAAAAAAAA' });
        await page.addInitScript((v) => { if (!localStorage.getItem('fasal-prototype-v1')) localStorage.setItem('fasal-prototype-v1', v); }, damaged);
        await open(page, 'home');
        const banner = page.getByRole('alert').filter({ hasText: 'could not be opened' });
        await expect(banner).toBeVisible();
        await expect(h1(page, /Mehta family/)).toBeVisible();
        await page.evaluate(() => { location.hash = 'plan'; });
        await expect(h1(page, 'Plan')).toBeVisible();
        expect(await page.evaluate(() => localStorage.getItem('fasal-prototype-v1'))).toBe(damaged);
        await banner.getByRole('button', { name: 'Replace it with this family' }).click();
        await expect(banner).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => localStorage.getItem('fasal-prototype-v1'))).not.toBe(damaged);
      });

      test('an import file over 20 MB is refused before it is read (#184)', async ({ page }) => {
        await startOwnFamilyImport(page);
        await memberRows(page).first().click();
        await page.locator('input[type="file"]').first().setInputFiles({ name: 'huge.csv', mimeType: 'text/csv', buffer: Buffer.alloc(20 * 1024 * 1024 + 1, 'a') });
        await expect(page.getByText('This file is over 20 MB, too large for a statement. Check you picked the right file.')).toBeVisible();
      });
    });
  });
}
