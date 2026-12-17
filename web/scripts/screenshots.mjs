// Screenshot every screen at 390x844 (+ landing desktop) into
// docs/screenshots/. Requires the app running (BASE_URL, default :3100)
// and a Chromium from the Playwright cache (CHROME_PATH to override).
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.BASE_URL || 'http://localhost:3100';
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
// Strip proxy env: Chromium would route localhost through it and fail.
// The app only talks to same-origin /api/rpc, so no egress is needed.
const env = { ...process.env };
for (const k of Object.keys(env)) if (/proxy/i.test(k)) delete env[k];
const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox', '--no-proxy-server'], env });
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await phone.newPage();
const shots = [
  ['/', 'landing-mobile.png'],
  ['/app/onboard', 'app-onboard.png'],
  ['/app', 'app-home.png'],
  ['/app/send', 'app-send.png'],
  ['/app/holds', 'app-holds.png'],
  ['/app/holds/0', 'app-hold-cancelled.png'],
  ['/app/guardian', 'app-guardian.png'],
  ['/app/receive', 'app-receive.png'],
  ['/app/settings', 'app-settings.png'],
  ['/app/lock', 'app-lock.png'],
];
for (const [path, file] of shots) {
  await page.goto(BASE + path, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => undefined);
  await page.waitForTimeout(2500); // chain reads
  await page.screenshot({ path: join(OUT, file) });
  console.log(file);
}
// Demo-expanded home: no-wallet home hides demo figures by default;
// expand explicitly and shoot that state too.
await page.goto(BASE + '/app', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => undefined);
await page.waitForTimeout(1500);
await page.click('text=View the demo vault');
await page.waitForTimeout(2500);
await page.screenshot({ path: join(OUT, 'app-home-demo.png') });
console.log('app-home-demo.png');
// Empty-vault home: seed local state pointing at a real deployed vault with
// 0 balance (public address only, read-only) to prove Spending shows $0.00
// available, not the unused daily limit. If that vault gets funded, point
// EMPTY_VAULT_ID at another empty vault before re-shooting.
await page.goto(BASE + '/app', { waitUntil: 'domcontentloaded' });
await page.evaluate((vaultId) => {
  localStorage.setItem('vaultline:v1', JSON.stringify({
    name: 'Vickman', mode: 'passkey',
    owner: 'CBH4DPW5PQOO3D7VLAT7IGQ3DKZQ2EAMHW6VXV4TW2W4XIOLCHACJRV5',
    vaultId, guardianVaults: [], looksFine: {},
  }));
}, process.env.EMPTY_VAULT_ID || 'CCKM3QME3F3J65JKMRHSHJIGDYQTG7PLP2ZLSWZM4Y6PQWCXOZAXJAUA');
await page.goto(BASE + '/app', { waitUntil: 'networkidle' }).catch(() => undefined);
await page.waitForFunction(() => document.body.innerText.includes('available today'), null, { timeout: 30000 });
await page.waitForTimeout(2500); // chain reads
await page.screenshot({ path: join(OUT, 'app-home-empty.png') });
console.log('app-home-empty.png');
// Guardian management in Settings, same seeded own-vault state: the
// add-guardian input + invite steps must be visible, no demo data.
await page.goto(BASE + '/app/settings#guardians', { waitUntil: 'networkidle' }).catch(() => undefined);
await page.waitForFunction(() => document.body.innerText.includes('How to add a guardian'), null, { timeout: 30000 });
await page.waitForTimeout(1500);
await page.evaluate(() => document.getElementById('guardians')?.scrollIntoView());
await page.waitForTimeout(600);
await page.screenshot({ path: join(OUT, 'app-settings-guardians.png') });
console.log('app-settings-guardians.png');
// Decoy: a fresh context has no decoy in localStorage (real flow seeds one
// at duress-PIN setup in Settings), so seed one pointing at a real funded
// testnet account trimmed to ~62 XLM (~$6.20 at the demo rate), the same
// size Settings leaves. Public address only — no secret in this script,
// the decoy screen only reads the balance. If testnet resets, re-fund and
// re-trim this address (or replace it) before re-shooting.
await page.goto(BASE + '/app', { waitUntil: 'domcontentloaded' });
await page.evaluate(() => {
  localStorage.setItem('vaultline:v1', JSON.stringify({
    name: '', guardianVaults: [], looksFine: {},
    decoy: { address: 'GAX6ZDWOZVUWSJRLPIL45NK4D3OXNRKQEBMO5JWE73F6MQV2GP7MWTXI', secret: '' },
  }));
});
await page.goto(BASE + '/app/decoy', { waitUntil: 'networkidle' }).catch(() => undefined);
// Wait for the real balance to render, not the loading '…'.
await page.waitForFunction(() => /\$\d+\.\d{2}/.test(document.body.innerText), null, { timeout: 30000 });
await page.screenshot({ path: join(OUT, 'app-decoy.png') });
console.log('app-decoy.png');
// Send over-limit sheet: fill recipient + 150 XLM (over the demo vault's
// remaining daily limit, within its balance so Send is not disabled as
// insufficient), tap Continue.
// Demo vault is read-only so the button is disabled; seed a fake local state
// pointing at the demo vault as "own" purely for the screenshot.
await page.goto(BASE + '/app', { waitUntil: 'domcontentloaded' });
await page.evaluate(() => {
  localStorage.setItem('vaultline:v1', JSON.stringify({
    name: '', mode: 'demo-g',
    owner: 'GBS34SBT4IXJRPM44QOYXBIMSOVQE4R537V5YPNEVCW4ZZXEFD5GK5SP',
    vaultId: 'CABDDLMMOBAW56OC3L2VRFUQ4UZDAT743BHOD2CPRWUPDACYP2JOVVAS',
    guardianVaults: [], looksFine: {},
  }));
});
await page.goto(BASE + '/app/send', { waitUntil: 'networkidle' }).catch(() => undefined);
await page.waitForTimeout(5000);
await page.fill('#to', 'GBESXESYFM7TLH4DKPSSKE2LGABNSD5XJDGDUCHV6IWWSCMIRYXNNYZM');
await page.fill('#amt', '150');
await page.click('text=Continue');
await page.waitForTimeout(800);
await page.screenshot({ path: join(OUT, 'app-send-over-limit.png') });
console.log('app-send-over-limit.png');

const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const dpage = await desktop.newPage();
await dpage.goto(BASE + '/', { waitUntil: 'networkidle' }).catch(() => undefined);
await dpage.waitForTimeout(1200);
await dpage.screenshot({ path: join(OUT, 'landing-desktop.png'), fullPage: true });
console.log('landing-desktop.png');
await browser.close();
