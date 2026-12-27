'use client';

import { useQuery } from '@tanstack/react-query';
import { CONTRACT_IDS } from '@/lib/stellar';
import { readProfile } from '@/lib/registry';

export const profileKey = (address?: string | null) =>
  ['profile', CONTRACT_IDS.userRegistry, address] as const;

/**
 * Reads a user's on-chain profile from the UserRegistry contract.
 * `data` is `null` when the address has never registered; a failed read is an
 * error, never `null`, so callers can't mistake an outage for "no key".
 */
export function useProfile(address?: string | null, { poll = false } = {}) {
  return useQuery({
    queryKey: profileKey(address),
    enabled: !!address && !!CONTRACT_IDS.userRegistry,
    queryFn: () => readProfile(address as string),
    staleTime: 30_000,
    refetchInterval: poll ? 15_000 : false,
  });
}
