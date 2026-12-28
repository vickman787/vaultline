// PIN gate + decoy end-to-end (Fix 2) against a running app (BASE_URL).
// Set PINs in Settings (creates + funds the decoy), then in fresh tabs:
// /app redirects to lock, real PIN opens Home (and honours ?next=),
// duress PIN opens the decoy and every real route bounces back to it,
// and a decoy Send settles on testnet. Screenshots -> docs/screenshots/.
// Round 2 Fix A: /app/rescue must not prefill the real vault ID (or show
// its balance/holds) on a locked device; prefill only once unlocked.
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
// Localhost runs must bypass the VM egress proxy; live-site runs need it.
const local = /127\.0\.0\.1|localhost/.test(BASE);
const env = { ...process.env };
const proxy = env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy;
if (local) for (const k of Object.keys(env)) if (/proxy/i.test(k)) delete env[k];
const browser = await chromium.launch({
  executablePath: findChrome(),
  args: ['--no-sandbox', ...(local ? ['--no-proxy-server'] : proxy ? [`--proxy-server=${proxy}`] : [])],
  env,
});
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
const pinState = await page.evaluate(() => JSON.parse(localStorage.getItem('vaultline:v1')));
assert(pinState.pin.algo === 'pbkdf2-sha256' && pinState.pin.iterations >= 210000
  && pinState.duressPin.algo === 'pbkdf2-sha256', 'PINs stored as PBKDF2 slow hashes');
const state = await page.evaluate(() => JSON.parse(localStorage.getItem('vaultline:v1')));
console.log('decoy', state.decoy.address);
// Seed a real vault ID on this device (the demo vault stands in for the
// owner's) so the Fix A rescue-prefill checks have something to leak.
const SEEDED_VAULT = 'CCZK7IJXP4ELSJFUQNFUKWLYQWJXEPCHCKYQXNEMWD7XA4Y2VOI2WVSN';
await page.evaluate((vaultId) => {
  const s = JSON.parse(localStorage.getItem('vaultline:v1'));
  s.vaultId = vaultId;
  localStorage.setItem('vaultline:v1', JSON.stringify(s));
}, SEEDED_VAULT);
await page.goto(BASE + '/app');
await page.waitForTimeout(1500);
assert(new URL(page.url()).pathname === '/app', 'same tab stays unlocked after saving PINs');

// 1b. Fix A: fresh (locked) tab at /app/rescue — no prefill, no balance/holds.
const pRescue = await ctx.newPage();
await pRescue.goto(BASE + '/app/rescue');
await waitText(pRescue, /Lost your phone/);
await pRescue.waitForTimeout(2500); // any (buggy) prefill + chain read would land
assert((await pRescue.inputValue('#rescue-vault')) === '', 'locked device: rescue vault ID field empty');
let rescueText = await pRescue.evaluate(() => document.body.innerText);
assert(!rescueText.includes(SEEDED_VAULT) && !/Vault found|pending hold/.test(rescueText),
  'locked device: rescue shows no real vault, balance or holds');
assert(/Type your vault ID/.test(rescueText), 'locked device: rescue helper text shown');
await pRescue.close();

// 2. Fresh tab: /app -> lock; real PIN -> Home.
const p2 = await ctx.newPage();
await p2.goto(BASE + '/app');
await p2.waitForURL(/\/app\/lock/, { timeout: 30000 });
assert(decodeURIComponent(p2.url()).includes('next=/app'), 'fresh tab /app redirects to lock with next');
await waitText(p2, /Enter your PIN/);
await p2.screenshot({ path: join(OUT, 'app-lock.png') });
// Wrong PINs throttle: 3 free, 4th starts a persisted 5s lockout.
for (let i = 0; i < 4; i++) {
  await unlock(p2, '0000');
  await waitText(p2, /Wrong PIN/);
  await p2.waitForTimeout(300);
}
await waitText(p2, /Try again in 5 seconds|Wait \ds/);
assert(true, 'wrong PIN attempts are throttled with a lockout');
await p2.waitForTimeout(5600);
await unlock(p2, '1234');
await p2.waitForURL((u) => u.pathname === '/app', { timeout: 30000 });
assert(true, 'real PIN opens Home');

// 2b. Fix A: unlocked tab at /app/rescue — vault ID pre-filled.
await p2.goto(BASE + '/app/rescue');
await waitText(p2, /Lost your phone/);
await p2.waitForFunction(
  (id) => document.querySelector('#rescue-vault')?.value === id, SEEDED_VAULT, { timeout: 30000 });
