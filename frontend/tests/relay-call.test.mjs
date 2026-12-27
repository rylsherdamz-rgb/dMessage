import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Address,
  Keypair,
  Networks,
  StrKey,
  authorizeEntry,
  nativeToScVal,
  xdr,
} from '@stellar/stellar-sdk';
import { readSponsoredCall } from '../src/lib/relay-call.ts';

const CONTRACT = 'CB6A3AMUSDIH7KKZRQ4Y2MT6PSBFQPJND5T5USLQJGTQAPTQ4IIX3QEE';
const OTHER_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));
const METHOD = 'send_message_sponsored';
const alice = Keypair.random();
const mallory = Keypair.random();
const sponsor = Keypair.random().publicKey();
const addr = (a) => new Address(a).toScVal();

const opts = {
  sponsor,
  networkPassphrase: Networks.TESTNET,
  methods: new Map([[CONTRACT, [METHOD]]]),
};

const callArgs = ({
  contract = CONTRACT,
  method = METHOD,
  args = [addr(sponsor), addr(alice.publicKey()), nativeToScVal('hi')],
} = {}) =>
  new xdr.InvokeContractArgs({
    contractAddress: new Address(contract).toScAddress(),
    functionName: method,
    args,
  });

const invocation = (call, subInvocations = []) =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call),
    subInvocations,
  });

const unsigned = (call, sub) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(alice.publicKey()).toScAddress(),
        nonce: xdr.Int64.fromString('7'),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: invocation(call, sub),
  });

const sign = (entry, network = Networks.TESTNET) => authorizeEntry(entry, alice, 1000, network);
const func = (call) => xdr.HostFunction.hostFunctionTypeInvokeContract(call);
const read = (f, auth) =>
  readSponsoredCall({ func: f.toXDR('base64'), auth: auth.toXDR('base64') }, opts);

async function readSigned(over) {
  const call = callArgs(over);
  return read(func(call), await sign(unsigned(call)));
}

test('accepts a call the caller signed and adds only the sponsor entry', async () => {
  const res = await readSigned();
  assert.equal(res.ok, true);
  assert.equal(res.caller, alice.publicKey());
  assert.equal(res.method, METHOD);
  assert.equal(res.auth.length, 2);
  assert.equal(res.auth[0].credentials().switch().name, 'sorobanCredentialsSourceAccount');
  // The sponsor authorizes exactly the same call, nothing wider.
  assert.deepEqual(res.auth[0].rootInvocation().toXDR(), invocation(callArgs()).toXDR());
});

test('refuses calls the sponsor does not pay for', async () => {
  assert.match((await readSigned({ contract: OTHER_CONTRACT })).reason, /not sponsored/);
  assert.match((await readSigned({ method: 'send_message' })).reason, /not sponsored/);
  assert.match((await readSigned({ method: 'mark_all_read_sponsored' })).reason, /not sponsored/);
});

test('refuses another sponsor, a missing caller and a contract caller', async () => {
  const me = addr(alice.publicKey());
  assert.match((await readSigned({ args: [me, me] })).reason, /sponsor address/);
  assert.match((await readSigned({ args: [] })).reason, /sponsor address/);
  assert.match((await readSigned({ args: [addr(sponsor)] })).reason, /caller address/);
  assert.match(
    (await readSigned({ args: [addr(sponsor), addr(CONTRACT)] })).reason,
    /caller address/,
  );
});

test('refuses calls the caller has not signed', async () => {
  const call = callArgs();
  const notSigned = /not signed/;
  assert.match(read(func(call), unsigned(call)).reason, notSigned);

  // Signed, but for other arguments, another network, or with extra calls beneath.
  const other = callArgs({ args: [addr(sponsor), addr(alice.publicKey()), nativeToScVal('no')] });
  assert.match(read(func(call), await sign(unsigned(other))).reason, notSigned);
  assert.match(read(func(call), await sign(unsigned(call), Networks.PUBLIC)).reason, notSigned);
  assert.match(
    read(func(call), await sign(unsigned(call, [invocation(other)]))).reason,
    notSigned,
  );

  // Signed by someone else, naming alice as the caller.
  const forged = await sign(unsigned(call));
  const creds = forged.credentials().address();
  creds.signature(
    nativeToScVal(
      [{ public_key: mallory.rawPublicKey(), signature: mallory.sign(Buffer.alloc(32)) }],
      { type: { public_key: ['symbol', 'bytes'], signature: ['symbol', 'bytes'] } },
    ),
  );
  assert.match(read(func(call), forged).reason, notSigned);

  // Source-account credentials would make the sponsor vouch for the caller.
  const bySource = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: invocation(call),
  });
  assert.match(read(func(call), bySource).reason, notSigned);
});

test('refuses anything that is not a contract call', async () => {
  const signed = await sign(unsigned(callArgs()));
  const upload = xdr.HostFunction.hostFunctionTypeUploadContractWasm(Buffer.from([0]));
  assert.match(read(upload, signed).reason, /Malformed/);
  for (const body of [null, {}, { xdr: 'AAAA' }, { func: 1, auth: 2 }, 'text']) {
    assert.match(readSponsoredCall(body, opts).reason, /Missing/);
  }
  assert.match(readSponsoredCall({ func: '!!', auth: '!!' }, opts).reason, /Malformed/);
});
