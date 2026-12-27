/**
 * dMessage end-to-end encryption.
 *
 * Primitives (all Web Crypto): static ECDH P-256 -> HKDF-SHA-256 -> AES-256-GCM.
 *
 * Every byte string that reaches the chain or IPFS is produced by `sealMessage`
 * or `sealBlob`. This module is self-contained on purpose so it can be unit
 * tested directly under Node (`npm run test:unit`).
 *
 * On-chain envelope (max 256 bytes, enforced by MessageContract):
 *
 *   magic 0xD3 0x01 | senderKeyId (4) | recipientKeyId (4) | iv (12) | ct + tag (16)
 *
 * `0xD3 0x01` is not valid UTF-8, so an envelope can never be confused with the
 * plaintext messages written by versions that predate encryption. The header and
 * both addresses are authenticated as AAD, so an envelope cannot be replayed into
 * another conversation or reflected back at its sender.
 *
 * Known limits (documented in SECURITY.md): keys are static, so there is no
 * forward secrecy; and sender, recipient and timing are public on-chain.
 */

const MAGIC = Uint8Array.of(0xd3, 0x01);
const KEY_ID_LEN = 4;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + KEY_ID_LEN * 2;
const PAD_BLOCK = 32;

/** Limit enforced by MessageContract (`MAX_CONTENT_LEN`). */
export const MAX_ONCHAIN_BYTES = 256;
const MAX_PADDED = MAX_ONCHAIN_BYTES - HEADER_LEN - IV_LEN - TAG_LEN;

const TYPE_TEXT = 0;
const TYPE_JSON = 1;

/** An encrypted blob on IPFS, plus the one-time key that opens it. */
export interface BlobRef {
  /** IPFS CID of the ciphertext. */
  c: string;
  /** base64 AES-256 key, unique to this blob. */
  k: string;
}

export interface FileRef extends BlobRef {
  /** Original filename. */
  n: string;
  /** Plaintext size in bytes. */
  s: number;
}

/** Decrypted message body. */
export interface MessageBody {
  /** Text. */
  t?: string;
  /** Encrypted attachment. */
  f?: FileRef;
  /** Body was too large for the chain; the real body is this encrypted blob. */
  p?: BlobRef;
}

type Bytes = Uint8Array<ArrayBuffer>;

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const utf8 = (s: string): Bytes => Uint8Array.from(new TextEncoder().encode(s));
const random = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n));

export function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

export function fromB64(b64: string): Bytes {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/* ── Keys ─────────────────────────────────────────────────────────────────── */

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;

export interface StoredKeyPair {
  /** Public key, base64 SPKI: the exact bytes published in UserRegistry. */
  pub: string;
  jwk: JsonWebKey;
}

export async function generateKeyPair(): Promise<StoredKeyPair> {
  const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const [spki, jwk] = await Promise.all([
    crypto.subtle.exportKey('spki', pair.publicKey),
    crypto.subtle.exportKey('jwk', pair.privateKey),
  ]);
  return { pub: toB64(new Uint8Array(spki)), jwk };
}

function importPrivate(jwk: JsonWebKey): Promise<CryptoKey> {
  // Keys written by older versions carry key_ops: ['deriveKey'], which makes
  // importKey reject any other usage. Import only the key material.
  const { kty, crv, x, y, d } = jwk;
  return crypto.subtle.importKey('jwk', { kty, crv, x, y, d }, ECDH, false, ['deriveBits']);
}

export function importPublicKey(b64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('spki', fromB64(b64), ECDH, true, []);
}

/** Whether `b64` is a public key that messages can be encrypted to. */
export async function isUsableKey(b64: unknown): Promise<boolean> {
  try {
    await importPublicKey(b64 as string);
    return true;
  } catch {
    return false;
  }
}

/** Throws unless `pair` is a matching P-256 keypair (guards backup import). */
export async function assertKeyPair(pair: StoredKeyPair): Promise<void> {
  await importPrivate(pair.jwk);
  const pub = (await crypto.subtle.exportKey('jwk', await importPublicKey(pair.pub))) as JsonWebKey;
  if (pub.x !== pair.jwk.x || pub.y !== pair.jwk.y) throw new Error('Keypair mismatch');
}

async function keyId(pubB64: string): Promise<Uint8Array> {
  const hash = await crypto.subtle.digest('SHA-256', fromB64(pubB64));
  return new Uint8Array(hash).slice(0, KEY_ID_LEN);
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** Symmetric per-conversation key; both parties derive the same value. */
async function conversationKey(
  mine: StoredKeyPair,
  theirPub: string,
  addrA: string,
  addrB: string,
): Promise<CryptoKey> {
  const secret = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: await importPublicKey(theirPub) },
    await importPrivate(mine.jwk),
    256,
  );
  const hkdf = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(32),
      info: utf8(`dMessage/v1|${[addrA, addrB].sort().join('|')}`),
    },
    hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/* ── Messages ─────────────────────────────────────────────────────────────── */

