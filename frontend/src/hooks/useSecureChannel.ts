'use client';

import { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useWallet } from '@/components/wallet/WalletProvider';
import { profileKey, useProfile } from '@/hooks/useProfile';
import { safetyNumber, sealMessage, type MessageBody } from '@/lib/crypto';
import {
  acceptPeerKey,
  adoptLegacyKey,
  findKey,
  observePeerKey,
  setPeerVerified,
  type PeerRecord,
} from '@/lib/keystore';
import { readProfile } from '@/lib/registry';

export type ChannelStatus =
  | 'loading'
  /** Couldn't read keys from the network. */
  | 'error'
  /** I haven't published an encryption key. */
  | 'self-unregistered'
  /** My published key isn't on this device (new browser, cleared storage…). */
  | 'self-key-missing'
  /** The peer has no published key, so nothing can be encrypted to them. */
  | 'peer-unregistered'
  /** The peer's key differs from the one accepted earlier. */
  | 'peer-key-changed'
  | 'ready';

/**
 * Resolves whether messages to `peer` can be encrypted right now. `seal` is only
 * available when they can: there is deliberately no plaintext fallback.
 */
export function useSecureChannel(peer: string) {
  const { address } = useWallet();
  const client = useQueryClient();
  // Polled: either key can change, or first appear, while the chat stays open.
  const mine = useProfile(address, { poll: true });
  const theirs = useProfile(peer, { poll: true });
  const myPub = mine.data?.encryptionPubkey;
  const peerPub = theirs.data?.encryptionPubkey;

  const [record, setRecord] = useState<PeerRecord | null>(null);
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [number, setNumber] = useState<string | null>(null);

  // localStorage is the source of truth for keys and pins; sync it into state.
  const refresh = useCallback(() => {
    if (!address) return;
    if (myPub) {
      adoptLegacyKey(address, myPub);
      setHasKey(!!findKey(address, myPub));
    }
    setRecord(peerPub ? observePeerKey(address, peer, peerPub) : null);
  }, [address, peer, myPub, peerPub]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    if (!address || !myPub || !peerPub) return;
    void safetyNumber({ address, pub: myPub }, { address: peer, pub: peerPub }).then((n) => {
      if (!cancelled) setNumber(n);
    });
    return () => {
      cancelled = true;
    };
  }, [address, peer, myPub, peerPub]);

  let status: ChannelStatus;
  // `data` survives a failed poll, so one bad request doesn't block the chat.
  if (mine.data === undefined || theirs.data === undefined)
    status = mine.isError || theirs.isError ? 'error' : 'loading';
  else if (!myPub) status = 'self-unregistered';
  else if (hasKey === null) status = 'loading';
  else if (!hasKey) status = 'self-key-missing';
  else if (!peerPub) status = 'peer-unregistered';
  else if (record?.keys[0] !== peerPub) status = 'loading';
  else if (record.accepted !== peerPub) status = 'peer-key-changed';
  else status = 'ready';

  const seal = useCallback(
    async (body: MessageBody): Promise<Uint8Array> => {
      const key = address && myPub ? findKey(address, myPub) : null;
      if (status !== 'ready' || !address || !key || !peerPub) {
        throw new Error('Secure channel is not ready');
      }
      // Polling can lag behind a rotation, so check once more before encrypting.
      const latest = await readProfile(peer);
      if (latest?.encryptionPubkey !== peerPub) {
        client.setQueryData(profileKey(peer), latest);
        throw new Error("This contact's encryption key just changed. Nothing was sent.");
      }
      return sealMessage({
        body,
        sender: address,
        recipient: peer,
        senderKey: key,
        recipientPub: peerPub,
      });
    },
    [status, address, peer, myPub, peerPub, client],
  );

  const accept = useCallback(() => {
    if (!address || !peerPub) return;
    acceptPeerKey(address, peer, peerPub);
    refresh();
  }, [address, peer, peerPub, refresh]);

  const setVerified = useCallback(
    (verified: boolean) => {
      if (!address || !peerPub) return;
      setPeerVerified(address, peer, peerPub, verified);
      refresh();
    },
    [address, peer, peerPub, refresh],
  );

  return {
    status,
    seal,
    accept,
    setVerified,
    verified: !!peerPub && record?.verified === peerPub,
    safetyNumber: number,
  };
}
