// E2E: duress PIN -> lockdown on chain, fresh vault on BASE_URL.
// MODE=demo|passkey (passkey needs BASE_URL=http://localhost:3100 for the
// WebAuthn RP ID, plus a CDP virtual authenticator). The duress tab is a
// FRESH tab: the virtual authenticator is not attached there, so any
// passkey prompt at duress time hangs unapproved, exactly like the
// 2026-12-17 demo recording where lockdown_until stayed 0. Passes only
// if the pre-armed silent lockdown (Settings) fires with no prompt.
// CLOSE_FAST=1 closes the duress tab ~1s after the decoy shows.
import { chromium } from 'playwright-core';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Account, BASE_FEE, Contract, Networks, TransactionBuilder, rpc, scValToNative } from '@stellar/stellar-sdk';

const BASE = process.env.BASE_URL || 'https://vaultline.verdiktlabs.site';
const MODE = process.env.MODE || 'demo';
const CLOSE_FAST = process.env.CLOSE_FAST === '1';
function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(process.env.HOME, '.cache/ms-playwright');
  for (const dir of readdirSync(cache).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
    const p = join(cache, dir, 'chrome-linux64/chrome');
    if (existsSync(p)) return p;
  }
  throw new Error('Chromium not found');
}
const env = { ...process.env };
const local = /127\.0\.0\.1|localhost/.test(BASE);
if (local) for (const k of Object.keys(env)) if (/proxy/i.test(k)) delete env[k];
const proxy = process.env.https_proxy || process.env.HTTPS_PROXY;
const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox', ...(local ? ['--no-proxy-server'] : proxy ? [`--proxy-server=${proxy}`] : [])], env });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
// VM browser has no direct egress; proxy the kit's direct RPC calls via node.
await ctx.route('https://soroban-testnet.stellar.org/**', async (route) => {
  const req = route.request();
  try {
    const r = await fetch(req.url(), { method: req.method(), headers: { 'content-type': 'application/json' }, body: req.postData() || undefined });
    await route.fulfill({ status: r.status, contentType: 'application/json', body: await r.text() });
  } catch (e) { await route.abort(); }
});
const page = await ctx.newPage();
const watch = (p, tag) => {
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(`[${tag} console.${m.type()}]`, m.text().slice(0, 300)); });
  p.on('pageerror', (e) => console.log(`[${tag} pageerror]`, e.message.slice(0, 300)));
  p.on('requestfailed', (r) => console.log(`[${tag} reqfail]`, r.method(), r.url().slice(0, 120), r.failure()?.errorText));
  p.on('response', async (r) => {
    const u = r.url();
    if (u.includes('/api/submit') || (u.includes('/api/rpc') && r.status() >= 400)) {
      let body = '';
      try { body = (await r.text()).slice(0, 200); } catch { /* gone */ }
      console.log(`[${tag} ${r.status()}]`, u.split('/').slice(-1)[0], body.replace(/\s+/g, ' '));
    }
  });
};
watch(page, 'main');
async function waitText(p, re, timeout = 120000) {
  try { await p.waitForFunction((src) => new RegExp(src, 'i').test(document.body.innerText), re.source, { timeout }); }
  catch (e) { console.log('TIMEOUT', re, p.url(), (await p.evaluate(() => document.body.innerText)).slice(0, 1000)); throw e; }
}

if (MODE === 'passkey') {
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  console.log('virtual authenticator', authenticatorId);
}

await page.goto(BASE + '/app/onboard');
await page.fill('#name', 'Duress Repro');
if (MODE === 'passkey') {
  await page.click('button:has-text("Create passkey wallet")').catch(async () => {
    console.log('buttons:', await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.innerText)));
    throw new Error('no passkey button');
  });
  await page.waitForSelector('text=Generate vault key', { timeout: 120000 });
  console.log('passkey wallet created');
} else {
  await page.click('text=Use a labelled demo account');
}
await page.click('text=Generate vault key');
const [download] = await Promise.all([page.waitForEvent('download'), page.click('text=Save vault key')]);
readFileSync(await download.path(), 'utf8'); // seed stays off-log
await page.check('input[type=checkbox]');
await page.click('button:has-text("Continue")');
await page.click('text=Deploy my vault');
await waitText(page, /Your vault is live|vault is live/i);
const state = await page.evaluate(() => JSON.parse(localStorage.getItem('vaultline:v1')));
console.log('mode', state.mode, 'owner', state.owner, 'vault', state.vaultId);
await page.click('text=Open Vaultline');
await page.waitForTimeout(3000);

// Set PINs in Settings (creates decoy).
await page.goto(BASE + '/app/settings');
await waitText(page, /App PIN/);
await page.fill('#pin', '1234');
await page.fill('#duress', '9999');
await page.click('button:has-text("Save PINs")');
await waitText(page, /PINs saved on this device/);
console.log('PINs saved');

const cfg = async () => {
  const server = new rpc.Server('https://soroban-testnet.stellar.org');
  const tx = new TransactionBuilder(new Account('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', '0'),
    { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(state.vaultId).call('config')).setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return scValToNative(sim.result.retval);
};
console.log('lockdown_until before', String((await cfg()).lockdown_until));

// Fresh tab: duress PIN.
const p2 = process.env.SAME_TAB === '1' ? page : await ctx.newPage();
if (p2 !== page) watch(p2, 'duress');
else await p2.evaluate(() => sessionStorage.clear());
await p2.goto(BASE + '/app');
await p2.waitForURL(/\/app\/lock/, { timeout: 30000 });
await waitText(p2, /Enter your PIN/);
const t0 = Date.now();
await p2.fill('input[aria-label="PIN"]', '9999');
await p2.click('button:has-text("Unlock")');
await p2.waitForURL((u) => u.pathname === '/app/decoy', { timeout: 30000 });
console.log(`decoy shown after ${Date.now() - t0}ms`);
if (CLOSE_FAST) {
  await p2.waitForTimeout(1000);
  await p2.close();
  console.log('duress tab closed 1s after decoy (recording-like)');
}
let locked = false;
for (let i = 0; i < 10; i++) {
  await new Promise((r) => setTimeout(r, 4000));
  const c = await cfg();
  console.log(`t+${Math.round((Date.now() - t0) / 1000)}s lockdown_until=${c.lockdown_until} now=${Math.floor(Date.now() / 1000)}`);
  if (BigInt(c.lockdown_until) > BigInt(Math.floor(Date.now() / 1000))) { locked = true; break; }
}
await browser.close();
if (!locked) throw new Error('ASSERT: duress PIN did not set lockdown_until on chain');
console.log('E2E DURESS LOCKDOWN: PASS');
