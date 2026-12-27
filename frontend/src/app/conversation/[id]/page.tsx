'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowLeft, BadgeCheck, Check, Copy, Send, ShieldAlert, ShieldCheck, X, Paperclip, Loader2, Search, ChevronUp, ChevronDown } from 'lucide-react';
import Fuse from 'fuse.js';
import { ChatShell } from '@/components/chat/ChatShell';
import { ConnectGate } from '@/components/layout/ConnectGate';
import { Nav } from '@/components/layout/Nav';
import { MessageBubble } from '@/components/conversation/MessageBubble';
import { Avatar } from '@/components/ui/Avatar';
import { Spinner } from '@/components/ui/Spinner';
import { bodyQuery, useMessages, THREAD_KEY } from '@/hooks/useMessages';
import { useSecureChannel } from '@/hooks/useSecureChannel';
import { ChannelNotice } from '@/components/conversation/ChannelNotice';
import { SafetyPanel } from '@/components/conversation/SafetyPanel';
import { useProfile } from '@/hooks/useProfile';
import { useWallet } from '@/components/wallet/WalletProvider';
import { CONTRACT_IDS } from '@/lib/stellar';
import { arg } from '@/lib/soroban';
import { hideChats, openChat } from '@/lib/chats';
import { writeMaybeSponsored } from '@/lib/gasless';
import { displayName as nameFor } from '@/lib/registry';
import type { MessageBody } from '@/lib/crypto';
import { compactBody, uploadFile } from '@/lib/ipfs';
import { INBOX_PAGES, markSeen } from '@/lib/inbox';
import { isStellarAddress } from '@/lib/site';

export default function ConversationPage() {
  const { id } = useParams<{ id: string }>();
  const { address } = useWallet();
  if (!isStellarAddress(id)) return <InvalidAddress />;
  // Keyed so drafts, attachments and search never carry over to another peer
  // or, after switching accounts in the wallet, to another of the user's identities.
  return <Conversation key={`${address}|${id}`} peerAddress={id} />;
}

/** A message handed to the network but not yet seen on it. */
interface Outgoing {
  id: number;
  body: MessageBody;
  /** What the user wrote, for display. */
  label: string;
  failed: boolean;
}

/** Close enough to the end to keep following new messages. */
const FOLLOW_PX = 120;

function InvalidAddress() {
  return (
    <div className="flex min-h-screen flex-col">
      <Nav />
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-mono text-xl font-black tracking-tight">Not a Stellar address</h1>
        <p className="max-w-sm font-mono text-xs leading-relaxed text-[var(--text-muted)]">
          Conversation links end in a 56-character address that starts with G. Check the link and
          try again.
        </p>
        <Link href="/dashboard" className="font-mono text-xs text-[var(--accent-text)] underline">
          Back to chats
        </Link>
      </main>
    </div>
  );
}

