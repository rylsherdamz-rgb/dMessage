'use client';

import { useState } from 'react';
import { Check, Share2 } from 'lucide-react';
import { useWallet } from '@/components/wallet/WalletProvider';
import { inviteUrl } from '@/lib/site';

/** Shares the user's personal invite link, or copies it where sharing is unavailable. */
export function InviteButton({ className }: { className?: string }) {
  const { address } = useWallet();
  const [copied, setCopied] = useState(false);
  if (!address) return null;

  const share = async () => {
    const url = inviteUrl(address);
    if (navigator.share) {
      try {
        await navigator.share({ title: 'dMessage', text: 'Message me privately on dMessage', url });
        return;
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
      }
    }
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <button onClick={share} className={`inline-flex items-center justify-center gap-2 ${className ?? ''}`}>
      {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Share2 className="h-3.5 w-3.5" aria-hidden />}
      {copied ? 'Link copied' : 'Invite'}
    </button>
  );
}
