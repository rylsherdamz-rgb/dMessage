'use client';

import { queryOptions, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useWallet } from '@/components/wallet/WalletProvider';
import { useProfile } from '@/hooks/useProfile';
import { CONTRACT_IDS } from '@/lib/stellar';
import { isEnvelope, openMessage, toB64, type BlobRef, type MessageBody } from '@/lib/crypto';
import { fetchInbox, INBOX_PAGES, type InboxMessage } from '@/lib/inbox';
import { resolveBody } from '@/lib/ipfs';
import { getKeyring, getPeer, trustedKeys } from '@/lib/keystore';

export interface MessageData {
  /** Inbox and position in it: stable while older messages load. */
  id: string;
  sender: string;
  timestamp: number;
  read: boolean;
  /**
   * - `sealed`: decrypted and authenticated; see `body`.
   * - `locked`: encrypted, but this device has no key that opens it.
   * - `plain`: written unencrypted by an old version; publicly readable.
   */
  state: 'sealed' | 'locked' | 'plain';
  /** Written with a key of theirs that the user never accepted. */
  unconfirmed?: boolean;
  /** Searchable text. */
  content: string;
  body?: MessageBody;
}

export const THREAD_KEY = 'messages-thread';

// Envelopes are immutable, so each one only needs to be opened once.
const opened = new Map<string, { body: MessageBody; peerPub: string }>();

/** The full body of a long message, which lives on IPFS behind an encrypted pointer. */
export const bodyQuery = (ref: BlobRef | undefined) =>
  queryOptions({
    queryKey: ['message-body', ref?.c, ref?.k],
    enabled: !!ref,
    queryFn: () => resolveBody(ref!),
    staleTime: Infinity,
  });

async function toMessage(
  client: QueryClient,
  m: InboxMessage,
  me: string,
  recipient: string,
  peerPubs: string[],
  trusted: string[] | null,
): Promise<MessageData> {
  const base = { id: `${recipient}:${m.index}`, sender: m.sender, timestamp: m.timestamp, read: m.read };
  if (!isEnvelope(m.content)) {
    return { ...base, state: 'plain', content: new TextDecoder().decode(m.content) };
  }
  const cacheKey = `${me}|${m.sender}|${recipient}|${toB64(m.content)}`;
  try {
    let result = opened.get(cacheKey);
    if (!result) {
      result = await openMessage({
        envelope: m.content,
        sender: m.sender,
        recipient,
        me,
        myKeys: getKeyring(me),
        peerPubs,
      });
      opened.set(cacheKey, result);
    }
    const { body, peerPub } = result;
    const full = (body.p && client.getQueryData(bodyQuery(body.p).queryKey)) || body;
    return {
      ...base,
      state: 'sealed',
      unconfirmed: m.sender !== me && !!trusted && !trusted.includes(peerPub),
      content: [full.t, full.f?.n].filter(Boolean).join(' '),
      body,
    };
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
  const previousPub = profile?.previousPubkey ?? null;

  return useQuery<Thread>({
    queryKey: [THREAD_KEY, CONTRACT_IDS.messages, address, peerAddress, peerPub, maxPages],
    enabled: !!address && !!CONTRACT_IDS.messages && !isPending,
    queryFn: async () => {
      if (!address) return { messages: [], hasOlder: false };
      const [mine, theirs] = await Promise.all([
        fetchInbox(client, address, address, maxPages),
        fetchInbox(client, peerAddress, address, maxPages),
      ]);
      const record = getPeer(address, peerAddress);
      const published = [peerPub, previousPub].filter((k) => !!k) as string[];
      const peerPubs = Array.from(new Set([...published, ...(record?.keys ?? [])]));
      const trusted = record && trustedKeys(record);
      const messages = await Promise.all([
        ...mine.messages
          .filter((m) => m.sender === peerAddress)
          .map((m) => toMessage(client, m, address, address, peerPubs, trusted)),
        // A note-to-self already appears in the first list.
        ...theirs.messages
          .filter((m) => m.sender === address && peerAddress !== address)
          .map((m) => toMessage(client, m, address, peerAddress, peerPubs, trusted)),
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
