'use client';
import { useCallback, useEffect, useState } from 'react';
import { DEMO_VAULT_ID } from '@/lib/config';
import { emptyState, loadState, type VaultlineState } from '@/lib/store';
import { getBalance, getConfig, getEvents, getHolds, getSpentToday, type Hold, type VaultConfig, type VaultEvent } from '@/lib/vault';

export function useVault(vaultIdOverride?: string) {
  const [state, setState] = useState<VaultlineState>(emptyState); // hydrate from localStorage in effect (SSR-safe)
  const vaultId = vaultIdOverride || state.vaultId || DEMO_VAULT_ID;
  const isDemoVault = !vaultIdOverride && !state.vaultId;
  const [config, setConfig] = useState<VaultConfig | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [spent, setSpent] = useState<bigint | null>(null);
  const [holds, setHolds] = useState<Hold[]>([]);
  const [events, setEvents] = useState<VaultEvent[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try {
      const [c, b, s, h, e] = await Promise.all([
        getConfig(vaultId), getBalance(vaultId), getSpentToday(vaultId),
        getHolds(vaultId), getEvents(vaultId).catch(() => []),
      ]);
      setConfig(c); setBalance(b); setSpent(s); setHolds(h); setEvents(e); setError('');
    } catch (err) { setError(String((err as Error).message || err)); }
    finally { setLoading(false); }
  }, [vaultId]);
  useEffect(() => { refresh(); const t = setInterval(refresh, 15000); return () => clearInterval(t); }, [refresh]);
  useEffect(() => {
    setState(loadState());
    const on = () => setState(loadState());
    window.addEventListener('vaultline-state', on);
    return () => window.removeEventListener('vaultline-state', on);
  }, []);
  return { state, setState, vaultId, isDemoVault, config, balance, spent, holds, events, error, loading, refresh };
}
export const eventLabel = (e: VaultEvent) => ({
  deposit: 'Added money', spend: 'Sent · everyday key', hold_created: 'Hold started',
  hold_cancelled: 'Hold cancelled', hold_executed: 'Hold released', pq_withdraw: 'Sent · vault key',
  lockdown: 'Vault locked down', lockdown_ended: 'Lockdown lifted', guardians_set: 'Guardians updated',
  daily_limit_set: 'Daily limit updated', pq_key_rotated: 'Vault key rotated',
} as Record<string, string>)[e.type] || e.type;
