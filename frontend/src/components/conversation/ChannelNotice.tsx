'use client';

import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import type { ChannelStatus } from '@/hooks/useSecureChannel';
import { InviteButton } from '@/components/ui/InviteButton';

const COPY: Partial<Record<ChannelStatus, string>> = {
  error: "Couldn't load encryption keys from the network. Retrying. Sending is paused.",
  'self-unregistered':
    "You haven't published an encryption key yet. Register a username to send and receive encrypted messages.",
  'self-key-missing':
    'Your encryption key is not on this device. Restore your key backup to read past messages, or rotate to a new key.',
  'peer-unregistered':
    "This address hasn't published an encryption key, so messages can't be encrypted to it yet. Invite them to join first.",
  'peer-key-invalid':
    "This address published an encryption key that doesn't work, so nothing can be encrypted to it. Ask them to rotate their key in Settings.",
  'peer-key-changed':
    'This contact is using a new encryption key. They may have switched devices, or someone may be impersonating them. Check with them another way before you continue.',
};

/** Explains why sending is blocked and offers the way out. */
export function ChannelNotice({
  status,
  onAccept,
}: {
  status: ChannelStatus;
  onAccept: () => void;
}) {
  const text = COPY[status];
  if (!text) return null;

  const action =
    'shrink-0 border-2 border-[var(--amber)] px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--amber-text)] hover:bg-[var(--bg-elevated)]';

  return (
    <div
      role="alert"
      className="flex flex-col gap-3 border-t-2 border-[var(--amber)] bg-[var(--bg-surface)] px-3 py-3 sm:flex-row sm:items-center sm:px-4"
    >
      <ShieldAlert className="hidden h-5 w-5 shrink-0 text-[var(--amber-text)] sm:block" aria-hidden />
      <p className="flex-1 font-mono text-[11px] leading-relaxed text-[var(--text)] sm:text-xs">
        {text}
      </p>
      {(status === 'self-unregistered' || status === 'self-key-missing') && (
        <Link href="/settings" className={action}>
          Open settings
        </Link>
      )}
      {status === 'peer-unregistered' && <InviteButton className={action} />}
      {status === 'peer-key-changed' && (
        <button onClick={onAccept} className={action}>
          Accept new key
        </button>
      )}
    </div>
  );
}
