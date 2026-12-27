'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useWallet } from '@/components/wallet/WalletProvider';
import { useProfile } from '@/hooks/useProfile';
import { CONTRACT_IDS } from '@/lib/stellar';
import { isEnvelope, openMessage, toB64, type MessageBody } from '@/lib/crypto';
import { fetchInbox, INBOX_PAGES, type InboxMessage } from '@/lib/inbox';
import { getKeyring, getPeer } from '@/lib/keystore';

export interface MessageData {
  sender: string;
  timestamp: number;
  read: boolean;
  /**
   * - `sealed`: decrypted and authenticated; see `body`.
   * - `locked`: encrypted, but this device has no key that opens it.
   * - `plain`: written unencrypted by an old version; publicly readable.
   */
  state: 'sealed' | 'locked' | 'plain';
  /** Searchable text. */
  content: string;
  body?: MessageBody;
}

export const THREAD_KEY = 'messages-thread';

// Envelopes are immutable, so each one only needs to be opened once.
const opened = new Map<string, MessageBody>();

async function toMessage(
  m: InboxMessage,
  me: string,
  recipient: string,
  peerPubs: string[],
): Promise<MessageData> {
  const base = { sender: m.sender, timestamp: m.timestamp, read: m.read };
  if (!isEnvelope(m.content)) {
    return { ...base, state: 'plain', content: new TextDecoder().decode(m.content) };
  }
  const cacheKey = `${me}|${m.sender}|${recipient}|${toB64(m.content)}`;
  try {
    let body = opened.get(cacheKey);
    if (!body) {
      body = await openMessage({
        envelope: m.content,
        sender: m.sender,
        recipient,
        me,
        myKeys: getKeyring(me),
        peerPubs,
      });
      opened.set(cacheKey, body);
    }
    return { ...base, state: 'sealed', content: body.t ?? body.f?.n ?? '', body };
  } catch {
    return { ...base, state: 'locked', content: '' };
  }
}

export interface Thread {
  messages: MessageData[];
  /** Either inbox has older messages that were not read. */
  hasOlder: boolean;
}

export function useMessages(peerAddress: string, maxPages = INBOX_PAGES) {
  const { address } = useWallet();
  const client = useQueryClient();
  const { data: profile, isPending } = useProfile(peerAddress);
  const peerPub = profile?.encryptionPubkey ?? null;

  return useQuery<Thread>({
    queryKey: [THREAD_KEY, CONTRACT_IDS.messages, address, peerAddress, peerPub, maxPages],
    enabled: !!address && !!CONTRACT_IDS.messages && !isPending,
    queryFn: async () => {
      if (!address) return { messages: [], hasOlder: false };
      const [mine, theirs] = await Promise.all([
        fetchInbox(client, address, address, maxPages),
        fetchInbox(client, peerAddress, address, maxPages),
      ]);
      const peerPubs = Array.from(
        new Set([...(peerPub ? [peerPub] : []), ...(getPeer(address, peerAddress)?.keys ?? [])]),
      );
      const messages = await Promise.all([
        ...mine.messages
          .filter((m) => m.sender === peerAddress)
          .map((m) => toMessage(m, address, address, peerPubs)),
        // A note-to-self already appears in the first list.
        ...theirs.messages
          .filter((m) => m.sender === address && peerAddress !== address)
          .map((m) => toMessage(m, address, peerAddress, peerPubs)),
      ]);
      return {
        messages: messages.sort((a, b) => a.timestamp - b.timestamp),
        hasOlder: mine.hasOlder || theirs.hasOlder,
      };
    },
    // Keep this thread on screen while older pages or a new key load.
    placeholderData: (prev, query) =>
      query?.queryKey[2] === address && query?.queryKey[3] === peerAddress ? prev : undefined,
    staleTime: 5_000,
    refetchInterval: 6_000,
  });
}
