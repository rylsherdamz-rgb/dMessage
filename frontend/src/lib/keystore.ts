'use client';

import {
  assertKeyPair,
  decryptBackup,
  encryptBackup,
  generateKeyPair,
  importPublicKey,
  type StoredKeyPair,
} from './crypto';

/**
 * Local key storage, scoped to the connected wallet address.
 *
 * - The keyring holds every keypair this device has used for an address, newest
 *   first. Retired keys are kept so older messages stay readable after rotation.
 * - Peer keys are pinned on first use. When a peer's published key changes, the
 *   user must acknowledge it before anything is encrypted to the new key.
 *
 * NOTE: localStorage is readable by any script running on this origin. The app
 * routes ship a CSP that blocks third-party scripts for this reason; see
 * SECURITY.md for the remaining limits.
 */
const ringKey = (address: string) => `dmessage:keys:v2:${address}`;
const peersKey = (address: string) => `dmessage:peers:v1:${address}`;

// Versions before per-address keys stored a single keypair per browser.
const LEGACY_PRIV = 'dmessage:privkey:jwk';
const LEGACY_PUB = 'dmessage:pubkey:spki';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/* ── Own keys ─────────────────────────────────────────────────────────────── */

export function getKeyring(address: string): StoredKeyPair[] {
  return read<StoredKeyPair[]>(ringKey(address), []);
}

export function hasLocalKey(address: string): boolean {
  return getKeyring(address).length > 0;
}

export function findKey(address: string, pub: string): StoredKeyPair | null {
  return getKeyring(address).find((k) => k.pub === pub) ?? null;
}

function addToRing(address: string, pairs: StoredKeyPair[]): void {
  const ring = getKeyring(address);
  const fresh = pairs.filter((p) => !ring.some((k) => k.pub === p.pub));
  if (fresh.length) localStorage.setItem(ringKey(address), JSON.stringify([...fresh, ...ring]));
}

/** Generates a keypair and makes it the newest key for `address`. */
export async function createAndStoreKeyPair(address: string): Promise<StoredKeyPair> {
  const pair = await generateKeyPair();
  addToRing(address, [pair]);
  return pair;
}

/**
 * Moves the old browser-wide keypair into `address`'s keyring, but only if it is
 * the key that address actually published. This stops a second wallet in the same
 * browser from inheriting the first one's key (which would link them publicly).
 */
export function adoptLegacyKey(address: string, publishedPub: string): void {
  try {
    if (localStorage.getItem(LEGACY_PUB) !== publishedPub) return;
    const jwk = localStorage.getItem(LEGACY_PRIV);
    if (jwk) addToRing(address, [{ pub: publishedPub, jwk: JSON.parse(jwk) as JsonWebKey }]);
  } catch {
    /* storage unavailable or malformed */
  }
}

/* ── Peer keys (trust on first use) ───────────────────────────────────────── */

export interface PeerRecord {
  /** Every key seen for this peer, newest first. */
  keys: string[];
  /** The key the user has accepted for sending. */
  accepted: string;
  /** Set when the user compared safety numbers for this exact key. */
  verified?: string;
}

function getPeers(me: string): Record<string, PeerRecord> {
  return read<Record<string, PeerRecord>>(peersKey(me), {});
}

export function getPeer(me: string, peer: string): PeerRecord | null {
  return getPeers(me)[peer] ?? null;
}

function putPeer(me: string, peer: string, record: PeerRecord): PeerRecord {
  localStorage.setItem(peersKey(me), JSON.stringify({ ...getPeers(me), [peer]: record }));
  return record;
}

/** Records the peer's currently published key; pins it if it is the first seen. */
export function observePeerKey(me: string, peer: string, pub: string): PeerRecord {
  const existing = getPeer(me, peer);
  if (!existing) return putPeer(me, peer, { keys: [pub], accepted: pub });
  if (existing.keys[0] === pub) return existing;
  return putPeer(me, peer, {
    ...existing,
    keys: [pub, ...existing.keys.filter((k) => k !== pub)],
  });
}

export function acceptPeerKey(me: string, peer: string, pub: string): void {
  const rec = getPeer(me, peer);
  if (rec) putPeer(me, peer, { ...rec, accepted: pub, verified: undefined });
}

export function setPeerVerified(me: string, peer: string, pub: string, verified: boolean): void {
  const rec = getPeer(me, peer);
  if (rec) putPeer(me, peer, { ...rec, verified: verified ? pub : undefined });
}

/* ── Backup ───────────────────────────────────────────────────────────────── */

interface BackupData {
  address: string;
  keys: StoredKeyPair[];
  peers: Record<string, PeerRecord>;
}

export function exportKeys(address: string, passphrase: string): Promise<string> {
  const data: BackupData = { address, keys: getKeyring(address), peers: getPeers(address) };
  return encryptBackup(data, passphrase);
}

/** Restores a backup into this device's keyring. Returns the number of keys in it. */
export async function importKeys(
  address: string,
  file: string,
  passphrase: string,
): Promise<number> {
  const data = (await decryptBackup(file, passphrase)) as Partial<BackupData> | null;
  if (data?.address !== address) {
    throw new Error('This backup belongs to a different wallet address');
  }
  const keys = Array.isArray(data.keys) ? data.keys : [];
  if (keys.length === 0) throw new Error('Backup contains no keys');
  await Promise.all(keys.map(assertKeyPair));
  addToRing(address, keys);

  // Local pins win: a restored file must not silently change who we trust.
  const local = getPeers(address);
  const merged = { ...local };
  for (const [peer, rec] of Object.entries(data.peers ?? {})) {
    const pubs = (Array.isArray(rec?.keys) ? rec.keys : []).filter((k) => typeof k === 'string');
    if (!pubs.length || !pubs.includes(rec.accepted)) continue;
    await Promise.all(pubs.map(importPublicKey));
    merged[peer] = local[peer]
      ? { ...local[peer], keys: Array.from(new Set([...local[peer].keys, ...pubs])) }
      : { keys: pubs, accepted: rec.accepted, verified: rec.verified };
  }
  localStorage.setItem(peersKey(address), JSON.stringify(merged));
  return keys.length;
}
