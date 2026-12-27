'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useWallet } from '@/components/wallet/WalletProvider';
import { getChats, isHidden, noChats, subscribeChats } from '@/lib/chats';
import { fetchInbox } from '@/lib/inbox';
import { CONTRACT_IDS } from '@/lib/stellar';
import { readContract, arg } from '@/lib/soroban';

export interface Conversation {
  peerAddress: string;
  /** Unix seconds of the latest known activity. */
  lastUpdated: number;
  /** Time of their newest message, or 0. */
  lastIncoming: number;
  /** Started on this device, or they have written. */
  active: boolean;
  hidden: boolean;
}

interface RawConversationRef {
  peer_address: string;
  last_updated: bigint | number;
}

const REFRESH_MS = 15_000;

/**
 * Every known conversation, newest first.
 *
 * The on-chain list alone can't be relied on: anyone can add entries to it, up to
 * its size limit. Chats started here and people who wrote are therefore merged in,
 * and entries that exist only on-chain are marked as not `active`.
 */
export function useConversations() {
  const { address } = useWallet();
  const client = useQueryClient();
  const chats = useSyncExternalStore(subscribeChats, () => getChats(address), noChats);

  const onChain = useQuery({
    queryKey: ['conversations', CONTRACT_IDS.socialGraph, address],
    enabled: !!address && !!CONTRACT_IDS.socialGraph,
    queryFn: async () =>
      (await readContract<RawConversationRef[]>(
        CONTRACT_IDS.socialGraph,
        'get_user_conversations',
        [arg.address(address!)],
        address!,
      )) ?? [],
    refetchInterval: REFRESH_MS,
  });

  const senders = useQuery({
    queryKey: ['inbox-senders', CONTRACT_IDS.messages, address],
    enabled: !!address && !!CONTRACT_IDS.messages,
    queryFn: async () => {
      const latest: Record<string, number> = {};
      const { messages } = await fetchInbox(client, address!, address!);
      for (const m of messages) latest[m.sender] = Math.max(latest[m.sender] ?? 0, m.timestamp);
      return latest;
    },
    refetchInterval: REFRESH_MS,
  });

  const conversations = useMemo(() => {
    const incoming = senders.data ?? {};
    const updated = new Map<string, number>();
    const add = (peer: string, at: number) =>
      updated.set(peer, Math.max(updated.get(peer) ?? 0, at));
    for (const c of onChain.data ?? []) add(c.peer_address, Number(c.last_updated));
    for (const source of [incoming, chats.started]) {
      for (const [peer, at] of Object.entries(source)) add(peer, at);
    }
    // A closed chat stays in the archive even if it can't be read right now.
    for (const peer of Object.keys(chats.hidden)) add(peer, 0);

    return Array.from(updated, ([peerAddress, lastUpdated]): Conversation => {
      const lastIncoming = incoming[peerAddress] ?? 0;
      return {
        peerAddress,
        lastUpdated,
        lastIncoming,
        active: peerAddress in incoming || peerAddress in chats.started,
        hidden: isHidden(chats, peerAddress, lastIncoming),
      };
    }).sort((a, b) => b.lastUpdated - a.lastUpdated);
  }, [onChain.data, senders.data, chats]);

  return {
    conversations,
    /** Still waiting for the first answer. */
    isLoading: onChain.isLoading || senders.isLoading,
    /** Part of the list could not be read, so it may be incomplete. */
    isIncomplete:
      (onChain.isError && !onChain.data) || (senders.isError && !senders.data),
  };
}
