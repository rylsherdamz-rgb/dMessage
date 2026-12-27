'use client';

import {
  fitsOnChain,
  isCid,
  openBlob,
  parseBody,
  sealBlob,
  type BlobRef,
  type FileRef,
  type MessageBody,
} from './crypto';
import { MAX_UPLOAD_BYTES } from './limits';

/** iv (12) + GCM tag (16) added by sealBlob. */
const SEAL_OVERHEAD = 28;
export const MAX_FILE_BYTES = MAX_UPLOAD_BYTES - SEAL_OVERHEAD;

/** Pre-encryption message format: a public JSON blob referenced by a bare CID. */
export interface LegacyPayload {
  t?: string;
  f?: string;
  n?: string;
}

export function getIpfsUrl(cid: string): string {
  return `https://gateway.pinata.cloud/ipfs/${cid}`;
}

/** Encrypts `data` on this device and pins only the ciphertext. */
async function uploadSealed(data: Uint8Array): Promise<BlobRef> {
  const { blob, k } = await sealBlob(data);
  const res = await fetch('/api/ipfs', {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: blob,
  });
  const json = (await res.json().catch(() => ({}))) as { cid?: string; error?: string };
  if (!res.ok || !isCid(json.cid)) throw new Error(json.error ?? 'Upload failed');
  return { c: json.cid, k };
}

export async function uploadFile(file: File): Promise<FileRef> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`File is too large (max ${Math.floor(MAX_FILE_BYTES / 1_000_000)} MB)`);
  }
  const ref = await uploadSealed(new Uint8Array(await file.arrayBuffer()));
  return { ...ref, n: file.name, s: file.size };
}

/** Moves a body that exceeds the on-chain limit into an encrypted IPFS blob. */
export async function compactBody(body: MessageBody): Promise<MessageBody> {
  if (fitsOnChain(body)) return body;
  return { p: await uploadSealed(new TextEncoder().encode(JSON.stringify(body))) };
}

async function fetchCid(cid: string): Promise<Response> {
  if (!isCid(cid)) throw new Error('Invalid CID');
  const res = await fetch(getIpfsUrl(cid), { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`IPFS gateway: ${res.status}`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_UPLOAD_BYTES) {
    throw new Error('Attachment too large');
  }
  return res;
}

export async function downloadBlob(ref: BlobRef): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetchCid(ref.c);
  return openBlob(new Uint8Array(await res.arrayBuffer()), ref.k);
}

/** Follows an on-chain pointer to the full message body. */
export async function resolveBody(ref: BlobRef): Promise<MessageBody> {
  return parseBody(new TextDecoder().decode(await downloadBlob(ref)));
}

export async function fetchLegacyPayload(cid: string): Promise<LegacyPayload> {
  const raw = (await (await fetchCid(cid)).json()) as Record<string, unknown> | null;
  return {
    t: typeof raw?.t === 'string' ? raw.t : undefined,
    f: isCid(raw?.f) ? raw.f : undefined,
    n: typeof raw?.n === 'string' ? raw.n : undefined,
  };
}
