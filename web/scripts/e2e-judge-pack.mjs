// Targeted e2e for the Dec 29 safe judge-impact pack, through the real UI
// against Stellar testnet: never-funded recipient block, contract recipient
// not blocked, guardian watch countdown + cancelled state, Settings daily
// limit change, vault-key rotation (old key rejected, new key withdraws).
// Requires app at BASE_URL with funded sponsor. Prints public ids/tx only.
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACTION, Keypair, buildPqMessage, isSimulationError, pqKeygen, pqSign,
  readCall, scAddress, scBytes, scI128, scU64, simulate,
} from '../../scripts/lib.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3100';
const SHOTS = process.env.SCREENSHOT_DIR || '/tmp/vaultline-judge-pack';
mkdirSync(SHOTS, { recursive: true });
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
    await page.waitForFunction((src) => new RegExp(src, 'i').test(document.body.innerText), re.source, { timeout });
  } catch (e) {
    console.log('TIMEOUT waiting for', re, '\n--- page ---\n', (await page.evaluate(() => document.body.innerText)).slice(0, 2000));
    throw e;
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

// Onboard a fresh demo vault.
await page.goto(BASE + '/app/onboard');
await page.fill('#name', 'Judge Pack E2E');
await page.click('text=Use a labelled demo account');
await page.click('text=Generate vault key');
const [keyDownload] = await Promise.all([page.waitForEvent('download'), page.click('text=Save vault key')]);
const keyFile = JSON.parse(readFileSync(await keyDownload.path(), 'utf8'));
await page.check('input[type=checkbox]');
await page.click('button:has-text("Continue")');
await page.click('text=Deploy my vault');
await waitText(/Your vault is live/);
const state = await page.evaluate(() => JSON.parse(localStorage.getItem('vaultline:v1')));
console.log('owner', state.owner, 'vault', state.vaultId);
await page.click('text=Open Vaultline');
await page.waitForTimeout(3000);
await page.getByRole('button', { name: /\+ Add money$/ }).click();
await waitText(/Added 5,000 XLM/);
step('vault funded');

// 1. Never-funded G recipient is explained and blocked before signing.
const missing = Keypair.random().publicKey();
await page.goto(BASE + '/app/send');
await page.fill('#to', missing);
await page.fill('#amt', '10');
await waitText(/recipient account does not exist yet/);
assert(await page.locator('button.btn-mint').last().isDisabled(), 'send button not disabled for missing recipient');
await page.screenshot({ path: join(SHOTS, 'recipient-missing.png'), fullPage: true });
step('never-funded recipient blocked with explanation');

// Contract recipient is not falsely blocked (send 1 XLM back to own vault).
await page.fill('#to', state.vaultId);
await page.fill('#amt', '1');
await waitText(/Contract address\. Contract recipients do not need/);
await page.locator('button.btn-mint').last().click();
await waitText(/Sent\./);
step('contract recipient not blocked, spend landed');

// Add a guardian in Settings so the watch view can cancel.
const guardianKp = Keypair.random();
await fetch(`https://friendbot.stellar.org/?addr=${guardianKp.publicKey()}`); // G guardian must exist to authorize cancel
await page.goto(BASE + '/app/settings#guardians');
await page.waitForTimeout(3000);
await page.fill('#new-guardian', guardianKp.publicKey());
await page.getByRole('button', { name: 'Add', exact: true }).click();
await waitText(/Save with your vault key/);
await page.fill('#guardian-key', keyFile.seed);
await page.locator('#guardian-key').locator('..').getByRole('button', { name: 'Use', exact: true }).click();
await page.click('text=Save guardians with vault key');
await waitText(/Guardians updated/);
step('guardian added');

// Create an over-limit hold, watch it as guardian, cancel, see settled state.
const funded = 'GBESXESYFM7TLH4DKPSSKE2LGABNSD5XJDGDUCHV6IWWSCMIRYXNNYZM';
await page.goto(BASE + '/app/send');
await page.fill('#to', funded);
await page.fill('#amt', '4000');
await waitText(/Recipient account found/);
await page.click('text=Continue');
await page.click('text=Start hold');
await page.waitForURL(/\/app\/holds\/0/, { timeout: 90000 });
step('hold created');
await page.evaluate((g) => {
  const s = JSON.parse(localStorage.getItem('vaultline:v1'));
  s.owner = g.address; s.demoSecret = g.secret; s.mode = 'demo-g';
  localStorage.setItem('vaultline:v1', JSON.stringify(s));
}, { address: guardianKp.publicKey(), secret: guardianKp.secret() });
await page.goto(`${BASE}/app/guardian?vault=${state.vaultId}`);
await waitText(/NEEDS A LOOK/);
await waitText(/Can be cancelled for another/);
await page.screenshot({ path: join(SHOTS, 'guardian-watch.png'), fullPage: true });
await page.click('text=Cancel transfer');
await waitText(/Transfer cancelled/);
await waitText(/Recent hold outcomes/);
await waitText(/Cancelled ·/);
await page.screenshot({ path: join(SHOTS, 'guardian-cancelled.png'), fullPage: true });
step('guardian countdown, cancel, and cancelled state verified');

// Restore owner identity for Settings PQ actions.
await page.evaluate((owner) => {
  const s = JSON.parse(localStorage.getItem('vaultline:v1'));
  s.owner = owner.address; s.demoSecret = owner.secret; s.mode = 'demo-g';
  localStorage.setItem('vaultline:v1', JSON.stringify(s));
}, { address: state.owner, secret: state.demoSecret });
const ownerKp = Keypair.fromSecret(state.demoSecret);
const readConfig = () => readCall({ source: ownerKp, contractId: state.vaultId, method: 'config' });
const cfg0 = await readConfig();

// 2a. Daily limit change in Settings with current vault key.
await page.goto(BASE + '/app/settings#vault-key-settings');
await page.waitForTimeout(3000);
await page.evaluate(() => document.getElementById('vault-key-settings')?.scrollIntoView());
await page.fill('#daily-limit', '500');
await page.fill('#limit-key', keyFile.seed);
await page.locator('#limit-key').locator('..').getByRole('button', { name: 'Use', exact: true }).click();
await page.getByLabel(/I understand this changes how much/).check();
await page.screenshot({ path: join(SHOTS, 'settings-limit.png'), fullPage: true });
await page.click('text=Save daily limit with vault key');
await waitText(/Daily limit updated to 500 XLM/);
const cfg1 = await readConfig();
assert(BigInt(cfg1.daily_limit) === 500n * 10_000_000n, `daily_limit ${cfg1.daily_limit}`);
assert(BigInt(cfg1.pq_nonce) === BigInt(cfg0.pq_nonce) + 1n, 'limit pq_nonce did not increment by 1');
step('daily limit changed on chain via Settings');

// 2b. Rotate vault key: save new key, sign with old, old dies, new works.
await page.click('text=Generate new vault key');
const [newDownload] = await Promise.all([page.waitForEvent('download'), page.click('text=Save new vault key')]);
const newKeyFile = JSON.parse(readFileSync(await newDownload.path(), 'utf8'));
await page.getByLabel(/I have saved the new vault key/).check();
await page.fill('#rotate-current-key', keyFile.seed);
await page.locator('#rotate-current-key').locator('..').getByRole('button', { name: 'Use', exact: true }).click();
await page.getByLabel(/old vault key will stop working/).check();
await page.screenshot({ path: join(SHOTS, 'settings-rotate.png'), fullPage: true });
await page.click('text=Rotate vault key now');
await waitText(/Vault key rotated\. The old key no longer works/);
const cfg2 = await readConfig();
assert(BigInt(cfg2.pq_nonce) === BigInt(cfg1.pq_nonce) + 1n, 'rotate pq_nonce did not increment by 1');
step('vault key rotated on chain via Settings');

// Old key signature must now be rejected by simulation.
const oldSeed = new Uint8Array(Buffer.from(keyFile.seed.split(':').pop(), 'base64url'));
const oldKeys = pqKeygen(oldSeed);
const oldMsg = buildPqMessage({
  vaultId: state.vaultId, action: ACTION.withdraw, nonce: cfg2.pq_nonce,
  to: funded, amount: 10_000_000n,
});
const oldSim = await simulate({
  source: ownerKp, contractId: state.vaultId, method: 'withdraw_pq',
  args: [scAddress(funded), scI128(10_000_000n), scU64(cfg2.pq_nonce), scBytes(pqSign(oldMsg, oldKeys.secretKey))],
});
assert(isSimulationError(oldSim), 'old vault key still accepted after rotation');
step('old vault key rejected after rotation');

// New key withdraws through the UI (600 XLM is over the new 500 limit).
await page.goto(BASE + '/app/send');
await page.fill('#to', funded);
await page.fill('#amt', '600');
await waitText(/Recipient account found/);
await page.click('text=Continue');
await page.click('text=Scan vault key');
await page.fill('#paste-key', newKeyFile.seed);
await page.getByRole('button', { name: 'Use', exact: true }).click();
await page.click('text=Send now with vault key');
await waitText(/Sent\./);
const cfg3 = await readConfig();
assert(BigInt(cfg3.pq_nonce) === BigInt(cfg2.pq_nonce) + 1n, 'new-key withdraw nonce did not increment');
step('new vault key withdraw landed');

console.log('E2E JUDGE PACK OK', state.vaultId, 'screenshots', SHOTS);
await browser.close();
