'use client';
import { useEffect, useState } from 'react';
import { TopBar, BottomNav } from '@/components/Shell';
import { DEMO_USD_PER_XLM, NATIVE_SAC, explorerTx } from '@/lib/config';
import { fmtUsdFromStroops, xlmToStroops } from '@/lib/format';
import { loadState } from '@/lib/store';
import { friendlyError, getTokenBalance, invoke, vaultArgs } from '@/lib/vault';
import { RecipientNotice, recipientReady, useRecipientCheck } from '@/components/RecipientCheck';

// Real, small transfer from this account. The sponsor pays the fee; this
// account's own key signs it (signAuthEntries handles the decoy secret).
export default function DecoySend() {
  const [state] = useState(loadState);
  const [bal, setBal] = useState<bigint | null>(null);
  const [to, setTo] = useState(''); const [usd, setUsd] = useState('');
  const [busy, setBusy] = useState(false); const [hash, setHash] = useState(''); const [err, setErr] = useState('');
  useEffect(() => {
    if (state.decoy) getTokenBalance(state.decoy.address).then(setBal).catch(() => undefined);
  }, [state.decoy]);
  const reserve = xlmToStroops(2); // keep the account alive
  const recipient = useRecipientCheck(to);
  const canSendToRecipient = recipientReady(recipient) && recipient.address === to.trim();
  async function send() {
    if (!state.decoy) return;
    if (!canSendToRecipient) { setErr('Check the recipient address first. This wallet will not send to a never-funded account.'); return; }
    setErr(''); setHash(''); setBusy(true);
    try {
      const amount = xlmToStroops(Number(usd) / DEMO_USD_PER_XLM);
      if (amount <= 0n) throw new Error('Enter an amount.');
      if (bal !== null && amount > bal - reserve) throw new Error('Not enough money for that.');
      const r = await invoke(NATIVE_SAC, 'transfer', [
        vaultArgs.scAddr(state.decoy.address), vaultArgs.scAddr(to.trim()), vaultArgs.scI128(amount),
      ]);
      setHash(r.hash); setUsd('');
      setBal(await getTokenBalance(state.decoy.address).catch(() => bal));
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(false); }
  }
  return (
    <main className="phone">
      <TopBar title="Send" back="/app/decoy" />
      <p className="muted small">Available {bal === null ? '…' : fmtUsdFromStroops(bal > reserve ? bal - reserve : 0n)}</p>
      <label className="lbl" htmlFor="to">To</label>
      <input id="to" className="input" value={to} onChange={(e) => setTo(e.target.value)} placeholder="G… or C… address" autoComplete="off" />
      <RecipientNotice check={recipient} />
      <label className="lbl" htmlFor="amt">Amount ($)</label>
      <input id="amt" className="input" inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value)} placeholder="0.00" />
      {err && <div className="err">{err}</div>}
      {hash && <div className="ok">Sent. <a href={explorerTx(hash)} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>View transaction</a></div>}
      <button className="btn btn-mint" style={{ marginTop: 18 }} disabled={busy || !to.trim() || !canSendToRecipient || !usd} onClick={send}>
        {busy ? 'Sending…' : 'Send'}</button>
      <BottomNav decoy />
    </main>
  );
}
