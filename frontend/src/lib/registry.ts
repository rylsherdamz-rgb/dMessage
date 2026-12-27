'use client';

import { CONTRACT_IDS } from './stellar';
import { arg, readContract } from './soroban';
import { toB64, fromB64, isUsableKey } from './crypto';
import { writeMaybeSponsored, type AuthEntrySigner } from './gasless';
import { adoptLegacyKey, createAndStoreKeyPair, getKeyring } from './keystore';

export interface UserProfile {
  username: string;
  /** base64 SPKI. */
  encryptionPubkey: string;
  metadataIpfs: Uint8Array;
  /** base64 SPKI of the key before the last rotation, as published by its owner. */
  previousPubkey: string | null;
  createdAt: number;
  updatedAt: number;
}

interface RawProfile {
  username: string;
  encryption_pubkey: Uint8Array | number[];
  metadata_ipfs: Uint8Array | number[];
  created_at: bigint | number;
  updated_at: bigint | number;
}

/** Returns `null` when the address has never registered; throws if the read fails. */
export async function readProfile(address: string): Promise<UserProfile | null> {
  const raw = await readContract<RawProfile>(
    CONTRACT_IDS.userRegistry,
    'get_user',
    [arg.address(address)],
    address,
  );
  if (!raw) return null;
  const metadataIpfs = new Uint8Array(raw.metadata_ipfs);
  const previous = toB64(metadataIpfs);
  return {
    username: raw.username,
    encryptionPubkey: toB64(new Uint8Array(raw.encryption_pubkey)),
    metadataIpfs,
    previousPubkey: (await isUsableKey(previous)) ? previous : null,
    createdAt: Number(raw.created_at),
    updatedAt: Number(raw.updated_at),
  };
}

/**
 * Name to show for an address. Usernames that break today's rules are not shown:
 * the contract accepts any text, including look-alikes of somebody else's name.
 */
export function displayName(address: string, profile?: Pick<UserProfile, 'username'> | null) {
  return profile && validateUsername(profile.username).ok
    ? `@${profile.username}`
    : `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export interface UsernameValidation {
  ok: boolean;
  reason?: string;
}

/**
 * Validates a desired username/handle.
 *
 * Rules (so users pick a real handle, not just digits):
 *  - 3–20 characters
 *  - lowercase letters, digits, underscore only
 *  - must contain at least one letter (rejects all-numeric handles)
 *  - cannot start or end with underscore
 */
export function validateUsername(raw: string): UsernameValidation {
  const name = raw.trim();
  if (name.length < 3) return { ok: false, reason: 'Too short (min 3)' };
  if (name.length > 20) return { ok: false, reason: 'Too long (max 20)' };
  if (!/^[a-z0-9_]+$/.test(name))
    return { ok: false, reason: 'Use a–z, 0–9, _ only (lowercase)' };
  if (/^_|_$/.test(name))
    return { ok: false, reason: 'Cannot start or end with _' };
  if (!/[a-z]/.test(name))
    return { ok: false, reason: 'Must include a letter — not just numbers' };
  return { ok: true };
}

/**
 * Registers (or updates) the connected user's profile on the UserRegistry
 * contract: publishes the chosen username and an encryption public key. Pass
 * `rotateKey` to generate and publish a new key in the same transaction.
 *
 * Uses the gasless / fee-sponsored path when a relayer is configured (the
 * sponsor pays the fee and the user signs only their Soroban auth entry), and
 * transparently falls back to a self-paid transaction otherwise.
 */
export async function registerUser(
  address: string,
  username: string,
  signTransaction: (xdr: string) => Promise<string>,
  signAuthEntry: AuthEntrySigner,
  { rotateKey = false }: { rotateKey?: boolean } = {},
) {
  if (!CONTRACT_IDS.userRegistry) {
    throw new Error('UserRegistry contract id is not configured');
  }

  const current = await readProfile(address);
  if (current) adoptLegacyKey(address, current.encryptionPubkey);

  // The published key only ever changes on an explicit rotation. That includes a
  // rename from a device that doesn't hold it: replacing it there would cut off
  // the user's other device and trigger key warnings for every contact.
  const pub =
    current && !rotateKey
      ? current.encryptionPubkey
      : ((rotateKey ? undefined : getKeyring(address)[0]) ?? (await createAndStoreKeyPair(address)))
          .pub;

  // Contacts who were away during a rotation need the old public key to open what
  // was sent before it. The contract has one spare field of up to 128 bytes.
  const metadata =
    current && pub !== current.encryptionPubkey
      ? fromB64(current.encryptionPubkey)
      : (current?.metadataIpfs ?? new Uint8Array());

  return writeMaybeSponsored(
    CONTRACT_IDS.userRegistry,
    'register_user',
    [
      arg.address(address),
      arg.string(username),
      arg.bytes(fromB64(pub)),
      arg.bytes(metadata.length <= 128 ? metadata : new Uint8Array()),
    ],
    address,
    signTransaction,
    signAuthEntry,
  );
}