assert(true, 'unlocked device: rescue vault ID pre-filled');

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
for (const route of ['/app', '/app/settings', '/app/holds', '/app/lock', '/app/rescue']) {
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

// 8. Duress lockdown actually lands on chain (regression: 2026-12-17 demo
// recording, decoy opened but lockdown_until stayed 0 because signing at
// duress time needed a passkey prompt nobody approved). Fresh demo vault,
// PINs set in Settings (arms the pre-signed lockdown), duress PIN in a
// fresh tab, then poll config() until lockdown_until is in the future.
const ctx3 = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
const p6 = await ctx3.newPage();
p6.on('pageerror', (e) => console.log('pageerror:', e.message.slice(0, 200)));
await p6.goto(BASE + '/app/onboard');
await p6.fill('#name', 'Duress E2E');
await p6.click('text=Use a labelled demo account');
await p6.click('text=Generate vault key');
await Promise.all([p6.waitForEvent('download'), p6.click('text=Save vault key')]);
await p6.check('input[type=checkbox]');
await p6.click('button:has-text("Continue")');
await p6.click('text=Deploy my vault');
await waitText(p6, /Your vault is live|vault is live/i);
const duressState = await p6.evaluate(() => JSON.parse(localStorage.getItem('vaultline:v1')));
console.log('duress e2e vault', duressState.vaultId);
await p6.click('text=Open Vaultline');
await p6.goto(BASE + '/app/settings');
await waitText(p6, /App PIN/);
await p6.fill('#pin', '1234');
await p6.fill('#duress', '9999');
await p6.click('button:has-text("Save PINs")');
await waitText(p6, /Silent lockdown armed/);
assert(true, 'saving PINs arms the silent lockdown');
const armed = await p6.evaluate(() => JSON.parse(localStorage.getItem('vaultline:v1')).lockdownArm);
assert(armed && armed.vaultId === duressState.vaultId, 'pre-signed lockdown stored for this vault');
const p7 = await ctx3.newPage();
await p7.goto(BASE + '/app');
await p7.waitForURL(/\/app\/lock/, { timeout: 30000 });
await unlock(p7, '9999');
await p7.waitForURL((u) => u.pathname === '/app/decoy', { timeout: 30000 });
assert(true, 'duress PIN opens decoy (own vault)');
const { Account, BASE_FEE, Contract, Networks, TransactionBuilder, rpc, scValToNative } =
  await import('@stellar/stellar-sdk');
const rpcServer = new rpc.Server('https://soroban-testnet.stellar.org');
let lockdownUntil = 0n;
for (let i = 0; i < 20 && lockdownUntil === 0n; i++) {
  await new Promise((r) => setTimeout(r, 3000));
  const tx = new TransactionBuilder(
    new Account('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', '0'),
    { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(duressState.vaultId).call('config')).setTimeout(60).build();
  const sim = await rpcServer.simulateTransaction(tx);
  if (!rpc.Api.isSimulationError(sim)) {
    lockdownUntil = BigInt(scValToNative(sim.result.retval).lockdown_until);
  }
}
console.log('lockdown_until', String(lockdownUntil), 'now', Math.floor(Date.now() / 1000));
assert(lockdownUntil > BigInt(Math.floor(Date.now() / 1000)),
  'duress PIN sets lockdown_until in the future on chain');

// 9. Legacy PIN migration: single-SHA-256 record verifies once, then
// is rewritten as PBKDF2 on successful unlock, no PIN reset needed.
const { createHash, randomBytes } = await import('node:crypto');
const legacySalt = randomBytes(16);
const legacyHash = createHash('sha256').update(legacySalt).update('4321').digest('hex');
const ctx4 = await browser.newContext({ viewport: { width: 390, height: 844 } });
const p8 = await ctx4.newPage();
await p8.goto(BASE + '/app/guardian');
await p8.evaluate(({ salt, hash }) => {
  localStorage.setItem('vaultline:v1', JSON.stringify({
    name: 'Legacy', guardianVaults: [], looksFine: {}, pin: { salt, hash },
  }));
}, { salt: legacySalt.toString('hex'), hash: legacyHash });
await p8.goto(BASE + '/app');
await p8.waitForURL(/\/app\/lock/, { timeout: 30000 });
await unlock(p8, '4321');
await p8.waitForURL((u) => u.pathname === '/app', { timeout: 30000 });
const migrated = await p8.evaluate(() => JSON.parse(localStorage.getItem('vaultline:v1')).pin);
assert(migrated.algo === 'pbkdf2-sha256' && migrated.iterations >= 210000,
  'legacy PIN hash migrated to PBKDF2 on unlock');

await browser.close();
console.log('E2E PIN GATE: ALL PASS');