/** type | data | 0x80 | 0x00… — hides the exact length in 32-byte steps. */
function pad(type: number, data: Uint8Array): Bytes {
  const len = data.length + 2;
  const padded = Math.min(Math.ceil(len / PAD_BLOCK) * PAD_BLOCK, Math.max(MAX_PADDED, len));
  const out = new Uint8Array(padded);
  out[0] = type;
  out.set(data, 1);
  out[data.length + 1] = 0x80;
  return out;
}

function unpad(bytes: Uint8Array): { type: number; data: Uint8Array } {
  let end = bytes.length - 1;
  while (end > 0 && bytes[end] === 0) end--;
  if (end < 1 || bytes[end] !== 0x80) throw new Error('Bad padding');
  return { type: bytes[0], data: bytes.slice(1, end) };
}

function encodeBody(body: MessageBody): Bytes {
  if (body.t !== undefined && !body.f && !body.p) return pad(TYPE_TEXT, utf8(body.t));
  return pad(TYPE_JSON, utf8(JSON.stringify(body)));
}

/** Whether the body can be stored on-chain directly, without an IPFS pointer. */
export function fitsOnChain(body: MessageBody): boolean {
  return encodeBody(body).length <= MAX_PADDED;
}

const isBlobRef = (v: unknown): v is BlobRef =>
  !!v &&
  typeof v === 'object' &&
  isCid((v as BlobRef).c) &&
  typeof (v as BlobRef).k === 'string';

/** Validates attacker-controlled JSON (a peer chooses these values). */
export function parseBody(json: string): MessageBody {
  const raw = JSON.parse(json) as Record<string, unknown>;
  const body: MessageBody = {};
  if (typeof raw.t === 'string') body.t = raw.t;
  if (isBlobRef(raw.p)) body.p = { c: raw.p.c, k: raw.p.k };
  if (isBlobRef(raw.f)) {
    const f = raw.f as Partial<FileRef> & BlobRef;
    body.f = {
      c: f.c,
      k: f.k,
      n: typeof f.n === 'string' ? f.n.slice(0, 200) : 'file',
      s: typeof f.s === 'number' && f.s >= 0 ? f.s : 0,
    };
  }
  return body;
}

export function isCid(v: unknown): v is string {
  return typeof v === 'string' && /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{58,110})$/.test(v);
}

export function isEnvelope(bytes: Uint8Array): boolean {
  return (
    bytes.length >= HEADER_LEN + IV_LEN + TAG_LEN &&
    bytes[0] === MAGIC[0] &&
    bytes[1] === MAGIC[1]
  );
}

const messageAad = (header: Uint8Array, sender: string, recipient: string) =>
  concat(header, utf8(`${sender}|${recipient}`));

export async function sealMessage(opts: {
  body: MessageBody;
  sender: string;
  recipient: string;
  senderKey: StoredKeyPair;
  recipientPub: string;
}): Promise<Uint8Array> {
  const { body, sender, recipient, senderKey, recipientPub } = opts;
  const plain = encodeBody(body);
  if (plain.length > MAX_PADDED) throw new Error('Message too large for on-chain storage');

  const header = concat(MAGIC, await keyId(senderKey.pub), await keyId(recipientPub));
  const iv = random(IV_LEN);
  const key = await conversationKey(senderKey, recipientPub, sender, recipient);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: messageAad(header, sender, recipient) },
    key,
    plain,
  );
  return concat(header, iv, new Uint8Array(ct));
}

/**
 * Opens an envelope sent in either direction between `me` and the peer.
 * `myKeys` / `peerPubs` may contain retired keys; the key ids pick the right one.
 * Throws if no key matches or authentication fails. Also returns the peer key that
 * matched, so the caller can tell whether the user ever accepted it.
 */
