import { NextResponse } from 'next/server';
import {
  rpc,
  TransactionBuilder,
  Keypair,
  Networks,
  Address,
  xdr,
  scValToNative,
} from '@stellar/stellar-sdk';
import { CONTRACT_IDS } from '@/lib/contract-ids';
import { callerSigned } from '@/lib/relay-auth';
import { release, reserve, usageSnapshot } from '@/lib/relay-guard';
import { clientIp, createRateLimiter, originAllowed, readBody } from '@/lib/request-guard';

/**
 * Fee-sponsorship relayer.
 *
 * The relayer is the **sponsor**: it is the source account (and therefore the
 * fee payer) of the Soroban transaction. The user never needs XLM or even a
 * funded account — they only sign their own Soroban authorization entry on the
 * client (see `lib/gasless.ts`). This endpoint co-signs the transaction envelope
 * with the sponsor key and submits it.
 *
 * Security: the sponsor secret lives only on the server (`SPONSOR_SECRET`). Every
 * inbound transaction is validated before signing — it must be sourced by the
 * sponsor, contain exactly one `invokeHostFunction` operation that calls one of
 * our known contracts via a `*_sponsored` method, name the sponsor as its first
 * argument, and carry the user's own signature over that exact call. A simulation
 * then rejects replayed or expired signatures. This bounds what the sponsor will
 * ever pay for.
 */

export const runtime = 'nodejs';

const RPC_URL = process.env.NEXT_PUBLIC_SOROBAN_RPC ?? 'https://soroban-testnet.stellar.org';
const NETWORK_PASSPHRASE = Networks.TESTNET;

/** The only calls the sponsor will ever pay for, per contract. */
const SPONSORED_METHODS = new Map<string, readonly string[]>([
  [CONTRACT_IDS.userRegistry, ['register_user_sponsored']],
  [CONTRACT_IDS.socialGraph, ['ensure_conversation_sponsored']],
  [
    CONTRACT_IDS.messages,
    ['send_message_sponsored', 'mark_as_read_sponsored', 'mark_all_read_sponsored'],
  ],
]);

// Per-address caps alone can be bypassed with throwaway keypairs, so cap by IP too.
const withinLimit = createRateLimiter(30, 60_000);
const MAX_BODY_BYTES = 64_000;

function sponsorKeypair(): Keypair | null {
  const secret = process.env.SPONSOR_SECRET;
  if (!secret) return null;
  try {
    return Keypair.fromSecret(secret.trim());
  } catch {
    return null;
  }
}

/** Returns the sponsor public key + current usage so the client can build a sponsor-sourced tx. */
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
  const kp = sponsorKeypair();
  if (!kp) {
    return NextResponse.json(
      { error: 'Relayer not configured (SPONSOR_SECRET unset)' },
      { status: 503 },
    );
  }

  // RELAY_ALLOWED_ORIGINS restricts callers further; unset means same-origin only.
  if (!originAllowed(req, process.env.RELAY_ALLOWED_ORIGINS)) {
    return NextResponse.json({ error: 'Origin not allowed' }, { status: 403 });
  }
  if (!withinLimit(clientIp(req))) {
    return NextResponse.json({ error: 'Too many requests. Wait a minute.' }, { status: 429 });
  }

  let body: { xdr?: string };
  try {
    const bytes = await readBody(req, MAX_BODY_BYTES);
    if (!bytes) return NextResponse.json({ error: 'Request too large' }, { status: 413 });
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (!body?.xdr || typeof body.xdr !== 'string') {
    return NextResponse.json({ error: 'Missing transaction xdr' }, { status: 400 });
  }

  // Parse + validate the user-authorized transaction.
  let tx;
  try {
    tx = TransactionBuilder.fromXDR(body.xdr, NETWORK_PASSPHRASE);
  } catch {
    return NextResponse.json({ error: 'Malformed transaction xdr' }, { status: 400 });
  }
  if ('innerTransaction' in tx) {
    return NextResponse.json({ error: 'Fee-bump envelopes are not accepted' }, { status: 400 });
  }

  const validation = validateSponsoredTx(tx, kp.publicKey());
  if (!validation.ok || !validation.caller || !validation.method) {
    return NextResponse.json({ error: validation.reason ?? 'Invalid transaction' }, { status: 400 });
  }

  // Signed entries are public once on-chain, so an old one can be copied into a
  // new transaction. Simulating with the signatures attached makes the network
  // check the nonce and expiry, so nothing is spent on a call bound to fail.
  const server = new rpc.Server(RPC_URL, { allowHttp: RPC_URL.startsWith('http://') });
  try {
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      return NextResponse.json({ error: 'The network would reject this call' }, { status: 400 });
    }
  } catch (e) {
    console.error('[relay] simulation failed:', (e as Error).message);
    return NextResponse.json({ error: 'Network unavailable. Try again.' }, { status: 502 });
  }

  // Abuse protection: per-address rate limits, per-tx fee cap, daily spend cap.
  // Check and count are one synchronous step, so concurrent requests can't all
  // pass the same check.
  const spend = {
    caller: validation.caller,
    method: validation.method,
    feeStroops: Number((tx as unknown as { fee: string }).fee),
  };
  const guard = reserve(spend);
  if (!guard.ok) {
    return NextResponse.json({ error: guard.reason }, { status: guard.status ?? 429 });
  }

  // Co-sign with the sponsor (source account) and submit.
  try {
    tx.sign(kp);
  } catch {
    release(spend);
    return NextResponse.json({ error: 'Sponsor signing failed' }, { status: 500 });
  }

  let send;
  try {
    send = await server.sendTransaction(tx);
  } catch (e) {
    // The network may still have received it, so keep the reservation.
    console.error('[relay] submission failed:', (e as Error).message);
    return NextResponse.json({ error: 'Submission failed' }, { status: 502 });
  }

  if (send.status === 'ERROR' || send.status === 'TRY_AGAIN_LATER') {
    // Rejected before inclusion → no fee charged, so give the budget back.
    release(spend);
    return NextResponse.json(
      { error: 'Transaction rejected by network', detail: send.errorResult?.toXDR('base64') },
      { status: 502 },
    );
  }

  // Already submitted earlier, and counted then. Resending it costs nothing.
  if (send.status === 'DUPLICATE') release(spend);

  // Accepted for inclusion: billed to the sponsor even if the Soroban call fails,
  // so the reservation stands.
  // Acknowledging acceptance immediately keeps the wallet UI responsive.
  // The browser watches this hash in the background and refreshes its
  // data once the transaction reaches a final status.
  return NextResponse.json({ hash: send.hash, status: send.status, sponsor: kp.publicKey() }, {
    status: 200,
  });
}

