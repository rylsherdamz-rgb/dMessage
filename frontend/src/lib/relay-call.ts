import { Address, Keypair, hash, scValToNative, xdr } from '@stellar/stellar-sdk';

export type SponsoredCall =
  | {
      ok: true;
      func: xdr.HostFunction;
      /** Complete authorization: the sponsor's own entry plus the caller's signed one. */
      auth: xdr.SorobanAuthorizationEntry[];
      caller: string;
      method: string;
    }
  | { ok: false; reason: string };

const refuse = (reason: string): SponsoredCall => ({ ok: false, reason });

/**
 * Decodes and checks a sponsored call sent by a browser.
 *
 * The browser supplies only the contract call and the caller's signature over it.
 * Everything else about the transaction (source, sequence number, fee, resources,
 * preconditions) is chosen by the server, because the sponsor signs all of it: an
 * attacker-chosen sequence number alone could make the account unusable for good.
 */
export function readSponsoredCall(
  body: unknown,
  opts: {
    sponsor: string;
    networkPassphrase: string;
    /** Contract id to the methods the sponsor pays for. */
    methods: ReadonlyMap<string, readonly string[]>;
  },
): SponsoredCall {
  const { func: funcXdr, auth: authXdr } = (body ?? {}) as { func?: unknown; auth?: unknown };
  if (typeof funcXdr !== 'string' || typeof authXdr !== 'string') {
    return refuse('Missing contract call or signature');
  }

  let func: xdr.HostFunction;
  let entry: xdr.SorobanAuthorizationEntry;
  let call: xdr.InvokeContractArgs;
  let contract: string;
  let sponsorArg: unknown;
  let caller: unknown;
  try {
    func = xdr.HostFunction.fromXDR(funcXdr, 'base64');
    entry = xdr.SorobanAuthorizationEntry.fromXDR(authXdr, 'base64');
    call = func.invokeContract(); // throws for uploads and deployments
    contract = Address.fromScAddress(call.contractAddress()).toString();
    [sponsorArg, caller] = call.args().slice(0, 2).map(scValToNative);
  } catch {
    return refuse('Malformed contract call');
  }

  const method = call.functionName().toString();
  if (!opts.methods.get(contract)?.includes(method)) {
    return refuse(`${method} on ${contract} is not sponsored`);
  }
  if (sponsorArg !== opts.sponsor) return refuse('First argument must be the sponsor address');
  if (typeof caller !== 'string' || !caller.startsWith('G')) {
    return refuse('Second argument must be the caller address');
  }
  if (!callerSigned(entry, call, caller, opts.networkPassphrase)) {
    return refuse('The caller has not signed this call');
  }

  // Covered by the sponsor's signature on the envelope.
  const sponsorEntry = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: entry.rootInvocation(),
  });
  return { ok: true, func, auth: [sponsorEntry, entry], caller, method };
}

/**
 * Whether `caller` signed `entry` for exactly `call` and nothing beneath it. The
 * network verifies this again, but only after the sponsor has paid the fee.
 */
function callerSigned(
  entry: xdr.SorobanAuthorizationEntry,
  call: xdr.InvokeContractArgs,
  caller: string,
  networkPassphrase: string,
): boolean {
  try {
    // Throws for source-account credentials, which don't name the caller.
    const creds = entry.credentials().address();
    if (Address.fromScAddress(creds.address()).toString() !== caller) return false;

    const invocation = entry.rootInvocation();
    if (invocation.subInvocations().length > 0) return false;
    if (!invocation.function().contractFn().toXDR().equals(call.toXDR())) return false;

    const payload = hash(
      xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
        new xdr.HashIdPreimageSorobanAuthorization({
          networkId: hash(Buffer.from(networkPassphrase)),
          nonce: creds.nonce(),
          invocation,
          signatureExpirationLedger: creds.signatureExpirationLedger(),
        }),
      ).toXDR(),
    );
    const key = Keypair.fromPublicKey(caller);
    const signatures = scValToNative(creds.signature()) as {
      public_key: Uint8Array;
      signature: Uint8Array;
    }[];
    return signatures.some(
      (s) =>
        key.rawPublicKey().equals(Buffer.from(s.public_key)) &&
        key.verify(payload, Buffer.from(s.signature)),
    );
  } catch {
    return false;
  }
}
