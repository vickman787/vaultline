// End-to-end demo-mode flow against testnet through the real UI:
// onboard (labelled demo account) -> vault key download -> deploy+init ->
// Add money -> under-limit spend -> over-limit hold -> cancel ->
// over-limit vault-key withdraw -> add guardian in Settings with vault
// key -> verify config + pq_nonce on chain -> replayed signature fails.
// Requires app running at BASE_URL with a funded SPONSOR_SECRET.
// Prints tx hashes only, never the seed.
import { chromium } from 'playwright-core';
import {
  ACTION, Keypair, buildPqMessage, guardiansExtraHash, isSimulationError,
  pqKeygen, pqSign, readCall, scBytes, scU64, scVecAddress, simulate,
} from '../../scripts/lib.mjs';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3100';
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
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true })).newPage();
page.on('pageerror', (e) => console.log('pageerror:', e.message.slice(0, 200)));
const step = (s) => console.log('—', s);
async function waitText(re, timeout = 90000) {
  try {
    await page.waitForFunction((src) => new RegExp(src).test(document.body.innerText), re.source, { timeout });
  } catch (e) {
    console.log('TIMEOUT waiting for', re, '\n--- page ---\n', (await page.evaluate(() => document.body.innerText)).slice(0, 1500));
    throw e;
  }
}

await page.goto(BASE + '/app/onboard');
await page.fill('#name', 'E2E Tester');
await page.click('text=Use a labelled demo account');
step('demo account created');
await page.click('text=Generate vault key');
const [download] = await Promise.all([
  page.waitForEvent('download'),
  page.click('text=Save vault key'),
]);
const keyFile = JSON.parse(readFileSync(await download.path(), 'utf8'));
step('vault key downloaded');
await page.check('input[type=checkbox]');
await page.click('button:has-text("Continue")');
await page.click('text=Deploy my vault');
await waitText(/Your vault is live|vault is live/i);
const state = await page.evaluate(() => JSON.parse(localStorage.getItem('vaultline:v1')));
console.log('owner', state.owner, 'vault', state.vaultId);
await page.click('text=Open Vaultline');
await page.waitForTimeout(3000);
await page.getByRole('button', { name: /\+ Add money$/ }).click();
await waitText(/Added 5,000 XLM/i);
step('deposit done');
// under-limit spend 10 XLM to sponsor-ish recipient (demo vault owner addr)
await page.goto(BASE + '/app/send');
await page.fill('#to', 'GBESXESYFM7TLH4DKPSSKE2LGABNSD5XJDGDUCHV6IWWSCMIRYXNNYZM');
await page.fill('#amt', '10');
await page.waitForTimeout(2500);
await page.click('button.btn-mint');
await waitText(/Sent|sent/i);
step('spend done');
// over-limit hold 4000 XLM (balance only ~490, hold of 400)
await page.fill('#amt', '4000');
await page.waitForTimeout(1000);
await page.click('text=Continue');
await page.click('text=Start hold');
await page.waitForURL(/\/app\/holds\/0/, { timeout: 90000 });
step('hold created');
await page.goto(BASE + '/app/holds/0');
await page.waitForTimeout(3000);
await page.click('text=Cancel this transfer');
await waitText(/Cancelled/i);
step('hold cancelled by owner');
// vault-key withdraw 400 XLM
await page.goto(BASE + '/app/send');
await page.fill('#to', 'GBESXESYFM7TLH4DKPSSKE2LGABNSD5XJDGDUCHV6IWWSCMIRYXNNYZM');
await page.fill('#amt', '4000');
await page.waitForTimeout(2500);
await page.click('text=Continue');
await page.click('text=Scan vault key');
await page.fill('#paste-key', keyFile.seed);
await page.getByRole('button', { name: 'Use', exact: true }).click();
await page.click('text=Send now with vault key');
await waitText(/Sent with vault key|Sent/i);
step('pq withdraw done');
// add a guardian later, from Settings, signed with the vault key
const guardian = Keypair.random().publicKey();
const ownerKp = Keypair.fromSecret(state.demoSecret);
const readConfig = () => readCall({ source: ownerKp, contractId: state.vaultId, method: 'config' });
const cfgBefore = await readConfig();
if (cfgBefore.guardians.length !== 0) throw new Error(`fresh vault guardians not empty: ${cfgBefore.guardians}`);
await page.goto(BASE + '/app/settings#guardians');
await page.waitForTimeout(3000);
await page.fill('#new-guardian', guardian);
await page.getByRole('button', { name: 'Add', exact: true }).click();
await waitText(/Save with your vault key/i);
await page.fill('#paste-key', keyFile.seed);
await page.getByRole('button', { name: 'Use', exact: true }).click();
await page.click('text=Save guardians with vault key');
await waitText(/Guardians updated/i);
step('guardian added via settings');
const cfgAfter = await readConfig();
const guardiansAfter = cfgAfter.guardians.map(String);
if (guardiansAfter.length !== 1 || guardiansAfter[0] !== guardian) {
  throw new Error(`guardians after save should be exactly [${guardian}], got ${guardiansAfter}`);
}
if (BigInt(cfgAfter.pq_nonce) !== BigInt(cfgBefore.pq_nonce) + 1n) {
  throw new Error(`pq_nonce ${cfgBefore.pq_nonce} -> ${cfgAfter.pq_nonce}, expected +1`);
}
console.log('guardians on chain', guardiansAfter, 'pq_nonce', String(cfgAfter.pq_nonce));
// replay: same guardian set signed at the OLD nonce must now fail
const seedBytes = new Uint8Array(Buffer.from(keyFile.seed.split(':').pop(), 'base64url'));
const { secretKey } = pqKeygen(seedBytes);
const replayMsg = buildPqMessage({
  vaultId: state.vaultId, action: ACTION.setGuardians,
  nonce: cfgBefore.pq_nonce, extraHash: guardiansExtraHash(guardiansAfter),
});
const replaySim = await simulate({
  source: ownerKp, contractId: state.vaultId, method: 'set_guardians',
  args: [scVecAddress(guardiansAfter), scU64(cfgBefore.pq_nonce), scBytes(pqSign(replayMsg, secretKey))],
});
if (!isSimulationError(replaySim)) throw new Error('replayed set_guardians signature was accepted');
step('replayed guardian signature rejected');
console.log('E2E DEMO OK', state.vaultId);
await browser.close();
