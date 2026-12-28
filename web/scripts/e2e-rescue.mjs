// Incognito rescue test (Fix 3 acceptance) + release_pq UI path:
// context 1 onboards a demo vault, funds it, starts a hold and releases
// it with the vault key from the hold page; starts a second hold; then a
// FRESH browser context (no localStorage, no passkey, like a borrowed
// device) opens /app/rescue, pastes vault ID + vault key, cancels the
// pending hold (cancel_pq) and withdraws the full balance to a safe
// address (withdraw_pq). Verifies balance 0 and hold states on chain.
// Requires app running at BASE_URL with a funded SPONSOR_SECRET.
// Prints tx hashes only, never the seed. Screenshots to SHOT_DIR.
import { chromium } from 'playwright-core';
import { Keypair, readCall, scU32 } from '../../scripts/lib.mjs';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3100';
const SHOT_DIR = process.env.SHOT_DIR || '/tmp/vaultline-shots';
mkdirSync(SHOT_DIR, { recursive: true });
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
const step = (s) => console.log('—', s);
async function waitText(page, re, timeout = 90000) {
  try {
    await page.waitForFunction((src) => new RegExp(src).test(document.body.innerText), re.source, { timeout });
  } catch (e) {
    console.log('TIMEOUT waiting for', re, '\n--- page ---\n', (await page.evaluate(() => document.body.innerText)).slice(0, 1500));
    throw e;
  }
}
const txHash = async (page) => {
  const href = await page.evaluate(() => [...document.querySelectorAll('a')]
    .map((a) => a.href).find((h) => h.includes('/tx/')) || '');
  return href.split('/tx/')[1] || '';
};
const RECIPIENT = 'GBESXESYFM7TLH4DKPSSKE2LGABNSD5XJDGDUCHV6IWWSCMIRYXNNYZM';

// --- context 1: the phone -------------------------------------------------
const ctx1 = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
const page = await ctx1.newPage();
page.on('pageerror', (e) => console.log('pageerror:', e.message.slice(0, 200)));
await page.goto(BASE + '/app/onboard');
await page.fill('#name', 'Rescue Tester');
await page.click('text=Use a labelled demo account');
await page.click('text=Generate vault key');
const [download] = await Promise.all([page.waitForEvent('download'), page.click('text=Save vault key')]);
const keyFile = JSON.parse(readFileSync(await download.path(), 'utf8'));
await page.check('input[type=checkbox]');
await page.click('button:has-text("Continue")');
await page.click('text=Deploy my vault');
await waitText(page, /Your vault is live/i);
const state = await page.evaluate(() => JSON.parse(localStorage.getItem('vaultline:v1')));
console.log('owner', state.owner, 'vault', state.vaultId);
await page.click('text=Open Vaultline');
await page.waitForTimeout(3000);
await page.getByRole('button', { name: /\+ Add money$/ }).click();
await waitText(page, /Added 5,000 XLM/i);
step('funded');

async function startHold(xlm) {
  await page.goto(BASE + '/app/send');
  await page.fill('#to', RECIPIENT);
  await page.fill('#amt', String(xlm));
  await page.waitForTimeout(2500);
  await page.click('text=Continue');
  await page.click('text=Start hold');
  await page.waitForURL(/\/app\/holds\/\d+/, { timeout: 90000 });
  await page.waitForTimeout(3000);
}

// hold 0: release now with vault key, from the hold page (Fix 1b path)
await startHold(3000);
await page.screenshot({ path: join(SHOT_DIR, 'hold-detail.png') });
await page.click('text=Use vault key');
await page.fill('#paste-key', keyFile.seed);
await page.getByRole('button', { name: 'Use', exact: true }).click();
await page.click('text=Release now with vault key');
await waitText(page, /Done\./i);
console.log('release_pq tx', await txHash(page));
step('hold released with vault key in UI');

// hold 1: left pending for the rescue cancel
await startHold(1500);
step('second hold pending');
await ctx1.close(); // phone gone

// --- context 2: incognito, borrowed device --------------------------------
const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
const rescue = await ctx2.newPage();
rescue.on('pageerror', (e) => console.log('rescue pageerror:', e.message.slice(0, 200)));
await rescue.goto(BASE + '/app/rescue');
await waitText(rescue, /Lost your phone/i);
const prefilled = await rescue.inputValue('#rescue-vault');
if (prefilled) throw new Error(`fresh context should not know a vault, got ${prefilled}`);
await rescue.fill('#rescue-vault', state.vaultId);
await waitText(rescue, /Vault found/i);
await rescue.fill('#paste-key', keyFile.seed);
await rescue.getByRole('button', { name: 'Use', exact: true }).click();
await waitText(rescue, /Vault key loaded/i);
await rescue.screenshot({ path: join(SHOT_DIR, 'rescue.png'), fullPage: true });
await rescue.click('text=Cancel with vault key');
await waitText(rescue, /Hold #1 cancelled/i);
console.log('rescue cancel_pq tx', await txHash(rescue));
step('rescue cancelled pending hold');

const safe = Keypair.random().publicKey();
await rescue.fill('#rescue-to', safe);
await rescue.click('text=Move everything with vault key');
await waitText(rescue, /Everything moved/i);
console.log('rescue withdraw_pq tx', await txHash(rescue), 'to', safe);
await rescue.screenshot({ path: join(SHOT_DIR, 'rescue-done.png'), fullPage: true });
step('rescue withdrew everything');

// --- chain truth ------------------------------------------------------------
const ownerKp = Keypair.fromSecret(state.demoSecret);
const balance = await readCall({ source: ownerKp, contractId: state.vaultId, method: 'balance' });
const holds = await readCall({ source: ownerKp, contractId: state.vaultId, method: 'holds', args: [scU32(0), scU32(10)] });
console.log('holds', JSON.stringify(holds, (k, v) => (typeof v === 'bigint' ? v.toString() : v)));
const statuses = holds.map((h) => String(h.status));
if (statuses[0] !== 'Executed' && statuses[0] !== '1') throw new Error(`hold0 should be Executed, got ${statuses[0]}`);
if (statuses[1] !== 'Cancelled' && statuses[1] !== '2') throw new Error(`hold1 should be Cancelled, got ${statuses[1]}`);
console.log('final balance stroops', String(balance));
if (BigInt(balance) !== 0n) throw new Error(`vault not empty: ${balance}`);
console.log('E2E RESCUE OK', state.vaultId);
await browser.close();
