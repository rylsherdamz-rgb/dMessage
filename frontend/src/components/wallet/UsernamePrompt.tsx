'use client';

import { useMemo, useState, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AtSign, Check, Loader2, X, AlertCircle } from 'lucide-react';
import { useWallet } from '@/components/wallet/WalletProvider';
import { useProfile } from '@/hooks/useProfile';
import { Avatar } from '@/components/ui/Avatar';
import { validateUsername, registerUser } from '@/lib/registry';

const DISMISS_KEY_PREFIX = 'dmessage:username-prompt-dismissed';

type NameState =
  | { kind: 'idle' }
  | { kind: 'invalid'; reason: string }
  | { kind: 'valid' };

/**
 * Shown once after a wallet connects when the address has no on-chain profile.
 * Prompts for a real username (not just a numeric address) with live
 * format validation, then registers it on UserRegistry, which enforces
 * uniqueness. The contract has no name lookup, so we can't check it up front.
 */
export function UsernamePrompt() {
  const { isConnected, address, signTransaction, signAuthEntry } = useWallet();
  const { data: profile, isSuccess, refetch } = useProfile(address);

  const [dismissed, setDismissed] = useState(true);
  const [value, setValue] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dismissKey = address
    ? `${DISMISS_KEY_PREFIX}:testnet:${address}`
    : null;

  // Restore dismissal (per session) when the wallet connects or the key changes.
  const [prevDismissKey, setPrevDismissKey] = useState<string | null>(null);
  if (prevDismissKey !== dismissKey) {
    setPrevDismissKey(dismissKey);
    try {
      setDismissed(dismissKey ? sessionStorage.getItem(dismissKey) === '1' : false);
    } catch {
      setDismissed(false);
    }
  }

  const open = useMemo(
    () => isConnected && !!address && isSuccess && !profile && !dismissed,
    [isConnected, address, isSuccess, profile, dismissed],
  );

  let name: NameState = { kind: 'idle' };
  if (value) {
    const v = validateUsername(value);
    name = v.ok ? { kind: 'valid' } : { kind: 'invalid', reason: v.reason ?? 'Invalid' };
  }

  const dismiss = () => {
    try {
      if (dismissKey) sessionStorage.setItem(dismissKey, '1');
    } catch {
      /* ignore */
    }
    setDismissed(true);
  };

  const handleSubmit = async () => {
    if (name.kind !== 'valid' || submitting || !address) return;
    setSubmitting(true);
    setError(null);
    try {
      const write = await registerUser(address, value.trim(), signTransaction, signAuthEntry);
      setConfirming(true);
      // Stay open until it is certain: the name can still be lost to someone else.
      await write.confirm();
      await refetch(); // closes the dialog
    } catch (err) {
      console.error('[UsernamePrompt] register failed:', err);
      setError(`Registration failed. @${value} may already be taken, or the wallet declined.`);
    } finally {
      setConfirming(false);
      setSubmitting(false);
    }
  };

  /** Keeps keyboard focus inside the dialog, and closes it on Escape. */
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') return dismiss();
    if (e.key !== 'Tab') return;
    const items = e.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled');
    const edge = e.shiftKey ? items[0] : items[items.length - 1];
    if (document.activeElement !== edge) return;
    e.preventDefault();
    (e.shiftKey ? items[items.length - 1] : items[0]).focus();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          {/* backdrop */}
          <div
            className="absolute inset-0 bg-black/80 backdrop-blur-sm"
            onClick={dismiss}
            aria-hidden
          />

          <motion.div
            role="dialog"
            onKeyDown={onKeyDown}
            aria-modal="true"
            aria-label="Choose a username"
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="brutal-accent relative z-10 w-full max-w-md bg-[var(--bg-surface)] p-7"
          >
            <button
              onClick={dismiss}
              aria-label="Skip for now"
              className="absolute right-4 top-4 text-[var(--text-muted)] transition-colors hover:text-[var(--accent-text)]"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>

            <div className="mb-1 flex items-center gap-3">
              <Avatar seed={address ?? 'anon'} size={44} />
              <div>
                <div className="flex items-center gap-2 text-[var(--accent-text)]">
                  <AtSign className="h-4 w-4" strokeWidth={2.5} aria-hidden />
                  <span className="font-mono text-[10px] uppercase tracking-[0.25em]">
                    Claim your handle
                  </span>
                </div>
                <h2 className="font-mono text-xl font-black tracking-tight text-[var(--text)]">
                  Pick a username
                </h2>
              </div>
            </div>
            <p className="mt-2 font-mono text-xs leading-relaxed text-[var(--text-muted)]">
              So people see a name instead of a wallet address. Letters, numbers and underscores —
              not just digits. This also publishes the key others use to encrypt messages to you.
            </p>

            <div className="mt-6">
              <div className="flex items-center border-2 border-[var(--border-strong)] bg-[var(--bg)] focus-within:border-[var(--accent)]">
                <span className="pl-4 font-mono text-sm text-[var(--text-faint)]">@</span>
                <input
                  autoFocus
                  value={value}
                  onChange={(e) => setValue(e.target.value.toLowerCase())}
                  onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
                  placeholder="satoshi"
                  aria-label="Username"
                  readOnly={submitting}
                  maxLength={20}
                  className="w-full bg-transparent px-2 py-3 font-mono text-sm text-[var(--text)] outline-none"
                />
                <span className="pr-4">
                  {name.kind === 'valid' && (
                    <Check className="h-4 w-4 text-[var(--accent-text)]" strokeWidth={2.5} />
                  )}
                  {name.kind === 'invalid' && (
                    <AlertCircle className="h-4 w-4 text-[var(--danger-text)]" strokeWidth={2} />
                  )}
                </span>
              </div>

              <div className="mt-2 h-4 font-mono text-[11px]">
                {name.kind === 'invalid' && (
                  <span className="text-[var(--danger-text)]">{name.reason}</span>
                )}
              </div>
            </div>

            {error && (
              <p role="alert" className="mt-2 font-mono text-[11px] text-[var(--danger-text)]">{error}</p>
            )}

            <div className="mt-5 flex items-center gap-3">
              <button
                onClick={handleSubmit}
                disabled={name.kind !== 'valid' || submitting}
                className="brutal flex flex-1 items-center justify-center gap-2 bg-[var(--accent)] px-6 py-3 font-mono text-xs font-bold uppercase tracking-wider text-black disabled:opacity-30"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    {confirming ? 'Confirming…' : 'Check your wallet'}
                  </>
                ) : (
                  'Register on-chain'
                )}
              </button>
              <button
                onClick={dismiss}
                className="font-mono text-xs uppercase tracking-wider text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
              >
                Skip
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
