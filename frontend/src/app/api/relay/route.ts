import { NextResponse } from 'next/server';
import {
  rpc,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  type Transaction,
} from '@stellar/stellar-sdk';
import { CONTRACT_IDS } from '@/lib/contract-ids';
import { readSponsoredCall, type SponsoredCall } from '@/lib/relay-call';
import { release, reserve, usageSnapshot } from '@/lib/relay-guard';
import { clientIp, createRateLimiter, originAllowed, readBody } from '@/lib/request-guard';

/**
 * Fee-sponsorship relayer.
 *
 * The relayer is the **sponsor**: the source account, and so the fee payer, of the
 * Soroban transaction. The user needs no XLM or funded account; they only sign an
 * authorization entry for one contract call (see `lib/gasless.ts`).
 *
 * The browser sends that call and signature, never a transaction. This route
 * checks them (`lib/relay-call.ts`), then builds, simulates, signs and submits its
 * own transaction. The sponsor secret lives only on the server (`SPONSOR_SECRET`).
 */

export const runtime = 'nodejs';
export const maxDuration = 60;

const RPC_URL = process.env.NEXT_PUBLIC_SOROBAN_RPC ?? 'https://soroban-testnet.stellar.org';
const NETWORK_PASSPHRASE = Networks.TESTNET;

/** The only calls the sponsor will ever pay for, per contract. */
const SPONSORED_METHODS = new Map<string, readonly string[]>([
  [CONTRACT_IDS.userRegistry, ['register_user_sponsored']],
  [CONTRACT_IDS.socialGraph, ['ensure_conversation_sponsored']],
  [CONTRACT_IDS.messages, ['send_message_sponsored']],
]);

// Per-address caps alone can be bypassed with throwaway keypairs, so cap by IP too.
const withinLimit = createRateLimiter(30, 60_000);
const MAX_BODY_BYTES = 16_000;

/** Offered on top of the resource fee so the transaction is included promptly. */
const INCLUSION_FEE = Number(BASE_FEE) * 100;

/** How long to keep trying while another sponsored transaction is in the way. */
const RETRY_FOR_MS = 25_000;
const RETRY_EVERY_MS = 1_500;

function sponsorKeypair(): Keypair | null {
  const secret = process.env.SPONSOR_SECRET;
  if (!secret) return null;
  try {
    return Keypair.fromSecret(secret.trim());
  } catch {
    return null;
  }
}

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Returns the sponsor public key + current usage so the client can build the call. */
export async function GET() {
  const kp = sponsorKeypair();
  if (!kp) {
    return NextResponse.json(
      { enabled: false, error: 'Relayer not configured (SPONSOR_SECRET unset)' },
      { status: 503 },
    );
  }
  return NextResponse.json({ enabled: true, sponsor: kp.publicKey(), usage: usageSnapshot() });
}

export async function POST(req: Request) {
  // RELAY_ALLOWED_ORIGINS restricts callers further; unset means same-origin only.
  if (!originAllowed(req, process.env.RELAY_ALLOWED_ORIGINS)) {
    return fail('Origin not allowed', 403);
  }
  const kp = sponsorKeypair();
  if (!kp) return fail('Relayer not configured (SPONSOR_SECRET unset)', 503);
  if (!withinLimit(clientIp(req))) return fail('Too many requests. Wait a minute.', 429);

  let body: unknown;
  try {
    const bytes = await readBody(req, MAX_BODY_BYTES);
    if (!bytes) return fail('Request too large', 413);
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return fail('Invalid JSON body', 400);
  }

  const call = readSponsoredCall(body, {
    sponsor: kp.publicKey(),
    networkPassphrase: NETWORK_PASSPHRASE,
    methods: SPONSORED_METHODS,
  });
  if (!call.ok) return fail(call.reason, 400);

  const deadline = Date.now() + RETRY_FOR_MS;
  const result = await oneAtATime(() => submit(kp, call, deadline));
  return 'hash' in result
    ? NextResponse.json({ hash: result.hash })
    : fail(result.error, result.status);
}

type Submission = { hash: string } | { error: string; status: number };

/**
 * All sponsored transactions share one source account, and the network queues only
 * one transaction per account per ledger. Submissions are therefore serialised
 * here, and retried when another server instance got in first.
 */
async function submit(
  kp: Keypair,
  call: Extract<SponsoredCall, { ok: true }>,
  deadline: number,
): Promise<Submission> {
  const server = new rpc.Server(RPC_URL, { allowHttp: RPC_URL.startsWith('http://') });

  for (;;) {
    // 503 tells the client that nothing was sent, so it may pay for the call itself.
    if (Date.now() > deadline) return { error: 'The relayer is busy. Try again.', status: 503 };
    let tx: Transaction;
    try {
      const draft = new TransactionBuilder(await server.getAccount(kp.publicKey()), {
        fee: String(INCLUSION_FEE),
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(Operation.invokeHostFunction({ func: call.func, auth: call.auth }))
        .setTimeout(60)
        .build();
      // With signatures attached, simulation also checks the nonce and expiry. That
      // stops signed calls copied from the public ledger from being replayed.
      const sim = await server.simulateTransaction(draft);
      if (rpc.Api.isSimulationError(sim)) {
        return { error: 'The network would reject this call', status: 400 };
      }
      tx = rpc.assembleTransaction(draft, sim).build();
    } catch (e) {
      console.error('[relay] preparing failed:', (e as Error).message);
      return { error: 'Network unavailable. Try again.', status: 502 };
    }

    // Check and count are one synchronous step, so concurrent requests can't all
    // pass the same check. The fee is the server's own figure.
    const spend = { caller: call.caller, method: call.method, feeStroops: Number(tx.fee) };
    const guard = reserve(spend);
    if (!guard.ok) return { error: guard.reason ?? 'Limit reached', status: guard.status ?? 429 };

    tx.sign(kp);
    let sent: rpc.Api.SendTransactionResponse;
    try {
      sent = await server.sendTransaction(tx);
    } catch (e) {
      // The network may still have received it, so keep the reservation.
      console.error('[relay] submission failed:', (e as Error).message);
      return { error: 'Submission failed', status: 502 };
    }
    if (sent.status === 'PENDING') return { hash: sent.hash };

    // DUPLICATE was counted the first time; the others were never charged.
    release(spend);
    if (sent.status === 'DUPLICATE') return { hash: sent.hash };

    const busy =
      sent.status === 'TRY_AGAIN_LATER' ||
      sent.errorResult?.result().switch().name === 'txBadSeq';
    if (!busy) {
      console.error('[relay] rejected:', sent.status, sent.errorResult?.toXDR('base64') ?? '');
      return { error: 'Transaction rejected by network', status: 502 };
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_EVERY_MS));
  }
}

let queue: Promise<unknown> = Promise.resolve();

function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}
