/**
 * Chats this device started or closed, per wallet. The contracts have no archive or
 * delete, so closing a chat is local and reversible.
 */
export interface Chats {
  /** Peer to the time (unix seconds) the chat was started or last written to here. */
  started: Record<string, number>;
  /** Peer to the time of their newest message when the chat was closed. */
  hidden: Record<string, number>;
}

const key = (me: string) => `dmessage:chats:v1:${me}`;
/** Older versions kept one list of closed peers for every wallet in the browser. */
const LEGACY_HIDDEN = 'dmessage:hidden-peers';

const EMPTY: Chats = { started: {}, hidden: {} };
const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; chats: Chats }>();

function parse(raw: string | null): Chats {
  try {
    if (raw) return { ...EMPTY, ...(JSON.parse(raw) as Partial<Chats>) };
    const legacy = JSON.parse(localStorage.getItem(LEGACY_HIDDEN) ?? '[]') as string[];
    const forever = Number.MAX_SAFE_INTEGER;
    return { started: {}, hidden: Object.fromEntries(legacy.map((p) => [p, forever])) };
  } catch {
    return EMPTY;
  }
}

/** Returns the same object until something changes, as `useSyncExternalStore` needs. */
export function getChats(me: string | null): Chats {
  if (!me) return EMPTY;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key(me));
  } catch {
    /* storage unavailable */
  }
  const hit = cache.get(me);
  if (hit && hit.raw === raw) return hit.chats;
  const chats = parse(raw);
  cache.set(me, { raw, chats });
  return chats;
}

export const noChats = () => EMPTY;

export function subscribeChats(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener('storage', onChange); // other tabs
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onChange);
  };
}

function update(me: string, change: (c: Chats) => Chats) {
  try {
    localStorage.setItem(key(me), JSON.stringify(change(getChats(me))));
  } catch {
    /* storage unavailable: the change is not kept */
  }
  listeners.forEach((l) => l());
}

const without = (map: Record<string, number>, peer: string) =>
  Object.fromEntries(Object.entries(map).filter(([p]) => p !== peer));

/** Lists a chat, and brings it back if it was closed. */
export function openChat(me: string, peer: string): void {
  update(me, (c) => ({
    started: { ...c.started, [peer]: Math.floor(Date.now() / 1000) },
    hidden: without(c.hidden, peer),
  }));
}

export function restoreChat(me: string, peer: string): void {
  update(me, (c) => ({ ...c, hidden: without(c.hidden, peer) }));
}

/** Closes chats. Each stays closed until a message newer than `lastIncoming` arrives. */
export function hideChats(me: string, chats: { peer: string; lastIncoming: number }[]): void {
  update(me, (c) => ({
    ...c,
    hidden: { ...c.hidden, ...Object.fromEntries(chats.map((h) => [h.peer, h.lastIncoming])) },
  }));
}

export const isHidden = (c: Chats, peer: string, lastIncoming: number): boolean =>
  peer in c.hidden && lastIncoming <= c.hidden[peer];
