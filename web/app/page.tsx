import Link from 'next/link';
import { Dial, Wordmark } from '@/components/Dial';
import { DEMO_VAULT_ID, explorerContract } from '@/lib/config';

export default function Landing() {
  return (
    <main className="land">
      <nav className="landnav">
        <Link href="/" className="logo-link" aria-label="Vaultline home, back to landing page"><Wordmark size={24} /></Link>
        <div className="links">
          <a href="#how">How it works</a><a href="#guardians">Guardians</a><a href="#hood">Under the hood</a>
          <Link className="cta" href="/app/onboard">Create your wallet</Link>
        </div>
      </nav>

      <section className="hero">
        <div>
          <span className="chip chip-mint">Stellar testnet demo · quantum-safe vault key</span>
          <h1 style={{ marginTop: 26 }}>The wallet that survives your worst day.</h1>
          <p>Phone snatched. Forced to unlock it. Pressured to send. With Vaultline, a thief only gets
            today&apos;s spending money. Everything else needs a key they don&apos;t have, or waits out a hold
            (24 hours in production, 2 minutes in this testnet demo) that you or your guardians can cancel.</p>
          <div className="btns">
            <Link className="btn btn-mint" href="/app/onboard">Create your wallet</Link>
            <a className="btn" href="#how">See how it works</a>
          </div>
          <p className="footnote">Testnet only, no real funds. Demo holds last 2 minutes so you can watch one release.
            Just looking? <Link href="/app" style={{ textDecoration: 'underline' }}>View the demo vault</Link> first.
            Lost your phone? <Link href="/app/rescue" style={{ textDecoration: 'underline' }}>Rescue your vault</Link> with your vault key.</p>
        </div>
        <div className="phonemock" aria-label="Example held transfer (sample)">
          <div className="muted small" style={{ marginBottom: 18 }}>Transfer on hold · sample</div>
          <div style={{ display: 'flex', justifyContent: 'center', position: 'relative' }}>
            <Dial size={190} fractionLeft={0.92} animate inner={false} />
            <div style={{ position: 'absolute', top: '38%', textAlign: 'center' }}>
              <div className="grotesk" style={{ fontSize: 30, fontWeight: 600 }}>$400.00</div>
              <div className="muted small">releases in 23h 58m</div>
            </div>
          </div>
          <div className="card" style={{ marginTop: 22, padding: '6px 16px' }}>
            <div className="row"><span className="mint">✓</span> Guardians can cancel from their watch view <span className="muted small" style={{ marginLeft: 'auto' }}>No alerts yet</span></div>
            <div className="row"><span className="mint">✓</span> Money stays in your vault <span className="muted small" style={{ marginLeft: 'auto' }}>Locked</span></div>
          </div>
          <button className="btn btn-outline-amber" style={{ marginTop: 16 }}>Cancel this transfer</button>
        </div>
      </section>

      <section className="section">
        <h2>Ordinary wallets give everything away the moment your phone is open.</h2>
        <div className="grid3">
          {[
            ['Phone snatched, already unlocked', 'One tap and the whole balance is gone. No second check, no way back.'],
            ['Forced to send it yourself', 'When someone is standing over you, a PIN or Face ID protects nothing.'],
            ['One key guards everything', 'Lose the seed phrase, or reveal it under pressure, and every coin moves at once.'],
          ].map(([t, d]) => <div className="landcard" key={t}><h3>{t}</h3><p>{d}</p></div>)}
        </div>
      </section>

      <section className="section" id="how">
        <div className="eyebrow mint">HOW IT WORKS</div>
        <h2>Three layers between a thief and your savings.</h2>
        <div className="grid3">
          {[
            ['01', 'Two keys, one vault', 'Face ID covers small daily spending, up to a limit the vault contract enforces. Anything bigger needs your post-quantum vault key, kept on paper or with someone you trust, never on the phone, or it waits out the hold below.'],
            ['02', 'A cancellable hold', 'No vault key? A big transfer waits before it moves, 24 hours in production and 2 minutes in this testnet demo so you can watch it work. Nothing on the phone can make it faster, so there’s no point forcing you.'],
            ['03', 'A duress PIN', 'Unlock with your second PIN and the app shows a small decoy balance, while your vault quietly locks down. Your guardians see the lockdown in their watch view.'],
          ].map(([n, t, d]) => <div className="landcard" key={n}><div className="num">{n}</div><h3>{t}</h3><p>{d}</p></div>)}
        </div>
      </section>

      <section className="section" id="guardians">
        <div className="grid2">
          <div>
            <div className="eyebrow amber">GUARDIANS</div>
            <h2>The people you trust can stop a bad transfer.</h2>
            <p className="muted" style={{ marginTop: 22, lineHeight: 1.6, fontSize: 17 }}>
              Pick up to three guardians. When a big transfer goes on hold, they see who it&apos;s going
              to and why it looks unusual, and can cancel with one tap. There are no guardian alerts yet,
              they check their watch link. They can never move your money, and the watch view shows
              only pending holds, though chain data itself is public.</p>
          </div>
          <div className="landcard" style={{ background: 'var(--amber-bg)', borderColor: 'var(--amber)' }}>
            <div className="eyebrow amber" style={{ marginBottom: 12 }}>● NEEDS A LOOK · SAMPLE</div>
            <h3>A $400 transfer needs a look</h3>
            <p style={{ margin: '14px 0' }}>• To a new recipient, never paid before<br />
              • 4× the usual daily spending<br />• Releases in 23h 58m</p>
            <Link className="btn btn-amber" href="/app/guardian">Cancel transfer</Link>
          </div>
        </div>
      </section>

      <section className="section" id="hood" style={{ background: 'var(--ink-2)', margin: '0 -24px', padding: '76px 24px' }}>
        <div className="eyebrow mint">UNDER THE HOOD</div>
        <h2>Built on what Stellar shipped in 2026.</h2>
        <div className="grid4">
          {[
            ['Post-quantum vault key', 'ML-DSA-65 signatures checked inside the Soroban vault contract (Protocol 30, CAP-87).'],
            ['Passkey everyday key', 'Face ID or fingerprint smart account, no seed phrase. The daily limit is enforced by the vault contract, not the passkey account.'],
            ['On-chain time lock', 'The hold (24 hours in production, 2 minutes in this demo) and guardian cancel live in the vault contract, not the app.'],
            ['Duress lockdown', 'A second PIN opens a decoy and locks the vault on-chain. The vault key lifts it early, otherwise it expires on its own. The lockdown authorization is pre-signed in Settings, so no fingerprint prompt appears when the duress PIN is used.'],
          ].map(([t, d]) => <div className="landcard" key={t}><h3>{t}</h3><p>{d}</p></div>)}
        </div>
        <p className="footnote" style={{ marginTop: 28, wordBreak: 'break-all' }}>
          Demo vault on Stellar testnet:{' '}
          <a className="mint" href={explorerContract(DEMO_VAULT_ID)} target="_blank" rel="noreferrer">{DEMO_VAULT_ID}</a>
          {' '}· verify on stellar.expert. The network transaction is still Ed25519-signed by the fee payer;
          what is post-quantum is the authorization to move vault funds above the limit.
        </p>
      </section>

      <section className="section" style={{ textAlign: 'center' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 26 }}><Dial size={84} fractionLeft={0.75} animate /></div>
        <h2 style={{ margin: '0 auto' }}>Lose the phone. Keep the money.</h2>
        <p className="muted" style={{ margin: '24px auto 34px', maxWidth: 520, lineHeight: 1.6 }}>
          Try Vaultline on Stellar testnet with free test money. Start a big transfer, then cancel it with your vault key, or as a guardian you added.</p>
        <div style={{ display: 'flex', gap: 14, justifyContent: 'center', flexWrap: 'wrap' }}>
          <Link className="btn btn-mint" style={{ width: 'auto', padding: '16px 30px' }} href="/app/onboard">Create your wallet</Link>
          <a className="btn" style={{ width: 'auto', padding: '16px 30px' }} href="https://github.com/vickman787/vaultline" target="_blank" rel="noreferrer">View the code</a>
        </div>
      </section>

      <footer>
        <span>Vaultline · a Verdikt Labs project · vaultline.verdiktlabs.site</span>
        <a href="https://verdiktlabs.site" target="_blank" rel="noreferrer">verdiktlabs.site</a>
        <span>Built for Stellar Hacks: Full Orbit · testnet only, no real funds</span>
      </footer>
    </main>
  );
}
