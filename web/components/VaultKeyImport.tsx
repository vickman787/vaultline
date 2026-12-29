'use client';
import { useRef, useState } from 'react';
import { importVaultKey } from '@/lib/pq';
import { Icon } from './Icons';

/** Scan (camera), upload, or paste a vault key. Returns the 32-byte seed. */
export function VaultKeyImport({ onSeed, idPrefix = 'paste-key' }: { onSeed: (seed: Uint8Array) => void; idPrefix?: string }) {
  const [paste, setPaste] = useState('');
  const [err, setErr] = useState('');
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stopRef = useRef<(() => void) | null>(null);

  const accept = (text: string) => {
    try { onSeed(importVaultKey(text)); setErr(''); }
    catch (e) { setErr(String((e as Error).message)); }
  };
  async function scan() {
    setErr(''); setScanning(true);
    try {
      const { BrowserQRCodeReader } = await import('@zxing/browser');
      const reader = new BrowserQRCodeReader();
      const controls = await reader.decodeFromVideoDevice(undefined, videoRef.current!, (result) => {
        if (result) { controls.stop(); setScanning(false); accept(result.getText()); }
      });
      stopRef.current = () => controls.stop();
    } catch {
      setScanning(false);
      setErr('Camera unavailable here. Upload the vault-key file or paste the key instead.');
    }
  }
  return (
    <div>
      {scanning && <video ref={videoRef} style={{ width: '100%', borderRadius: 16, marginBottom: 12 }} muted playsInline />}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <button className="btn" onClick={scanning ? () => { stopRef.current?.(); setScanning(false); } : scan}>
          {scanning ? 'Stop camera' : <><Icon name="camera" size={20} /> Scan QR</>}</button>
        <label className="btn" style={{ cursor: 'pointer' }}>
          Upload file
          <input type="file" accept=".json,.txt" hidden onChange={async (e) => {
            const f = e.target.files?.[0]; if (f) accept(await f.text());
          }} />
        </label>
      </div>
      <label className="lbl" htmlFor={idPrefix}>Or paste vault key</label>
      <div style={{ display: 'flex', gap: 10 }}>
        <input id={idPrefix} className="input" value={paste} onChange={(e) => setPaste(e.target.value)}
          placeholder="vaultline-vault-key:v1:…" autoComplete="off" />
        <button className="btn btn-mint" style={{ width: 'auto' }} onClick={() => accept(paste)}>Use</button>
      </div>
      {err && <div className="err">{err}</div>}
    </div>
  );
}
