'use client';

import type { QueryClient } from '@tanstack/react-query';
import { CONTRACT_IDS } from './stellar';
import { arg, readContract } from './soroban';

export interface InboxMessage {
  sender: string;
  content: Uint8Array;
  timestamp: number;
  read: boolean;
}

interface RawInboxMessage {
  sender: string;
  content: Uint8Array;
  timestamp: bigint | number;
  read: boolean;
}

const PAGE_SIZE = 50;
const MAX_PAGES = 4;

/**
 * Reads the newest messages of an inbox. The contract pages oldest-first, so
 * reading page 0 only would hide everything after the first page forever.
 */
async function readInbox(owner: string, source: string): Promise<InboxMessage[]> {
  const total =
    (await readContract<number>(
      CONTRACT_IDS.messages,
      'my_message_count',
      [arg.address(owner)],
      source,
    )) ?? 0;
  if (total === 0) return [];

  const last = Math.floor((total - 1) / PAGE_SIZE);
  const first = Math.max(0, last - MAX_PAGES + 1);
  const pages = await Promise.all(
    Array.from({ length: last - first + 1 }, (_, i) =>
      readContract<RawInboxMessage[]>(
        CONTRACT_IDS.messages,
        'get_messages',
        [arg.address(owner), arg.u32(first + i), arg.u32(PAGE_SIZE)],
        source,
      ),
    ),
  );
  return pages.flatMap((page) =>
    (page ?? []).map((m) => ({
      sender: m.sender,
      content: new Uint8Array(m.content),
      timestamp: Number(m.timestamp),
      read: m.read,
    })),
  );
}

/** Shared, briefly cached inbox read so the thread, badges and title don't each poll. */
export function fetchInbox(client: QueryClient, owner: string, source: string) {
  return client.fetchQuery({
    queryKey: ['inbox', CONTRACT_IDS.messages, owner],
    queryFn: () => readInbox(owner, source),
    staleTime: 4_000,
  });
}

/* ── Local "seen" markers ─────────────────────────────────────────────────────
   Marking messages read on-chain costs a wallet prompt and publishes when you
   read them, so unread badges are cleared locally instead. */

const seenKey = (me: string) => `dmessage:seen:v1:${me}`;

function getSeen(me: string): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(seenKey(me)) ?? '{}');
  } catch {
    return {};
  }
}

export function markSeen(me: string, peer: string, timestamp: number): boolean {
  const seen = getSeen(me);
  if ((seen[peer] ?? 0) >= timestamp) return false;
  try {
    localStorage.setItem(seenKey(me), JSON.stringify({ ...seen, [peer]: timestamp }));
  } catch {
    return false;
  }
  return true;
}

export function countUnread(me: string, inbox: InboxMessage[], peer?: string): number {
  const seen = getSeen(me);
  return inbox.filter(
    (m) =>
      m.sender !== me &&
      (!peer || m.sender === peer) &&
      !m.read &&
      m.timestamp > (seen[m.sender] ?? 0),
  ).length;
}
