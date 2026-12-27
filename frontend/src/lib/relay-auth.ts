import { Address, Keypair, hash, scValToNative, xdr } from '@stellar/stellar-sdk';

/**
 * Whether `caller` signed an authorization entry for exactly `call`.
 *
 * Checked before the sponsor spends anything. The network verifies it again, but
 * by then the sponsor has paid the fee.
 */
export function callerSigned(
  entries: xdr.SorobanAuthorizationEntry[],
  call: xdr.InvokeContractArgs,
  caller: string,
  networkPassphrase: string,
): boolean {
  return entries.some((entry) => {
    try {
      // Throws for source-account credentials, which don't name the caller.
      const creds = entry.credentials().address();
      if (Address.fromScAddress(creds.address()).toString() !== caller) return false;

      const invocation = entry.rootInvocation();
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
  });
}
