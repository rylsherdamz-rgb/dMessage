'use client';

import { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useWallet } from '@/components/wallet/WalletProvider';
import { profileKey, useProfile } from '@/hooks/useProfile';
import { isUsableKey, safetyNumber, sealMessage, type MessageBody } from '@/lib/crypto';
import {
  acceptPeerKey,
  adoptLegacyKey,
  findKey,
  getPeer,
  observePeerKey,
  setPeerVerified,
  type PeerRecord,
} from '@/lib/keystore';
import { THREAD_KEY } from '@/hooks/useMessages';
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
  /** The peer published something that is not a usable key. */
  | 'peer-key-invalid'
  /** The peer's key differs from the one accepted earlier. */
  | 'peer-key-changed'
  | 'ready';

/** Everything derived from one exact pair of published keys. */
interface Checked {
  key: string;
  hasKey: boolean;
  usable: boolean;
  record: PeerRecord | null;
  number: string | null;
}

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

  const previousPub = theirs.data?.previousPubkey;

  // Results are kept with the keys they belong to. After an account or key change
  // the old ones no longer match, so they can't be shown or verified by mistake.
  const key = [address, peer, myPub, peerPub].join('|');
  const [checked, setChecked] = useState<Checked | null>(null);
  const current = checked?.key === key ? checked : null;

  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    void (async () => {
      const usable = !!peerPub && (await isUsableKey(peerPub));
      const number =
        usable && myPub
          ? await safetyNumber({ address, pub: myPub }, { address: peer, pub: peerPub })
          : null;
      if (cancelled) return;
      if (myPub) adoptLegacyKey(address, myPub);
      setChecked({
        key,
        number,
        usable,
        hasKey: !!myPub && !!findKey(address, myPub),
        record: usable ? observePeerKey(address, peer, peerPub, previousPub) : null,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [key, address, peer, myPub, peerPub, previousPub]);

  /** Re-reads the peer's record after the user changed it. */
  const refresh = useCallback(() => {
    if (!address) return;
    const record = getPeer(address, peer);
    setChecked((c) => (c?.key === key ? { ...c, record } : c));
  }, [address, peer, key]);

  let status: ChannelStatus;
  // `data` survives a failed poll, so one bad request doesn't block the chat.
  if (mine.data === undefined || theirs.data === undefined)
    status = mine.isError || theirs.isError ? 'error' : 'loading';
  else if (!myPub) status = 'self-unregistered';
  else if (!current) status = 'loading';
  else if (!current.hasKey) status = 'self-key-missing';
  else if (!peerPub) status = 'peer-unregistered';
  else if (!current.usable) status = 'peer-key-invalid';
  else if (current.record?.accepted !== peerPub) status = 'peer-key-changed';
  else status = 'ready';

  const seal = useCallback(
    async (body: MessageBody): Promise<Uint8Array> => {
      const own = address && myPub ? findKey(address, myPub) : null;
      if (status !== 'ready' || !address || !own || !peerPub) {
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
        senderKey: own,
        recipientPub: peerPub,
      });
    },
    [status, address, peer, myPub, peerPub, client],
  );

  const accept = useCallback(() => {
    if (!address || !peerPub) return;
    acceptPeerKey(address, peer, peerPub);
    refresh();
    // Messages under this key no longer need a warning.
    void client.invalidateQueries({ queryKey: [THREAD_KEY] });
  }, [address, peer, peerPub, refresh, client]);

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
    verified: !!peerPub && current?.record?.verified === peerPub,
    safetyNumber: current?.number ?? null,
  };
}
