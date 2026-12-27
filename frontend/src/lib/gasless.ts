'use client';

import { Buffer } from 'buffer';
import {
  rpc,
  TransactionBuilder,
  Contract,
  Account,
  Address,
  authorizeEntry,
  xdr,
} from '@stellar/stellar-sdk';
import { getSorobanServer, NETWORK_PASSPHRASE } from './stellar';
import { writeContract } from './soroban';

/** Thrown by a signer whose wallet can't sign authorization entries at all. */
export class AuthEntryUnsupported extends Error {}

/** Signs a Soroban auth-entry preimage (base64 XDR) and returns the signature. */
export type AuthEntrySigner = (
  preimageXdrBase64: string,
) => Promise<{ signature: Buffer; publicKey: string }>;

interface RelayerInfo {
  enabled: boolean;
  sponsor?: string;
}

let _sponsorCache: { value: string | null; at: number } | null = null;
const SPONSOR_TTL_MS = 60_000;

/**
 * Returns the sponsor/relayer public key if the gasless relayer is configured,
 * or `null` otherwise. Cached briefly to avoid hammering the endpoint.
 */
export async function getSponsorAddress(): Promise<string | null> {
  if (_sponsorCache && Date.now() - _sponsorCache.at < SPONSOR_TTL_MS) {
    return _sponsorCache.value;
  }
  try {
    const res = await fetch('/api/relay', { method: 'GET' });
    if (!res.ok) {
      _sponsorCache = { value: null, at: Date.now() };
      return null;
    }
    const info = (await res.json()) as RelayerInfo;
    const value = info.enabled && info.sponsor ? info.sponsor : null;
    _sponsorCache = { value, at: Date.now() };
    return value;
  } catch {
    _sponsorCache = { value: null, at: Date.now() };
    return null;
  }
}

/** A contract call and the caller's signature over it, as the relayer expects them. */
interface SignedCall {
  func: string;
  auth: string;
}

/**
 * Has the connected user sign an authorization entry for a `*_sponsored` contract
 * method. The user signs nothing else; the relayer builds the transaction.
 *
 * @param callerArgs args of the *self-paid* method (caller first); the sponsor
 *                   address is prepended
 */
async function signSponsoredCall(
  sponsor: string,
  contractId: string,
  sponsoredMethod: string,
  userAddress: string,
  callerArgs: xdr.ScVal[],
  signAuthEntry: AuthEntrySigner,
): Promise<SignedCall> {
  const server = getSorobanServer();
  const op = new Contract(contractId).call(
    sponsoredMethod,
    new Address(sponsor).toScVal(),
    ...callerArgs,
  );

  // Simulated only to learn which authorization the call needs (the sequence
  // number is irrelevant for that).
  const sim = await server.simulateTransaction(
    new TransactionBuilder(new Account(sponsor, '0'), {
      fee: '100',
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(op)
      .setTimeout(120)
      .build(),
  );
  if (rpc.Api.isSimulationError(sim)) throw new Error(`Simulation failed: ${sim.error}`);

  const isAddress = xdr.SorobanCredentialsType.sorobanCredentialsAddress().value;
  const entry = sim.result?.auth.find((e) => {
    const creds = e.credentials();
    return (
      creds.switch().value === isAddress &&
      Address.fromScAddress(creds.address().address()).toString() === userAddress
    );
  });
  if (!entry) throw new Error('The contract did not ask for your authorization');

  const signed = await authorizeEntry(
    entry,
    async (preimage: xdr.HashIdPreimage) => signAuthEntry(preimage.toXDR('base64')),
    sim.latestLedger + 100, // about 8 minutes
    NETWORK_PASSPHRASE,
  );
  return {
    func: op.body().invokeHostFunctionOp().hostFunction().toXDR('base64'),
    auth: signed.toXDR('base64'),
  };
}

class RelayError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function relay(call: SignedCall): Promise<string> {
  const res = await fetch('/api/relay', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(call),
  });
  const data = (await res.json().catch(() => ({}))) as { hash?: string; error?: string };
  if (!res.ok || !data.hash) {
    throw new RelayError(data.error ?? `Relayer error (${res.status})`, res.status);
  }
  return data.hash;
}

const CONFIRM_POLL_MS = 1_000;
/** Longer than any transaction stays valid, so "not confirmed" means it never will be. */
const CONFIRM_TIMEOUT_MS = 150_000;

async function finalStatus(hash: string): Promise<'SUCCESS' | 'FAILED' | 'EXPIRED'> {
  const server = getSorobanServer();
  const deadline = Date.now() + CONFIRM_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const { status } = await server.getTransaction(hash);
      if (status !== 'NOT_FOUND') return status;
    } catch {
      /* RPC hiccup: keep polling */
    }
    await new Promise((resolve) => setTimeout(resolve, CONFIRM_POLL_MS));
  }
  return 'EXPIRED';
}

export interface Write {
  sponsored: boolean;
  /** Resolves once the ledger has applied the call; rejects if it never will. */
  confirm: () => Promise<void>;
}

const RESUBMITS = 2;

/** The user's own last transaction. Its sequence number must settle before the next. */
let lastSelfPaid: Promise<unknown> = Promise.resolve();

/**
 * Writes to a contract with the fee sponsored when a relayer is available, and
 * paid by the user otherwise: no relayer, its limits are used up, or the wallet
 * can't sign authorization entries.
 *
 * @param method      the *self-paid* method name (e.g. "register_user"); its
 *                    "_sponsored" variant is used when sponsored
 * @param callerArgs  args for the self-paid method (caller address first)
 */
export async function writeMaybeSponsored(
  contractId: string,
  method: string,
  callerArgs: xdr.ScVal[],
  userAddress: string,
  signTransaction: (xdr: string) => Promise<string>,
  signAuthEntry: AuthEntrySigner,
): Promise<Write> {
  const sponsor = await getSponsorAddress();
  let refused: Error | null = null;

  if (sponsor) {
    try {
      const call = await signSponsoredCall(
        sponsor,
        contractId,
        `${method}_sponsored`,
        userAddress,
        callerArgs,
        signAuthEntry,
      );
      let hash = await relay(call);
      return {
        sponsored: true,
        confirm: async () => {
          for (let left = RESUBMITS; ; left--) {
            const status = await finalStatus(hash);
            if (status === 'SUCCESS') return;
            // Two messages to one inbox in the same ledger conflict, and the later
            // one fails. A failed call doesn't use up its signature, so send it
            // again without another wallet prompt.
            if (status === 'EXPIRED' || left === 0) {
              throw new Error('The transaction was not confirmed');
            }
            hash = await relay(call);
          }
        },
      };
    } catch (err) {
      const limited = err instanceof RelayError && (err.status === 429 || err.status === 503);
      if (!limited && !(err instanceof AuthEntryUnsupported)) throw err;
      refused = err as Error;
    }
  }

  try {
    await lastSelfPaid;
    const { hash } = await writeContract(
      contractId,
      method,
      callerArgs,
      userAddress,
      signTransaction,
    );
    const settled = finalStatus(hash);
    lastSelfPaid = settled;
    return {
      sponsored: false,
      confirm: async () => {
        if ((await settled) !== 'SUCCESS') {
          throw new Error('The transaction was not confirmed');
        }
      },
    };
  } catch (err) {
    // An unfunded wallet can't pay for itself: explain why it had to.
    if (refused && /not found/i.test((err as Error).message ?? '')) {
      throw new Error(`${refused.message}. Add free test XLM to your wallet to send without it.`);
    }
    throw err;
  }
}
