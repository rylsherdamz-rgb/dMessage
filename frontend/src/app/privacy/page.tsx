import type { Metadata } from 'next';
import Link from 'next/link';
import { ProsePage, Section } from '@/components/marketing/Prose';
import { pageMetadata } from '@/lib/site';

export const metadata: Metadata = pageMetadata(
  '/privacy',
  'Privacy policy',
  'What dMessage stores, what is public on the blockchain, and which third parties handle data, including Google AdSense and Vercel Analytics.',
);

export default function PrivacyPage() {
  return (
    <ProsePage
      path="/privacy"
      title="Privacy policy"
      intro="dMessage has no accounts and no message database. This page lists the data that does exist, where it goes, and who can see it. Last updated 27 December 2026."
    >
      <Section title="On your device">
        <p>
          Your browser&apos;s storage holds your encryption keys, your contacts&apos; public keys,
          hidden conversations, read markers and theme. This stays on your device unless you save a
          key backup. Clearing site data deletes it.
        </p>
      </Section>

      <Section title="On the public blockchain">
        <p>
          Registering publishes your wallet address, username and public encryption key. Starting a
          conversation publishes both addresses, even before anyone writes. Sending a
          message publishes the sender address, recipient address, time and encrypted content.
          Blockchain records are public and we can&apos;t edit or delete them.
        </p>
      </Section>

      <Section title="Services that process data">
        <ul>
          <li>
            <strong>Vercel</strong>{' '}hosts the site and processes request data such as IP addresses.
            Vercel Analytics counts page views. We remove wallet addresses from page URLs before they
            are recorded there, but the hosting service itself still receives them, for example when
            you open or reload a chat.
          </li>
          <li>
            <strong>Stellar RPC providers</strong>{' '}receive your IP address and the on-chain data your
            browser asks for. That includes the addresses you talk to.
          </li>
          <li>
            <strong>Our fee relayer</strong>{' '}submits your signed transactions so you don&apos;t pay
            fees. It uses your IP address and wallet address in memory to limit abuse.
          </li>
          <li>
            <strong>Pinata (IPFS)</strong>{' '}stores encrypted attachments and long messages. Its
            gateway receives your IP address when you open one. Copies on IPFS may persist after we
            unpin them.
          </li>
          <li>
            <strong>Wallet icons</strong>{' '}in the connect dialog load from stellar.creit.tech, which
            receives your IP address.
          </li>
          <li>
            <strong>Resend</strong>{' '}delivers what you type into the contact form, including your name
            and email, to our inbox.
          </li>
        </ul>
      </Section>

      <Section title="Advertising">
        <p>
          Public pages such as the home page show ads from Google AdSense. Google and its partners
          use cookies to serve ads based on your visits to this and other sites. You can turn off
          personalised ads in{' '}
          <a href="https://adssettings.google.com" rel="noopener noreferrer">
            Google Ads Settings
          </a>{' '}
          and read{' '}
          <a href="https://policies.google.com/technologies/partner-sites" rel="noopener noreferrer">
            how Google uses data from partner sites
          </a>
          .
        </p>
        <p>The chat app itself, including conversations and settings, never loads ads.</p>
      </Section>

      <Section title="Questions and requests">
        <p>
          To ask about your data, or to have a contact form message deleted, use the{' '}
          <Link href="/contact">contact form</Link>.
        </p>
      </Section>
    </ProsePage>
  );
}
