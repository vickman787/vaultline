'use client';
import { useEffect, useState } from 'react';
import { checkRecipient, type RecipientCheck } from '@/lib/vault';

export function useRecipientCheck(address: string) {
  const [check, setCheck] = useState<RecipientCheck>({ status: 'empty' });
  useEffect(() => {
    const value = address.trim();
    if (!value) { setCheck({ status: 'empty' }); return; }
    setCheck({ status: 'checking', address: value });
    let live = true;
    const timer = setTimeout(() => {
      checkRecipient(value)
        .then((result) => { if (live) setCheck(result); })
        .catch(() => { if (live) setCheck({ status: 'unknown', address: value }); });
    }, 450);
    return () => { live = false; clearTimeout(timer); };
  }, [address]);
  return check;
}

export const recipientReady = (check: RecipientCheck) =>
  check.status === 'exists' || check.status === 'contract' || check.status === 'unknown';

export function RecipientNotice({ check, action = 'send' }: { check: RecipientCheck; action?: string }) {
  if (check.status === 'empty') return null;
  if (check.status === 'checking') {
    return <p className="muted small" style={{ marginTop: 10 }}>Checking this recipient on Stellar testnet…</p>;
  }
  if (check.status === 'invalid') {
    return <div className="err">That is not a valid Stellar address. Recipient addresses start with G or C and are 56 characters. Check for a missing or extra character before you {action}.</div>;
  }
  if (check.status === 'missing') {
    return (
      <div className="err" role="alert">
        <strong>This recipient account does not exist yet.</strong> It has never been funded on Stellar
        testnet, so a native XLM transfer to it would fail and no money would move. Ask the recipient
        to create and fund the account first, or check that you copied the right address. Vaultline
        will not {action} to it until the account exists.
      </div>
    );
  }
  if (check.status === 'contract') {
    return <p className="muted small" style={{ marginTop: 10 }}>Contract address. Contract recipients do not need a funded G-account, so this is not blocked as never-funded.</p>;
  }
  if (check.status === 'unknown') {
    return <p className="amber small" style={{ marginTop: 10 }}>Could not confirm whether this G-account exists just now. Double-check the address before continuing.</p>;
  }
  return <p className="mint small" style={{ marginTop: 10 }}>Recipient account found on Stellar testnet.</p>;
}