export async function openMessage(opts: {
  envelope: Uint8Array;
  sender: string;
  recipient: string;
  me: string;
  myKeys: StoredKeyPair[];
  peerPubs: string[];
}): Promise<{ body: MessageBody; peerPub: string }> {
  const { envelope, sender, recipient, me, myKeys, peerPubs } = opts;
  if (!isEnvelope(envelope)) throw new Error('Not an encrypted envelope');

  const header = envelope.slice(0, HEADER_LEN);
  const senderId = header.slice(MAGIC.length, MAGIC.length + KEY_ID_LEN);
  const recipientId = header.slice(MAGIC.length + KEY_ID_LEN);
  const [myId, peerId] = sender === me ? [senderId, recipientId] : [recipientId, senderId];

  const iv = Uint8Array.from(envelope.slice(HEADER_LEN, HEADER_LEN + IV_LEN));
  const ct = Uint8Array.from(envelope.slice(HEADER_LEN + IV_LEN));

  for (const mine of myKeys) {
    if (!sameBytes(await keyId(mine.pub), myId)) continue;
    for (const theirs of peerPubs) {
      if (!sameBytes(await keyId(theirs), peerId)) continue;
      const key = await conversationKey(mine, theirs, sender, recipient);
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: messageAad(header, sender, recipient) },
        key,
        ct,
      );
      const { type, data } = unpad(new Uint8Array(plain));
      const text = new TextDecoder().decode(data);
      return { body: type === TYPE_JSON ? parseBody(text) : { t: text }, peerPub: theirs };
    }
  }
  throw new Error('No matching key on this device');
}

/* ── IPFS blobs ───────────────────────────────────────────────────────────── */

/** Encrypts with a fresh random key. Output is `iv | ct+tag`. */
export async function sealBlob(data: Uint8Array): Promise<{ blob: Bytes; k: string }> {
  const raw = random(32);
  const iv = random(IV_LEN);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, Uint8Array.from(data));
  return { blob: concat(iv, new Uint8Array(ct)), k: toB64(raw) };
}

export async function openBlob(blob: Uint8Array, k: string): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', fromB64(k), 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: Uint8Array.from(blob.slice(0, IV_LEN)) },
    key,
    Uint8Array.from(blob.slice(IV_LEN)),
  );
  return new Uint8Array(plain);
}

/* ── Safety numbers ───────────────────────────────────────────────────────── */

/**
 * 60-digit number both parties can compare out-of-band. It covers both addresses
 * and both public keys, so a substituted key on either side changes it.
 */
export async function safetyNumber(
  a: { address: string; pub: string },
  b: { address: string; pub: string },
): Promise<string> {
  const parts = [a, b].map((p) => `${p.address}|${p.pub}`).sort();
  const hash = new Uint8Array(
    await crypto.subtle.digest('SHA-512', utf8(`dMessage/safety/v1|${parts.join('|')}`)),
  );
  return Array.from({ length: 12 }, (_, i) => {
    const n = hash.slice(i * 5, i * 5 + 5).reduce((acc, byte) => acc * 256 + byte, 0);
    return String(n % 100_000).padStart(5, '0');
  }).join(' ');
}

/* ── Passphrase-encrypted backups ─────────────────────────────────────────── */

const PBKDF2_ITERATIONS = 600_000;

async function backupKey(passphrase: string, salt: Bytes, iterations: number) {
  const base = await crypto.subtle.importKey('raw', utf8(passphrase), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptBackup(data: unknown, passphrase: string): Promise<string> {
  const salt = random(16);
  const iv = random(IV_LEN);
  const key = await backupKey(passphrase, salt, PBKDF2_ITERATIONS);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, utf8(JSON.stringify(data)));
  return JSON.stringify({
    format: 'dmessage-key-backup',
    version: 1,
    iterations: PBKDF2_ITERATIONS,
    salt: toB64(salt),
    iv: toB64(iv),
    data: toB64(new Uint8Array(ct)),
  });
}

export async function decryptBackup(file: string, passphrase: string): Promise<unknown> {
  let env: Record<string, unknown>;
  try {
    env = JSON.parse(file);
  } catch {
    throw new Error('This is not a dMessage backup file');
  }
  if (env?.format !== 'dmessage-key-backup' || env.version !== 1) {
    throw new Error('This is not a dMessage backup file');
  }
  const iterations = Number(env.iterations);
  // The file is untrusted: don't let it pick an iteration count that hangs the tab.
  if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 5_000_000) {
    throw new Error('Unsupported backup parameters');
  }
  try {
    const key = await backupKey(passphrase, fromB64(String(env.salt)), iterations);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(String(env.iv)) },
      key,
      fromB64(String(env.data)),
    );
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new Error('Wrong passphrase or corrupted backup');
  }
}
