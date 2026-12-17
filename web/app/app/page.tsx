'use client';
import Link from 'next/link';
import { useState } from 'react';
import { AppHeader, BottomNav } from '@/components/Shell';
import { Icon } from '@/components/Icons';
import { eventLabel, useVault } from '@/components/useVault';
import { explorerTx } from '@/lib/config';
import { fmtUsdFromStroops, fmtXlm, greeting, shortAddr, timeAgo } from '@/lib/format';
import { displayName } from '@/lib/store';
import { friendlyError, invoke, vaultArgs } from '@/lib/vault';
import { xlmToStroops } from '@/lib/format';

export default function Home() {
  const v = useVault();
  const [showVault, setShowVault] = useState(false);
  const [hideSpending, setHideSpending] = useState(false);
  const [showDemo, setShowDemo] = useState(false);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  // Available today is capped by what is actually in the vault: a fresh
  // vault has the full daily limit unused but $0 to spend until funded.
  const limitLeft = v.config && v.spent !== null
    ? (v.config.daily_limit > v.spent ? v.config.daily_limit - v.spent : 0n) : null;
  const available = limitLeft !== null && v.balance !== null
    ? (limitLeft < v.balance ? limitLeft : v.balance) : null;
  const pct = v.config && available !== null && v.config.daily_limit > 0n
    ? Math.max(0, Math.min(100, Number((available * 100n) / v.config.daily_limit))) : 0;
  const locked = v.config ? Number(v.config.lockdown_until) * 1000 > Date.now() : false;
  const pending = v.holds.filter((h) => h.status === 0);

  async function addMoney() {
    if (!v.state.owner || v.isDemoVault) { setMsg({ kind: 'err', text: 'Set up your own vault first, then Add money funds it from friendbot.' }); return; }
    setBusy('add'); setMsg(null);
    try {
      await fetch('/api/friendbot', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: v.state.owner }) });
      const r = await invoke(v.vaultId, 'deposit', [vaultArgs.scAddr(v.state.owner), vaultArgs.scI128(xlmToStroops(5000))]);
      setMsg({ kind: 'ok', text: `Added 5,000 XLM. Tx ${r.hash}` });
      await v.refresh();
    } catch (e) { setMsg({ kind: 'err', text: friendlyError(e) }); } finally { setBusy(''); }
  }

  return (
    <main className="phone">
      <AppHeader />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <div className="muted small">{greeting()}</div>
          <h1 style={{ fontSize: 30 }}>{displayName(v.state)}</h1>
        </div>
        {!v.isDemoVault && <span className={`chip ${locked ? 'chip-amber' : 'chip-mint'}`}>{locked ? <><Icon name="lock" size={14} /> Locked down</> : <><Icon name="shield" size={14} /> Protected</>}</span>}
        {v.isDemoVault && showDemo && <span className="chip chip-amber">Demo · read-only</span>}
      </div>

      {v.isDemoVault && (
        <section className="card" style={{ marginTop: 14, borderColor: 'var(--mint)' }}>
          <h2 style={{ fontSize: 22, marginBottom: 8 }}>Create your wallet</h2>
          <p className="muted" style={{ lineHeight: 1.55 }}>
            You don&apos;t have a wallet on this device yet. Create one with Face ID or fingerprint,
            save your vault key, and get your own vault on testnet. Takes about a minute.</p>
          <Link href="/app/onboard" className="btn btn-mint" style={{ marginTop: 16 }}>Create your wallet</Link>
          <div style={{ marginTop: 18, display: 'grid', gap: 10 }}>
            <p className="muted small" style={{ lineHeight: 1.55 }}><strong style={{ color: 'var(--text)' }}>1. Everyday key.</strong> Face ID or fingerprint covers small daily spending.</p>
            <p className="muted small" style={{ lineHeight: 1.55 }}><strong style={{ color: 'var(--text)' }}>2. Vault key.</strong> Big withdrawals need a post-quantum key you keep away from this phone.</p>
            <p className="muted small" style={{ lineHeight: 1.55 }}><strong style={{ color: 'var(--text)' }}>3. Guardians.</strong> Or a big transfer waits on hold, and people you trust can cancel it.</p>
          </div>
          {!showDemo && (
            <button className="btn" style={{ marginTop: 18 }} onClick={() => setShowDemo(true)}>
              Just looking? View the demo vault
            </button>
          )}
        </section>
      )}
      {v.isDemoVault && showDemo && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 18 }}>
          <h2 style={{ fontSize: 19 }}>Demo vault, not your money</h2>
          <button className="muted small" style={{ background: 'none', border: 'none', minHeight: 44, padding: '0 4px', fontWeight: 600 }}
            onClick={() => setShowDemo(false)}>Hide demo</button>
        </div>
      )}
      {v.isDemoVault && showDemo && (
        <p className="muted small" style={{ lineHeight: 1.55 }}>
          Shared testnet demo vault, real chain data, read-only. Nothing here is yours and
          nothing here can be spent from this device.</p>
      )}
      {v.error && (!v.isDemoVault || showDemo) && <div className="err">{v.error}</div>}

      {(!v.isDemoVault || showDemo) && (<>
      <section className="card" style={{ marginTop: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="muted">Spending · available today</span>
          <button className="muted" aria-label={hideSpending ? 'Show spending amount' : 'Hide spending amount'}
            onClick={() => setHideSpending(!hideSpending)}
            style={{ background: 'none', border: 'none', minWidth: 44, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="eye" size={20} />
          </button>
        </div>
        <div className="grotesk" style={{ fontSize: 42, fontWeight: 600, marginTop: 8 }}>
          {hideSpending ? '••••••' : available !== null ? fmtUsdFromStroops(available) : v.loading ? '…' : '—'}
        </div>
        <div className="bar"><div style={{ width: `${hideSpending ? 0 : pct}%` }} /></div>
        <div className="muted small">
          {!v.config ? 'Reading vault…'
            : v.balance === 0n ? <>Daily limit {fmtUsdFromStroops(v.config.daily_limit)} ({fmtXlm(v.config.daily_limit)}) · vault is empty{v.isDemoVault ? '' : ', Add money to start spending'}</>
            : v.balance !== null && limitLeft !== null && v.balance < limitLeft ? <>Daily limit {fmtUsdFromStroops(v.config.daily_limit)} ({fmtXlm(v.config.daily_limit)}) · only {fmtXlm(v.balance)} in the vault · resets at midnight UTC</>
            : <>Daily limit {fmtUsdFromStroops(v.config.daily_limit)} ({fmtXlm(v.config.daily_limit)}) · resets at midnight UTC</>}
        </div>
      </section>

      <button className="card" onClick={() => setShowVault(!showVault)}
        style={{ marginTop: 10, width: '100%', textAlign: 'left', color: 'var(--text)', borderStyle: 'dashed', minHeight: 68 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <span className="avatar" style={{ background: 'var(--mint-bg)', color: 'var(--mint)' }}><Icon name="lock" size={20} /></span>
          <span style={{ flex: 1 }}>
            <strong>Vault</strong><br />
            <span className="muted small">{showVault && v.balance !== null
              ? `${fmtUsdFromStroops(v.balance)} · ${fmtXlm(v.balance)}`
              : 'Balance hidden · locked'}</span>
          </span>
          <span className="muted">{showVault ? 'Hide' : '••••••'}</span>
        </div>
      </button>

      {pending.length > 0 && (
        <Link href={`/app/holds/${pending[0].id}`} className="card" style={{ marginTop: 14, display: 'block', borderColor: 'var(--amber)' }}>
          <span className="amber" style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}><Icon name="clock" size={18} /> {pending.length} transfer{pending.length > 1 ? 's' : ''} on hold</span>
          <div className="muted small" style={{ marginTop: 4 }}>{fmtUsdFromStroops(pending[0].amount)} to {shortAddr(pending[0].to)} · tap to view countdown</div>
        </Link>
      )}

      {v.isDemoVault ? (
        <div className="actions" aria-label="Demo actions, read-only">
          <span className="action" style={{ opacity: .55 }}><span className="ico">↗</span>Send · demo</span>
          <span className="action" style={{ opacity: .55 }}><span className="ico mint">↙</span>Receive · demo</span>
          <span className="action" style={{ opacity: .55 }}><span className="ico mint">+</span>Add money · demo</span>
        </div>
      ) : (
        <div className="actions">
          <Link href="/app/send" className="action primary"><span className="ico">↗</span>Send</Link>
          <Link href="/app/receive" className="action"><span className="ico mint">↙</span>Receive</Link>
          <button className="action" onClick={addMoney} disabled={busy === 'add'} style={{ color: 'var(--text)' }}>
            <span className="ico mint">+</span>{busy === 'add' ? 'Adding…' : 'Add money'}
          </button>
        </div>
      )}
      {msg && <div className={msg.kind}>{msg.text}</div>}

      <Link href={v.isDemoVault ? '/app/guardian' : '/app/settings#guardians'} className="card" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span style={{ display: 'flex' }}>
          {(v.config?.guardians.length ? v.config.guardians : ['?']).slice(0, 3).map((g, i) => (
            <span key={i} className="avatar" style={{ marginLeft: i ? -12 : 0, border: '2px solid var(--surface)' }}>{g.slice(0, 2)}</span>
          ))}
        </span>
        <span style={{ flex: 1 }}>{v.config ? `${v.config.guardians.length} guardian${v.config.guardians.length === 1 ? '' : 's'} watching` : 'Guardians'}</span>
        <span className="mint" style={{ fontWeight: 600 }}>{v.isDemoVault ? 'View' : 'Manage'}</span>
      </Link>

      <h2 style={{ fontSize: 17, margin: '16px 0 4px' }}>{v.isDemoVault ? 'Recent demo activity' : 'Recent'}</h2>
      {v.events.length === 0 && <p className="muted small">{v.loading ? 'Reading activity from chain…' : 'No activity yet on this vault.'}</p>}
      {v.events.slice(0, 8).map((e, i) => (
        <a key={i} className="row" href={explorerTx(e.txHash)} target="_blank" rel="noreferrer">
          <span className="avatar" style={{ background: e.type.includes('cancel') || e.type === 'lockdown' ? 'var(--amber-bg)' : 'var(--mint-bg)' }}>
            {e.type === 'deposit' ? '↙' : e.type.includes('cancel') ? '⊘' : '↗'}
          </span>
          <span style={{ flex: 1 }}>
            <strong style={{ fontSize: 15 }}>{eventLabel(e)}{e.holdId !== undefined ? ` #${e.holdId}` : ''}</strong><br />
            <span className="muted small">{timeAgo(e.at)} · {shortAddr(String(e.data.to || e.data.from || e.data.by || ''))}</span>
          </span>
          {e.data.amount !== undefined && (
            <strong className={e.type.includes('cancel') ? 'amber' : ''}>{fmtUsdFromStroops(BigInt(e.data.amount as bigint))}</strong>
          )}
        </a>
      ))}
      <p className="footnote">
        Amounts are native XLM on Stellar testnet, shown in dollars at a fixed demo rate of $0.10/XLM.
        Every balance above is read from the chain. {v.isDemoVault ? 'Demo vault' : 'Vault'} {shortAddr(v.vaultId)}.
      </p>
      </>)}
      {v.isDemoVault && !showDemo && (
        <p className="footnote" style={{ marginTop: 18 }}>
          Stellar testnet only, no real funds. Your wallet, your keys, nothing here is pre-filled
          with anyone else&apos;s money.</p>
      )}
      <BottomNav />
    </main>
  );
}
