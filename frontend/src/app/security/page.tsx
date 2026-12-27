import type { Metadata } from 'next';
import Link from 'next/link';
import { ProsePage, Section } from '@/components/marketing/Prose';
import { REPO_URL, pageMetadata } from '@/lib/site';

export const metadata: Metadata = pageMetadata(
  '/security',
  'Security: what is encrypted and what is not',
  'How dMessage encrypts messages between Stellar wallets, what stays public on-chain, the known limits, and how to report a vulnerability.',
);

export default function SecurityPage() {
  return (
    <ProsePage
      path="/security"
      title="What dMessage protects, and what it doesn't"
      intro="A private messenger should tell you where its protection ends. This page covers both sides so you can decide what to use it for."
    >
      <Section title="What is encrypted">
        <ul>
          <li>
            <strong>Message text.</strong>{' '}Your browser encrypts it with AES-256-GCM before it is
            sent. The key comes from an ECDH P-256 exchange between you and your contact.
          </li>
          <li>
            <strong>Attachments and their filenames.</strong>{' '}Each file gets its own random key.
            IPFS stores only the encrypted bytes.
          </li>
        </ul>
        <p>
          If a message can&apos;t be encrypted, for example because your contact hasn&apos;t
          published a key, the app refuses to send it.
        </p>
      </Section>

      <Section title="What is public">
        <p>Messages travel over a public blockchain, so anyone can see:</p>
        <ul>
          <li>which address messaged which address, and when</li>
          <li>the approximate length of a message</li>
          <li>your username and public encryption key</li>
        </ul>
        <p>
          If your wallet address is linked to your real name, so is that activity. Use a separate
          wallet for conversations you want kept apart from it.
        </p>
      </Section>

      <Section title="Known limits">
        <ul>
          <li>
            <strong>No forward secrecy.</strong>{' '}If someone obtains your private key, they can read
            past messages sent to or from it, not only future ones.
          </li>
          <li>
            <strong>Keys live in browser storage.</strong>{' '}Malware or a malicious extension on your
            device could read them.
          </li>
          <li>
            <strong>You trust the website.</strong>{' '}The encryption code is delivered by this site.
            Whoever controls the site could change it. You can run your own copy from the source.
          </li>
          <li>
            <strong>Ads share the site&apos;s address.</strong>{' '}Public pages load Google ads, and
            the chat app never does. Both use the same browser storage, so a malicious ad script on
            a public page could reach your keys.
          </li>
          <li>
            <strong>First contact is taken on trust.</strong>{' '}The app accepts the first key it sees
            for a contact. Compare safety numbers to be sure it is theirs.
          </li>
          <li>
            <strong>Older messages were not encrypted.</strong>{' '}Versions before this one wrote
            message text to the chain in the clear. The app marks those messages &ldquo;Not
            encrypted&rdquo;. They cannot be removed from the blockchain.
          </li>
          <li>
            <strong>No independent audit.</strong>{' '}The contracts and the encryption code have only
            been reviewed internally.
          </li>
          <li>
            <strong>Testnet.</strong>{' '}dMessage runs on the Stellar test network, which is reset from
            time to time. Don&apos;t rely on it for anything you can&apos;t afford to lose.
          </li>
        </ul>
      </Section>

      <Section title="Check that nobody is in the middle">
        <p>
          Open a chat and select the encryption label under your contact&apos;s name to see a safety
          number. Compare it in person or on a call. If it matches, no one has swapped your keys. If
          a contact&apos;s key changes later, the app pauses sending until you accept the new one.
        </p>
      </Section>

      <Section title="Report a vulnerability">
        <p>
          Please don&apos;t open a public issue. Use the <Link href="/contact">contact form</Link>{' '}
          and choose &ldquo;Security report&rdquo;. The{' '}
          <a href={`${REPO_URL}/blob/master/SECURITY.md`}>security policy</a> explains what to
          include. All the code is <a href={REPO_URL}>on GitHub</a>.
        </p>
      </Section>
    </ProsePage>
  );
}