interface Validation {
  ok: boolean;
  reason?: string;
  /** Decoded caller (the sponsored user) — present when ok. */
  caller?: string;
  /** Decoded contract method name — present when ok. */
  method?: string;
}

/**
 * Enforces that the transaction is exactly what a relayer should ever pay for:
 * sourced by the sponsor, a single invoke-contract op against a known contract,
 * a `*_sponsored` method, with the sponsor as the first argument.
 */
function validateSponsoredTx(tx: ReturnType<typeof TransactionBuilder.fromXDR>, sponsor: string): Validation {
  // Narrow away the fee-bump case (already handled by caller).
  const inner = tx as unknown as {
    source: string;
    operations: {
      type: string;
      func?: xdr.HostFunction;
      auth?: xdr.SorobanAuthorizationEntry[];
    }[];
  };

  if (inner.source !== sponsor) {
    return { ok: false, reason: 'Transaction is not sourced by the sponsor' };
  }
  if (!Array.isArray(inner.operations) || inner.operations.length !== 1) {
    return { ok: false, reason: 'Exactly one operation is required' };
  }

  const op = inner.operations[0];
  if (op.type !== 'invokeHostFunction' || !op.func) {
    return { ok: false, reason: 'Operation must be invokeHostFunction' };
  }

  let invoke: xdr.InvokeContractArgs;
  try {
    if (op.func.switch() !== xdr.HostFunctionType.hostFunctionTypeInvokeContract()) {
      return { ok: false, reason: 'Host function must invoke a contract' };
    }
    invoke = op.func.invokeContract();
  } catch {
    return { ok: false, reason: 'Unable to decode invoke-contract args' };
  }

  let contractId: string;
  try {
    contractId = Address.fromScAddress(invoke.contractAddress()).toString();
  } catch {
    return { ok: false, reason: 'Unable to decode contract address' };
  }
  const methods = SPONSORED_METHODS.get(contractId);
  if (!methods) {
    return { ok: false, reason: `Contract ${contractId} is not sponsored` };
  }

  const fnName = invoke.functionName().toString();
  if (!methods.includes(fnName)) {
    return { ok: false, reason: `Method ${fnName} is not a sponsored entry point` };
  }

  // First contract argument must be the sponsor address (matches the contract's
  // `sponsor.require_auth()` accounting). The second argument is the sponsored
  // user (caller/sender), used for per-address rate limiting.
  const args = invoke.args();
  if (args.length < 2) {
    return { ok: false, reason: 'Sponsored call is missing the sponsor/caller arguments' };
  }
  try {
    const firstArg = scValToNative(args[0]) as string;
    if (firstArg !== sponsor) {
      return { ok: false, reason: 'First argument must be the sponsor address' };
    }
  } catch {
    return { ok: false, reason: 'Unable to decode sponsor argument' };
  }

  let caller: string;
  try {
    caller = scValToNative(args[1]) as string;
    if (typeof caller !== 'string' || !caller.startsWith('G')) {
      return { ok: false, reason: 'Unable to decode caller address' };
    }
  } catch {
    return { ok: false, reason: 'Unable to decode caller address' };
  }

  // Without this, anyone could spend another user's daily allowance, or make the
  // sponsor pay for calls that are certain to fail.
  if (!callerSigned(op.auth ?? [], invoke, caller, NETWORK_PASSPHRASE)) {
    return { ok: false, reason: 'The caller has not signed this call' };
  }

  return { ok: true, caller, method: fnName };
}
