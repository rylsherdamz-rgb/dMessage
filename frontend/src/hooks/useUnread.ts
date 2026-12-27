'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useWallet } from '@/components/wallet/WalletProvider';
import { CONTRACT_IDS } from '@/lib/stellar';
import { countUnread, fetchInbox } from '@/lib/inbox';

/** Unread messages from `peerAddress`, or from everyone when omitted. */
export function useUnreadCount(peerAddress?: string) {
  const { address } = useWallet();
  const client = useQueryClient();

  return useQuery<number>({
    queryKey: ['unread-count', address, peerAddress ?? null],
    enabled: !!address && !!CONTRACT_IDS.messages,
    queryFn: async () => {
      if (!address) return 0;
      const { messages } = await fetchInbox(client, address, address);
      return countUnread(address, messages, peerAddress);
    },
    staleTime: 5_000,
    refetchInterval: 6_000,
  });
}
