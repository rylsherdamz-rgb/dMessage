'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Plus, X, Search, MessageSquarePlus } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { relativeTime } from '@/lib/time';
import { useWallet } from '@/components/wallet/WalletProvider';
import { useConversations } from '@/hooks/useConversations';
import { profileKey, useProfile } from '@/hooks/useProfile';
import { useUnreadCount } from '@/hooks/useUnread';
import { CONTRACT_IDS } from '@/lib/stellar';
import { isStellarAddress } from '@/lib/site';
import { arg } from '@/lib/soroban';
import { hideChats, openChat } from '@/lib/chats';
import { isUsableKey } from '@/lib/crypto';
import { writeMaybeSponsored } from '@/lib/gasless';
import { observePeerKey } from '@/lib/keystore';
import { displayName, type UserProfile } from '@/lib/registry';

/** Entries nobody ever wrote in; the public list can be filled by anyone. */
const INACTIVE_SHOWN = 5;

export function ConversationSidebar({ activeId }: { activeId?: string }) {
  const { address, signTransaction, signAuthEntry } = useWallet();
  const { conversations, isLoading, isIncomplete } = useConversations();
  const router = useRouter();
  const client = useQueryClient();

  // `/dashboard?new=G…` (from an invite link) opens the form pre-filled.
  const invited = useSearchParams().get('new') ?? '';
  const prefill = isStellarAddress(invited) ? invited : '';
  const [newPeer, setNewPeer] = useState(prefill);
  const [showInactive, setShowInactive] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(!!prefill);
  const [searchQuery, setSearchQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  const visible = conversations.filter((c) => !c.hidden);
  const query = searchQuery.trim().toLowerCase().replace(/^@/, '');
  const matching = query
    ? visible.filter(({ peerAddress }) => {
        const profile = client.getQueryData<UserProfile | null>(profileKey(peerAddress));
        return (
          peerAddress.toLowerCase().includes(query) ||
          !!profile?.username.toLowerCase().includes(query)
        );
      })
    : visible;
  const active = matching.filter((c) => c.active);
  const inactive = matching.filter((c) => !c.active);
  const filtered = [...active, ...(showInactive ? inactive : inactive.slice(0, INACTIVE_SHOWN))];

  const hide = (chats: typeof visible) =>
    address &&
    hideChats(
      address,
      chats.map((c) => ({ peer: c.peerAddress, lastIncoming: c.lastIncoming })),
    );

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const handleCreate = () => {
    const peer = newPeer.trim();
    if (!peer || !address) return;
    if (!isStellarAddress(peer)) {
      setCreateError('Enter a 56-character Stellar address that starts with G');
      return;
    }
    const isNew = !conversations.some((c) => c.peerAddress === peer);
    openChat(address, peer);
    setNewPeer('');
    setShowNew(false);
    router.push(`/conversation/${peer}`);

    if (!isNew || !CONTRACT_IDS.socialGraph) return;
    // Listing the chat on-chain only makes it show up on the user's other devices.
    // Messaging works without it, so a refusal must not stand in the way.
    void writeMaybeSponsored(
      CONTRACT_IDS.socialGraph,
      'ensure_conversation',
      [arg.address(address), arg.address(address), arg.address(peer)],
      address,
      signTransaction,
      signAuthEntry,
    )
      .then((write) => write.confirm())
      .catch((err) => console.warn('[Sidebar] chat not listed on-chain:', err));
  };

  return (
    <div className="flex h-full flex-col bg-[var(--bg-surface)]">
      {/* Header */}
      <div className="flex items-center justify-between border-b-2 border-[var(--border-strong)] px-4 py-3 sm:px-5 sm:py-4">
        <div className="flex items-center gap-2.5">
          <span className="status-dot bg-[var(--accent)] text-[var(--accent-text)]" />
          <h2 className="font-mono text-xs font-black uppercase tracking-[0.2em] text-[var(--text)]">
            Messages
          </h2>
        </div>
        <div className="flex items-center gap-2 sm:gap-3">
          {visible.length > 0 && (
            <button
              onClick={() => hide(visible)}
              title="Close all conversations"
              className="font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] transition-colors hover:text-[var(--danger-text)]"
            >
              Close all
            </button>
          )}
          <button
            onClick={() => setShowNew((s) => !s)}
            aria-label={showNew ? 'Cancel new conversation' : 'New conversation'}
            aria-expanded={showNew}
            className="brutal flex h-9 w-9 items-center justify-center bg-[var(--accent)] text-black sm:h-8 sm:w-8"
          >
            {showNew ? <X className="h-4 w-4" strokeWidth={2.5} /> : <Plus className="h-4 w-4" strokeWidth={2.5} />}
          </button>
        </div>
      </div>

      {/* New conversation form */}
      {showNew && (
        <div className="border-b-2 border-[var(--border)]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleCreate();
            }}
            className="flex gap-2 p-3 sm:p-4"
          >
            <input
              autoFocus
              value={newPeer}
              onChange={(e) => {
                setNewPeer(e.target.value);
                if (createError) setCreateError(null);
              }}
              placeholder="G… address"
              aria-label="Stellar address to message"
              className="brutal-input min-w-0 flex-1 bg-[var(--bg)] px-3 py-2.5 font-mono text-xs text-[var(--text)]"
            />
            <button
              type="submit"
              disabled={!newPeer.trim()}
              className="brutal-accent flex items-center bg-black px-4 py-2.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--accent-text)] disabled:opacity-30"
            >
              Start
            </button>
          </form>
          {createError && (
            <p className="border-t-2 border-[var(--danger)] px-3 pb-2.5 pt-2 font-mono text-[10px] text-[var(--danger-text)] sm:px-4">
              {createError}
            </p>
          )}
        </div>
      )}

      {/* Search/filter bar */}
      {visible.length > 0 && (
        <div className="relative border-b-2 border-[var(--border)]">
          <Search className="absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-faint)] sm:left-4" strokeWidth={2} />
          <input
            ref={searchRef}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter conversations…  (⌘K)"
            aria-label="Filter conversations"
            className="w-full bg-[var(--bg)] py-3 pl-9 pr-3 font-mono text-xs text-[var(--text)] outline-none placeholder-[var(--text-faint)] sm:pl-10 sm:pr-4"
          />
        </div>
      )}

      {/* Conversation list */}
      <div className="flex-1 overflow-y-auto">
        {isIncomplete && (
          <p role="status" className="border-b-2 border-[var(--border)] px-4 py-3 font-mono text-[11px] text-[var(--amber-text)] sm:px-5">
            Couldn&apos;t load all conversations. Retrying…
          </p>
        )}
        {isLoading && filtered.length === 0 && (
          <div className="space-y-1 px-4 py-4 sm:px-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 py-3">
                <div className="skeleton h-10 w-10 shrink-0 rounded-none" />
                <div className="flex-1 space-y-2">
                  <div className="skeleton h-3 w-24" />
                  <div className="skeleton h-2 w-16" />
                </div>
              </div>
            ))}
          </div>
        )}

        {!isLoading && !(isIncomplete && !searchQuery) && filtered.length === 0 && (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
            {searchQuery ? (
              <>
                <Search className="mb-3 h-8 w-8 text-[var(--text-faint)]" strokeWidth={1.5} />
                <p className="font-mono text-xs text-[var(--text-muted)]">No conversations match your search</p>
                <p className="mt-1 font-mono text-[10px] text-[var(--text-faint)]">Try a different name or address</p>
              </>
            ) : (
              <>
                <MessageSquarePlus className="mb-3 h-8 w-8 text-[var(--text-faint)]" strokeWidth={1.5} />
                <p className="font-mono text-xs font-bold text-[var(--text-muted)]">No conversations yet</p>
                <p className="mt-1 font-mono text-[10px] text-[var(--text-faint)]">
                  Paste a Stellar address above to start a private chat
                </p>
              </>
            )}
          </div>
        )}

        {filtered.map((conv) => {
          const isActive = conv.peerAddress === activeId;
          return (
            <div
              key={conv.peerAddress}
              className={`group flex items-center gap-2 border-l-[3px] px-3 py-3.5 transition-colors sm:px-4 sm:py-4 ${
                isActive
                  ? 'border-[var(--accent)] bg-[var(--bg-elevated)]'
                  : 'border-transparent hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <Link
                href={`/conversation/${conv.peerAddress}`}
                className="flex min-w-0 flex-1 items-center gap-3"
              >
                <Avatar seed={conv.peerAddress} size={40} />
                <PeerName address={conv.peerAddress} lastUpdated={conv.lastUpdated} />
              </Link>
              <button
                onClick={() => hide([conv])}
                aria-label="Close conversation"
                title="Close conversation"
                className="flex h-10 w-10 shrink-0 items-center justify-center text-[var(--text-faint)] transition-colors hover:text-[var(--danger-text)] md:h-8 md:w-8 md:opacity-0 md:focus-visible:opacity-100 md:group-hover:opacity-100"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
          );
        })}
        {inactive.length > INACTIVE_SHOWN && (
          <button
            onClick={() => setShowInactive((v) => !v)}
            className="w-full px-4 py-3 text-left font-mono text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-text)] sm:px-5"
          >
            {showInactive
              ? 'Show fewer'
              : `Show ${inactive.length - INACTIVE_SHOWN} more without messages`}
          </button>
        )}
      </div>
    </div>
  );
}

function PeerName({ address, lastUpdated }: { address: string; lastUpdated: number }) {
  const { data: profile } = useProfile(address);
  const { data: unread } = useUnreadCount(address);
  const { address: me } = useWallet();

  // Note each contact's key before the chat is opened. If they replace it later,
  // the change is noticed and what they sent before stays readable.
  const pub = profile?.encryptionPubkey;
  const previous = profile?.previousPubkey;
  useEffect(() => {
    if (!me || !pub) return;
    let cancelled = false;
    void isUsableKey(pub).then((ok) => {
      if (ok && !cancelled) observePeerKey(me, address, pub, previous);
    });
    return () => {
      cancelled = true;
    };
  }, [me, address, pub, previous]);

  return (
    <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
      <div className="min-w-0">
        <p className="truncate font-mono text-sm font-bold tracking-tight text-[var(--text)]">
          {displayName(address, profile)}
        </p>
        <p className="mt-0.5 truncate font-mono text-[10px] text-[var(--text-muted)]">
          {lastUpdated > 0 && relativeTime(lastUpdated)}
        </p>
      </div>
      {unread != null && unread > 0 && (
        <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--accent)] px-1.5 font-mono text-[10px] font-bold text-black">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </div>
  );
}
