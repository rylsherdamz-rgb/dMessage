import { NextResponse } from 'next/server';
import { MAX_UPLOAD_BYTES } from '@/lib/limits';
import {
  clientIp,
  createDailyBudget,
  createDailyShares,
  createRateLimiter,
  originAllowed,
  readBody,
} from '@/lib/request-guard';

/**
 * Pins an already-encrypted blob to IPFS.
 *
 * The Pinata credential stays on the server (`PINATA_JWT`); it must never be a
 * NEXT_PUBLIC_ variable, which would ship it to every visitor. The browser
 * encrypts before calling this route, so only ciphertext passes through, and the
 * original filename is never sent.
 */
export const runtime = 'nodejs';

const withinLimit = createRateLimiter(20, 60_000);
// Uploads need no sign-in, so also bound what everyone together can pin per day.
const takeBudget = createDailyBudget(
  () => Number(process.env.IPFS_DAILY_MB_CAP || 200) * 1_000_000,
);

// No single visitor may use up everyone's allowance.
const takeShare = createDailyShares(() => 40_000_000);

export async function POST(req: Request) {
  if (!originAllowed(req, process.env.RELAY_ALLOWED_ORIGINS)) {
    return NextResponse.json({ error: 'Origin not allowed' }, { status: 403 });
  }
  if (!withinLimit(clientIp(req))) {
    return NextResponse.json({ error: 'Too many uploads. Wait a minute.' }, { status: 429 });
  }
  const jwt = process.env.PINATA_JWT;
  if (!jwt) {
    console.error('[ipfs] PINATA_JWT is not set');
    return NextResponse.json({ error: 'Uploads are not configured' }, { status: 503 });
  }
  if (req.headers.get('content-type') !== 'application/octet-stream') {
    return NextResponse.json({ error: 'Expected an encrypted blob' }, { status: 415 });
  }
  const body = await readBody(req, MAX_UPLOAD_BYTES);
  if (!body) return NextResponse.json({ error: 'File is too large' }, { status: 413 });
  if (body.length === 0) return NextResponse.json({ error: 'Empty upload' }, { status: 400 });
  const ip = clientIp(req);
  if (!takeShare(ip, body.length)) {
    return NextResponse.json(
      { error: 'You have reached your upload limit for today.' },
      { status: 429 },
    );
  }
  if (!takeBudget(body.length)) {
    console.error('[ipfs] daily upload cap reached');
    return NextResponse.json(
      { error: 'Daily upload limit reached. Try again tomorrow.' },
      { status: 503 },
    );
  }

  const form = new FormData();
  form.append('file', new Blob([body], { type: 'application/octet-stream' }), 'sealed.bin');
  try {
    const res = await fetch('https://api.pinata.cloud/pinning/pinFileToIPFS', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}` },
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`Pinata responded ${res.status}`);
    const { IpfsHash } = (await res.json()) as { IpfsHash: string };
    return NextResponse.json({ cid: IpfsHash });
  } catch (err) {
    takeBudget(-body.length);
    takeShare(ip, -body.length);
    console.error('[ipfs] pin failed:', (err as Error).message);
    return NextResponse.json({ error: 'Upload failed. Try again.' }, { status: 502 });
  }
}
