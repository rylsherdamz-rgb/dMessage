'use client';

import { useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { exportKeys, importKeys } from '@/lib/keystore';

const MIN_PASSPHRASE = 12;

/** Passphrase-encrypted export and restore of this wallet's message keys. */
export function KeyBackup({
  address,
  hasKeys,
  onRestored,
}: {
  address: string;
  hasKeys: boolean;
  onRestored: () => void;
}) {
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const run = async (task: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ ok: true, text: await task() });
      setPassphrase('');
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(async () => {
      const file = await exportKeys(address, passphrase);
      const url = URL.createObjectURL(new Blob([file], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `dmessage-keys-${address.slice(0, 6)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1_000);
      return 'Backup saved. Keep the file and the passphrase in separate places.';
    });

  const restore = (file: File) =>
    run(async () => {
      const count = await importKeys(address, await file.text(), passphrase);
      onRestored();
      return `Restored ${count} key${count === 1 ? '' : 's'}.`;
    });

  const button =
    'brutal flex items-center gap-2 bg-[var(--bg)] px-5 py-2.5 font-mono text-xs font-bold uppercase tracking-wider text-[var(--text)] disabled:opacity-30';

  return (
    <div className="mt-6 border-t-2 border-[var(--border)] pt-5">
      <h3 className="font-mono text-sm font-bold text-[var(--text)]">Key backup</h3>
      <p className="mt-2 font-mono text-[11px] leading-relaxed text-[var(--text-muted)]">
        Without a backup, clearing this browser or switching device makes your past messages
        unreadable. There is no reset if you lose the passphrase.
      </p>
      <label className="mt-4 block font-mono text-[11px] text-[var(--text-muted)]">
        Backup passphrase (at least {MIN_PASSPHRASE} characters)
        <input
          type="password"
          autoComplete="new-password"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          className="brutal-input mt-2 block w-full bg-[var(--bg)] px-4 py-3 font-mono text-sm text-[var(--text)]"
        />
      </label>
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          onClick={save}
          disabled={busy || !hasKeys || passphrase.length < MIN_PASSPHRASE}
          className={button}
        >
          <Download className="h-3.5 w-3.5" aria-hidden />
          Save backup
        </button>
        <button
          onClick={() => fileRef.current?.click()}
          disabled={busy || passphrase.length < MIN_PASSPHRASE}
          className={button}
        >
          <Upload className="h-3.5 w-3.5" aria-hidden />
          Restore backup
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          aria-label="Backup file"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void restore(file);
          }}
        />
      </div>
      {message && (
        <p
          role="status"
          className={`mt-3 font-mono text-[11px] ${message.ok ? 'text-[var(--accent-text)]' : 'text-[var(--danger-text)]'}`}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
