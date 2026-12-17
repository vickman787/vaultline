// PIN gate + decoy end-to-end (Fix 2) against a running app (BASE_URL).
// Set PINs in Settings (creates + funds the decoy), then in fresh tabs:
// /app redirects to lock, real PIN opens Home (and honours ?next=),
// duress PIN opens the decoy and every real route bounces back to it,
// and a decoy Send settles on testnet. Screenshots -> docs/screenshots/.
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3100';
const OUT = new URL('../../docs/screenshots/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(process.env.HOME, '.cache/ms-playwright');
  for (const dir of readdirSync(cache).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
    const p = join(cache, dir, 'chrome-linux64/chrome');
    if (existsSync(p)) return p;
  }
  throw new Error('Chromium not found; set CHROME_PATH');
}
const env = { ...process.env };
for (const k of Object.keys(env)) if (/proxy/i.test(k)) delete env[k];
const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox', '--no-proxy-server'], env });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const step = (s) => console.log('—', s);
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok:', m); };
async function waitText(page, re, timeout = 120000) {
  try {
    await page.waitForFunction((src) => new RegExp(src, 'i').test(document.body.innerText), re.source, { timeout });
  } catch (e) {
    console.log('TIMEOUT', re, '\n', page.url(), '\n', (await page.evaluate(() => document.body.innerText)).slice(0, 1200));
    throw e;
  }
}
async function unlock(page, pin) {
  await page.fill('input[aria-label="PIN"]', pin);
  await page.click('button:has-text("Unlock")');
}

// 1. No PIN yet: Settings is open; set PIN + duress PIN (creates decoy).
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror:', e.message.slice(0, 200)));
await page.goto(BASE + '/app/settings');
await waitText(page, /App PIN/);
assert(page.url().endsWith('/app/settings'), 'no-PIN device: /app/settings open');
await page.fill('#pin', '1234');
await page.fill('#duress', '9999');
await page.click('button:has-text("Save PINs")');
await waitText(page, /PINs saved on this device/);
step('PINs saved, decoy created + funded');
const state = await page.evaluate(() => JSON.parse(localStorage.getItem('vaultline:v1')));
console.log('decoy', state.decoy.address);
await page.goto(BASE + '/app');
await page.waitForTimeout(1500);
assert(new URL(page.url()).pathname === '/app', 'same tab stays unlocked after saving PINs');

// 2. Fresh tab: /app -> lock; real PIN -> Home.
const p2 = await ctx.newPage();
await p2.goto(BASE + '/app');
await p2.waitForURL(/\/app\/lock/, { timeout: 30000 });
assert(decodeURIComponent(p2.url()).includes('next=/app'), 'fresh tab /app redirects to lock with next');
await waitText(p2, /Enter your PIN/);
await p2.screenshot({ path: join(OUT, 'app-lock.png') });
await unlock(p2, '1234');
await p2.waitForURL((u) => u.pathname === '/app', { timeout: 30000 });
assert(true, 'real PIN opens Home');

// 3. Fresh tab deep link: ?next= honoured.
const p3 = await ctx.newPage();
await p3.goto(BASE + '/app/settings');
await p3.waitForURL(/\/app\/lock/, { timeout: 30000 });
await unlock(p3, '1234');
await p3.waitForURL((u) => u.pathname === '/app/settings', { timeout: 30000 });
assert(true, 'real PIN honours next=/app/settings');

// 4. Fresh tab: duress PIN -> decoy; real routes bounce back.
const p4 = await ctx.newPage();
await p4.goto(BASE + '/app');
await p4.waitForURL(/\/app\/lock/, { timeout: 30000 });
await unlock(p4, '9999');
await p4.waitForURL((u) => u.pathname === '/app/decoy', { timeout: 30000 });
await waitText(p4, /Spending/);
await p4.waitForTimeout(2500); // balance read
await p4.screenshot({ path: join(OUT, 'app-decoy.png') });
assert(true, 'duress PIN opens decoy');
for (const route of ['/app', '/app/settings', '/app/holds', '/app/lock']) {
  await p4.goto(BASE + route);
  await p4.waitForURL((u) => u.pathname === '/app/decoy', { timeout: 30000 });
  assert(true, `duress tab ${route} -> /app/decoy`);
}

// 5. Decoy Send settles on testnet (recipient: sponsor, funds come back).
const { sponsor } = await (await fetch(BASE + '/api/config')).json();
await p4.click('.actions a:has-text("Send")');
await p4.waitForURL((u) => u.pathname === '/app/decoy/send', { timeout: 30000 });
await waitText(p4, /Available \$/);
await p4.fill('#to', sponsor);
await p4.fill('#amt', '0.10');
await p4.screenshot({ path: join(OUT, 'app-decoy-send.png') });
await p4.click('button.btn-mint:has-text("Send")');
await waitText(p4, /Sent\./);
const txHref = await p4.getAttribute('.ok a', 'href');
console.log('decoy send tx', txHref);
assert(/\/tx\/[0-9a-f]{64}/.test(txHref), 'decoy send settled with tx hash');

// 6. Decoy receive/settings: believable, no real-app wording.
await p4.goto(BASE + '/app/decoy/receive');
await waitText(p4, /Copy/);
let text = await p4.evaluate(() => document.body.innerText);
assert(text.includes(state.decoy.address), 'decoy receive shows decoy address');
await p4.goto(BASE + '/app/decoy/settings');
await waitText(p4, /Notifications/);
text = await p4.evaluate(() => document.body.innerText);
assert(/Help/.test(text) && !/\bvault\b|guardian|\bPIN\b|lockdown/i.test(text), 'decoy settings stub has no vault/guardian/PIN/lockdown wording');

// 7. Fresh device (no PIN in state): guardian watch + home stay open.
const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
const p5 = await ctx2.newPage();
await p5.goto(BASE + '/app/guardian');
await p5.waitForTimeout(2000);
assert(new URL(p5.url()).pathname === '/app/guardian', 'no-PIN visitor: guardian watch open');
await p5.goto(BASE + '/app/onboard');
await p5.waitForTimeout(1500);
assert(new URL(p5.url()).pathname === '/app/onboard', 'onboard open');

await browser.close();
console.log('E2E PIN GATE: ALL PASS');
