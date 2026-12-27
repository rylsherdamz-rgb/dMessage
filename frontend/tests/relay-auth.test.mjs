import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Address,
  Keypair,
  Networks,
  authorizeEntry,
  nativeToScVal,
  xdr,
} from '@stellar/stellar-sdk';
import { callerSigned } from '../src/lib/relay-auth.ts';

const CONTRACT = 'CB6A3AMUSDIH7KKZRQ4Y2MT6PSBFQPJND5T5USLQJGTQAPTQ4IIX3QEE';
const alice = Keypair.random();
const mallory = Keypair.random();

const call = (text) =>
  new xdr.InvokeContractArgs({
    contractAddress: new Address(CONTRACT).toScAddress(),
    functionName: 'send_message_sponsored',
    args: [new Address(alice.publicKey()).toScVal(), nativeToScVal(text)],
  });

const entry = (args) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(alice.publicKey()).toScAddress(),
        nonce: xdr.Int64.fromString('7'),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function:
        xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(args),
      subInvocations: [],
    }),
  });

const check = (entries, args = call('hi')) =>
  callerSigned(entries, args, alice.publicKey(), Networks.TESTNET);

test('a call signed by its caller is accepted', async () => {
  assert.ok(check([await authorizeEntry(entry(call('hi')), alice, 100, Networks.TESTNET)]));
});

test('calls the caller did not sign are refused', async () => {
  assert.ok(!check([]), 'no entry');
  assert.ok(!check([entry(call('hi'))]), 'unsigned');

  const signed = await authorizeEntry(entry(call('hi')), alice, 100, Networks.TESTNET);
  assert.ok(!check([signed], call('other')), 'signature for a different call');

  const otherNetwork = await authorizeEntry(entry(call('hi')), alice, 100, Networks.PUBLIC);
  assert.ok(!check([otherNetwork]), 'signature for another network');

  const forged = await authorizeEntry(entry(call('hi')), alice, 100, Networks.TESTNET);
  forged.credentials().address().signatureExpirationLedger(999);
  assert.ok(!check([forged]), 'expiry changed after signing');

  const byMallory = xdr.SorobanAuthorizationEntry.fromXDR(signed.toXDR());
  byMallory.credentials().address().signature(
    (await authorizeEntry(
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
          new xdr.SorobanAddressCredentials({
            address: new Address(mallory.publicKey()).toScAddress(),
            nonce: xdr.Int64.fromString('7'),
            signatureExpirationLedger: 0,
            signature: xdr.ScVal.scvVoid(),
          }),
        ),
        rootInvocation: signed.rootInvocation(),
      }),
      mallory,
      100,
      Networks.TESTNET,
    )).credentials().address().signature(),
  );
  assert.ok(!check([byMallory]), 'signed by someone else');
});
