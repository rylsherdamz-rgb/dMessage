'use client';

import { useQuery } from '@tanstack/react-query';
import { CONTRACT_IDS } from '@/lib/stellar';
import { readProfile } from '@/lib/registry';

/**
 * Reads a user's on-chain profile from the UserRegistry contract.
 * `data` is `null` when the address has never registered; a failed read is an
 * error, never `null`, so callers can't mistake an outage for "no key".
 */
export function useProfile(address?: string | null) {
  return useQuery({
    queryKey: ['profile', CONTRACT_IDS.userRegistry, address],
    enabled: !!address && !!CONTRACT_IDS.userRegistry,
    queryFn: () => readProfile(address as string),
    staleTime: 30_000,
  });
}