function Conversation({ peerAddress }: { peerAddress: string }) {
  const router = useRouter();
  const { address, isConnected, signTransaction, signAuthEntry } = useWallet();
  const queryClient = useQueryClient();
  const [pages, setPages] = useState(INBOX_PAGES);
  const {
    data: thread,
    isLoading,
    isError: loadFailed,
    isPlaceholderData: loadingOlder,
  } = useMessages(peerAddress, pages);
  const messages = thread?.messages;
  const channel = useSecureChannel(peerAddress);
  const [showSafety, setShowSafety] = useState(false);
  const { data: peerProfile } = useProfile(peerAddress);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [outgoing, setOutgoing] = useState<Outgoing[]>([]);
  const nextId = useRef(0);
  const [copiedAddress, setCopiedAddress] = useState(false);
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const previewUrl = useMemo(() => {
    if (!attachedFile || !attachedFile.type.startsWith('image/')) return null;
    return URL.createObjectURL(attachedFile);
  }, [attachedFile]);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);
  const [uploading, setUploading] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatchIdx, setSearchMatchIdx] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);

  const fuse = useMemo(() => {
    if (!messages) return null;
    return new Fuse(messages, {
      keys: ['content'],
      threshold: 0.3,
      ignoreLocation: true, // otherwise only the start of a message is searched
      includeMatches: true,
    });
  }, [messages]);

  const searchResults = useMemo(() => {
    if (!searchQuery.trim() || !fuse) return null;
    return fuse.search(searchQuery.trim());
  }, [searchQuery, fuse]);

  const displayMessages = useMemo(
    () => searchResults?.map((r) => r.item) ?? messages ?? [],
    [searchResults, messages],
  );
  const searching = !!searchResults;
  const matchCount = searchResults?.length ?? 0;
  const activeMatch = Math.min(searchMatchIdx, Math.max(0, matchCount - 1));
  const stepMatch = (by: 1 | -1) =>
    matchCount > 0 && setSearchMatchIdx((activeMatch + by + matchCount) % matchCount);

  // Long messages are fetched as they scroll into view. Searching needs all of them.
  useEffect(() => {
    if (!showSearch || !messages) return;
    const missing = messages.flatMap((m) => {
      const ref = m.body?.p;
      return ref && !queryClient.getQueryState(bodyQuery(ref).queryKey) ? [ref] : [];
    });
    if (missing.length === 0) return;
    void Promise.allSettled(missing.map((ref) => queryClient.fetchQuery(bodyQuery(ref)))).then(() =>
      queryClient.invalidateQueries({ queryKey: [THREAD_KEY] }),
    );
  }, [showSearch, messages, queryClient]);

  const scrollRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual's API returns functions that cannot be memoized safely
  const virtualizer = useVirtualizer({
    count: displayMessages.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 80,
    getItemKey: (i) => displayMessages[i].id,
    overscan: 10,
  });
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Follow the conversation while the user is at its end, and leave them alone when
  // they scrolled up. The total height also changes as rows are measured and images
  // load, and following that keeps the last message fully visible.
  const atEnd = useRef(true);
  const onScroll = () => {
    const el = scrollRef.current;
    if (el) atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_PX;
  };
  const totalSize = virtualizer.getTotalSize();
  const lastId = messages?.at(-1)?.id;
  useEffect(() => {
    const el = scrollRef.current;
    if (!searching && atEnd.current && el) el.scrollTop = el.scrollHeight;
  }, [totalSize, lastId, searching, outgoing.length]);

  useEffect(() => {
    if (searching && matchCount) virtualizer.scrollToIndex(activeMatch, { align: 'center' });
  }, [searching, matchCount, activeMatch, searchQuery, virtualizer]);

  // Older messages are added above. Return to the one that was on top.
  const anchor = useRef<string | null>(null);
  const loadOlder = () => {
    anchor.current = messages?.[virtualizer.range?.startIndex ?? 0]?.id ?? null;
    atEnd.current = false;
    setPages((p) => p + INBOX_PAGES);
  };
  useEffect(() => {
    if (loadingOlder || !anchor.current || !messages) return;
    const index = messages.findIndex((m) => m.id === anchor.current);
    anchor.current = null;
    if (index > 0) virtualizer.scrollToIndex(index, { align: 'start' });
  }, [loadingOlder, messages, virtualizer]);

  useEffect(() => {
    if (!sendError) return;
    const t = setTimeout(() => setSendError(null), 6000);
    return () => clearTimeout(t);
  }, [sendError]);

  const autoResize = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, []);

  const handleCopyAddress = useCallback(async () => {
    if (!peerAddress) return;
    await navigator.clipboard.writeText(peerAddress);
    setCopiedAddress(true);
    setTimeout(() => setCopiedAddress(false), 1500);
  }, [peerAddress]);

  const { seal } = channel;
  const sendMessage = useCallback(async (body: MessageBody, label: string) => {
    if (!address || !CONTRACT_IDS.messages) return;
    // Everything that reaches the public chain goes through seal().
    const contentBytes = await seal(body);
    const write = await writeMaybeSponsored(
      CONTRACT_IDS.messages,
      'send_message',
      [arg.address(address), arg.address(peerAddress), arg.bytes(contentBytes)],
      address,
      signTransaction,
      signAuthEntry,
    );
    openChat(address, peerAddress);
    atEnd.current = true;
    const id = nextId.current++;
    setOutgoing((all) => [...all, { id, body, label, failed: false }]);
    void write
      .confirm()
      .then(async () => {
        await queryClient.invalidateQueries({ queryKey: ['inbox'] });
        await queryClient.invalidateQueries({ queryKey: [THREAD_KEY] });
        setOutgoing((all) => all.filter((m) => m.id !== id));
      })
      .catch((err) => {
        console.error('[Conversation] message not confirmed:', err);
        setOutgoing((all) => all.map((m) => (m.id === id ? { ...m, failed: true } : m)));
      });
  }, [address, peerAddress, seal, signTransaction, signAuthEntry, queryClient]);

  // Clear the unread badge locally: no wallet prompt, and nothing published
  // about when messages were read.
  useEffect(() => {
    if (!address || !messages) return;
    const markLatest = () => {
      if (document.visibilityState !== 'visible') return;
      const latest = Math.max(0, ...messages.filter((m) => m.sender === peerAddress).map((m) => m.timestamp));
      if (latest && markSeen(address, peerAddress, latest)) {
        void queryClient.invalidateQueries({ queryKey: ['unread-count'] });
      }
    };
    markLatest();
    document.addEventListener('visibilitychange', markLatest);
    return () => document.removeEventListener('visibilitychange', markLatest);
  }, [messages, address, peerAddress, queryClient]);

  const attachFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAttachedFile(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if ((!text && !attachedFile) || sending || channel.status !== 'ready') return;

    setSending(true);
    setSendError(null);

    try {
      const body: MessageBody = {};
      if (text) body.t = text;
      if (attachedFile) {
        setUploading(true);
        body.f = await uploadFile(attachedFile);
      }
      const compact = await compactBody(body);
      setUploading(false);
      await sendMessage(compact, [text, attachedFile?.name].filter(Boolean).join('\n'));
      setInput('');
      setAttachedFile(null);
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
    } catch (err) {
      console.error('[ConversationPage] send failed:', err);
      setSendError(sendFailure(err));
    } finally {
      setUploading(false);
      setSending(false);
    }
  }, [input, attachedFile, sending, channel.status, sendMessage]);

  const retry = async (message: Outgoing) => {
    if (sending || channel.status !== 'ready') return;
    setSending(true);
    setSendError(null);
    try {
      await sendMessage(message.body, message.label);
      setOutgoing((all) => all.filter((m) => m.id !== message.id));
    } catch (err) {
      console.error('[ConversationPage] retry failed:', err);
      setSendError(sendFailure(err));
    } finally {
      setSending(false);
    }
  };

  if (!isConnected) {
    return (
      <div className="flex min-h-screen flex-col">
        <Nav />
        <ConnectGate message="Authenticate to open this conversation" />
      </div>
    );
  }

  const displayName = nameFor(peerAddress, peerProfile);

  const secure = channel.status === 'ready';

  return (
    <ChatShell activeId={peerAddress}>
      <div className="flex h-full flex-col">
        {/* Conversation header */}
        <header className="flex items-center gap-2 border-b-2 border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2.5 sm:gap-3 sm:px-5 sm:py-3">
          <button
            onClick={() => router.push('/dashboard')}
            aria-label="Back"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-sm text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--accent-text)] active:scale-95 sm:h-9 sm:w-9"
          >
            <ArrowLeft className="h-5 w-5" strokeWidth={2} />
          </button>
          <Avatar seed={peerAddress} size={36} online className="shrink-0 sm:h-10 sm:w-10" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <p className="truncate font-mono text-xs font-black tracking-tight text-[var(--text)] sm:text-sm">
                {displayName}
              </p>
              <button
                onClick={handleCopyAddress}
                aria-label="Copy peer address"
                className="shrink-0 text-[var(--text-faint)] transition-colors hover:text-[var(--accent-text)]"
              >
                {copiedAddress ? (
                  <Check className="h-3.5 w-3.5 text-[var(--accent-text)]" strokeWidth={2} />
                ) : (
                  <Copy className="h-3.5 w-3.5" strokeWidth={2} />
                )}
              </button>
            </div>
            <button
              onClick={() => setShowSafety((v) => !v)}
              aria-expanded={showSafety}
              title="View safety number"
              className={`flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider hover:underline ${
                secure ? 'text-[var(--accent-text)]' : 'text-[var(--amber-text)]'
              }`}
            >
              {channel.verified ? (
                <BadgeCheck className="h-3 w-3" strokeWidth={2} aria-hidden />
              ) : secure ? (
                <ShieldCheck className="h-3 w-3" strokeWidth={2} aria-hidden />
              ) : (
                <ShieldAlert className="h-3 w-3" strokeWidth={2} aria-hidden />
              )}
              {channel.status === 'loading'
                ? 'Checking keys…'
                : !secure
                  ? 'Not secured'
                  : channel.verified
                    ? 'Encrypted · verified'
                    : 'End-to-end encrypted'}
            </button>
          </div>
          <button
            onClick={() => { setShowSearch((s) => !s); setSearchQuery(''); }}
            aria-label="Search messages"
            title="Search messages"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-sm text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--accent-text)] active:scale-95 sm:h-9 sm:w-9"
          >
            <Search className="h-4 w-4" strokeWidth={2} />
          </button>
          <button
            onClick={() => {
              const lastIncoming = Math.max(
                0,
                ...(messages ?? []).filter((m) => m.sender === peerAddress).map((m) => m.timestamp),
              );
              if (address) hideChats(address, [{ peer: peerAddress, lastIncoming }]);
              router.push('/dashboard');
            }}
            aria-label="Close conversation"
            title="Close conversation"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-sm text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--danger-text)] active:scale-95 sm:h-9 sm:w-9"
          >
            <X className="h-5 w-5" strokeWidth={2} />
          </button>
        </header>

        {showSafety && (
          <SafetyPanel
            peerName={displayName}
            number={channel.safetyNumber}
            verified={channel.verified}
            onSetVerified={channel.setVerified}
          />
        )}

        {/* Message search bar */}
        {showSearch && (
          <div className="flex items-center gap-2 border-b-2 border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 sm:px-4">
            <Search className="h-4 w-4 shrink-0 text-[var(--text-faint)]" strokeWidth={2} />
            <input
              ref={searchRef}
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setSearchMatchIdx(0); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  stepMatch(e.shiftKey ? -1 : 1);
                }
              }}
              placeholder="Search this conversation…"
              aria-label="Search this conversation"
              className="min-w-0 flex-1 bg-transparent font-mono text-xs text-[var(--text)] outline-none placeholder-[var(--text-faint)] sm:text-sm"
              autoFocus
            />
            {searchQuery.trim() && (
              <span className="shrink-0 font-mono text-[10px] text-[var(--text-faint)]">
                {matchCount > 0 ? `${activeMatch + 1}/${matchCount}` : '0/0'}
              </span>
            )}
            {matchCount > 1 && (
              <>
                <button
                  aria-label="Previous match"
                  onClick={() => stepMatch(-1)}
                  className="flex h-8 w-8 items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent-text)]"
                >
                  <ChevronUp className="h-4 w-4" strokeWidth={2} />
                </button>
                <button
                  aria-label="Next match"
                  onClick={() => stepMatch(1)}
                  className="flex h-8 w-8 items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent-text)]"
                >
                  <ChevronDown className="h-4 w-4" strokeWidth={2} />
                </button>
              </>
            )}
          </div>
        )}

        {/* Messages area */}
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="flex flex-1 flex-col gap-1.5 overflow-y-auto bg-grid px-3 py-3 sm:gap-3 sm:px-6 sm:py-6"
          role="log"
          aria-live="polite"
          aria-label="Messages"
        >
          {isLoading && (
            <div className="flex items-center justify-center py-16">
              <Spinner />
            </div>
          )}
          {loadFailed && !messages && (
            <p className="py-16 text-center font-mono text-xs text-[var(--text-muted)]">
              Couldn&apos;t load messages from the network. Retrying…
            </p>
          )}
          {thread?.hasOlder && !searchQuery.trim() && (
            <button
              onClick={loadOlder}
              disabled={loadingOlder}
              className="mx-auto shrink-0 border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 font-mono text-xs text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-40"
            >
              {loadingOlder ? 'Loading…' : 'Load older messages'}
            </button>
          )}
          {!isLoading && messages?.length === 0 && outgoing.length === 0 && (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 sm:px-6">
              <Avatar seed={peerAddress} size={64} />
              <PeerProfile address={peerAddress} />
              <p className="font-mono text-xs text-[var(--text-muted)]">
                {thread?.hasOlder
                  ? 'No recent messages in this conversation'
                  : 'This conversation is empty — send the first message'}
              </p>
            </div>
          )}
          {displayMessages.length > 0 && (
            <div style={{ height: `${totalSize}px`, position: 'relative', flexShrink: 0 }}>
              {virtualizer.getVirtualItems().map((virtualItem) => {
                const msg = displayMessages[virtualItem.index];
                const isActiveMatch = searching && virtualItem.index === activeMatch;
                return (
                  <div
                    key={virtualItem.key}
                    ref={virtualizer.measureElement}
                    data-index={virtualItem.index}
                    className={`absolute left-0 w-full ${isActiveMatch ? 'ring-2 ring-[var(--accent)] ring-inset' : ''}`}
                    style={{ transform: `translateY(${virtualItem.start}px)` }}
                  >
                    <MessageBubble
                      message={msg}
                      isOwn={msg.sender === address}
                      index={virtualItem.index}
                    />
                  </div>
                );
              })}
            </div>
          )}
          {!searching &&
            outgoing.map((m) => (
              <div key={m.id} className="ml-auto max-w-[88%] shrink-0 sm:max-w-[75%]">
                <p className="border-2 border-dashed border-[var(--border-strong)] bg-black px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-[var(--accent-text)] opacity-80 sm:px-4 sm:text-sm">
                  {m.label.slice(0, 1_000)}
                </p>
                <p className="mt-1 flex justify-end gap-3 font-mono text-[10px] text-[var(--text-muted)]">
                  {m.failed ? (
                    <>
                      <span role="alert" className="text-[var(--danger-text)]">Not sent</span>
                      <button onClick={() => retry(m)} disabled={sending || !secure} className="underline disabled:opacity-40">
                        Try again
                      </button>
                      <button
                        onClick={() => setOutgoing((all) => all.filter((x) => x.id !== m.id))}
                        className="underline"
                      >
                        Discard
                      </button>
                    </>
                  ) : (
                    'Sending…'
                  )}
                </p>
              </div>
            ))}
        </div>

        {/* Error banner */}
        {sendError && (
          <div className="border-t-2 border-[var(--danger)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-[10px] text-[var(--danger-text)] sm:px-4 sm:text-xs">
            {sendError}
          </div>
        )}

        <ChannelNotice status={channel.status} onAccept={channel.accept} />

        {/* Composer area */}
        <div className="border-t-2 border-[var(--border-strong)] bg-[var(--bg-surface)] p-2 sm:p-4">
          {attachedFile && (
            <div className="mb-2 flex items-center gap-2 border-2 border-[var(--border)] bg-[var(--bg-inset)] p-2 sm:gap-3">
              {previewUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- local blob preview
                <img
                  src={previewUrl}
                  alt=""
                  className="h-12 w-12 shrink-0 border border-[var(--border)] bg-black object-cover sm:h-16 sm:w-16"
                />
              )}
              <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-[var(--text)] sm:text-xs">
                {attachedFile.name} ({(attachedFile.size / 1024).toFixed(1)} KB)
              </span>
              <button
                type="button"
                aria-label="Remove attachment"
                onClick={() => { setAttachedFile(null); if (fileInputRef.current) fileInputRef.current.value = ''; }}
                className="flex h-8 w-8 shrink-0 items-center justify-center text-[var(--text-faint)] hover:text-[var(--danger-text)]"
              >
                <X className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="flex gap-2 sm:gap-3"
          >
            <div className="relative min-w-0 flex-1">
              <textarea
                ref={textareaRef}
                autoFocus
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  autoResize();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder={secure ? 'Type an encrypted message…' : 'Sending is off until this chat can be encrypted'}
                aria-label="Message"
                // Read-only rather than disabled while sending, which would drop the focus.
                readOnly={sending}
                disabled={!secure}
                rows={1}
                className="brutal-input min-w-0 w-full resize-none bg-[var(--bg)] px-3 py-2.5 font-mono text-xs text-[var(--text)] placeholder-[var(--text-muted)] disabled:opacity-40 sm:px-4 sm:py-3 sm:text-sm"
              />
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={sending || !secure}
              aria-label="Attach file"
              className="brutal flex h-10 w-10 shrink-0 items-center justify-center bg-[var(--bg)] text-[var(--text-muted)] disabled:opacity-30 sm:h-auto sm:w-auto sm:px-3 sm:py-3"
            >
              <Paperclip className="h-4 w-4" strokeWidth={2} />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              onChange={attachFile}
              className="hidden"
              accept="image/*,application/pdf,.txt"
            />
            <button
              type="submit"
              disabled={sending || !secure || (!input.trim() && !attachedFile)}
              aria-label="Send"
              className="brutal-accent flex h-10 w-10 shrink-0 items-center justify-center gap-2 bg-black text-[var(--accent-text)] disabled:opacity-30 sm:h-auto sm:w-auto sm:px-5 sm:py-3"
            >
              {uploading ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
              ) : (
                <Send className="h-4 w-4" strokeWidth={2} aria-hidden />
              )}
              <span className="hidden font-mono text-xs font-bold uppercase tracking-widest sm:inline">
                {uploading ? 'Uploading…' : sending ? '…' : 'Send'}
              </span>
            </button>
          </form>
        </div>
      </div>
    </ChatShell>
  );
}

function sendFailure(err: unknown): string {
  return err instanceof Error &&
    /too large|upload|configured|key just changed|test XLM|busy|rejected/i.test(err.message)
    ? err.message
    : 'Transaction failed — check your wallet and try again';
}

function PeerProfile({ address }: { address: string }) {
  const { data: profile } = useProfile(address);
  return (
    <div className="text-center">
      <p className="font-mono text-sm font-black tracking-tight text-[var(--text)]">
        {nameFor(address, profile)}
      </p>
      <p className="mt-0.5 font-mono text-[10px] text-[var(--text-faint)]">{address}</p>
    </div>
  );
}
