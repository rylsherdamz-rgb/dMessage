import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { isStellarAddress } from '@/lib/site';

type Props = { params: Promise<{ address: string }> };

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { address } = await params;
  if (!isStellarAddress(address)) notFound();
  const title = 'You have an invite to chat privately';
  const description = `${short(address)} wants to talk on dMessage: encrypted messages between Stellar wallets, with no phone number or email.`;
  return {
    title,
    description,
    openGraph: { title, description },
    twitter: { card: 'summary_large_image', title, description },
    // Personal links: previewable when shared, but kept out of search results.
    robots: { index: false },
  };
}

export default async function InvitePage({ params }: Props) {
  const { address } = await params;
  if (!isStellarAddress(address)) notFound();

  return (
    <main
      id="main-content"
      className="flex min-h-screen flex-col items-center justify-center gap-8 px-6 py-16 text-center"
    >
      <Avatar seed={address} size={88} />
      <div>
        <h1 className="font-mono text-2xl font-black tracking-tight sm:text-3xl">
          {short(address)} wants to chat with you
        </h1>
        <p className="mx-auto mt-4 max-w-md font-mono text-sm leading-relaxed text-[var(--text-muted)]">
          dMessage encrypts messages between Stellar wallets. You need a wallet such as Freighter
          set to testnet. No phone number or email.
        </p>
      </div>
      <Link
        href={`/dashboard?new=${address}`}
        className="brutal flex items-center gap-2 bg-[var(--accent)] px-8 py-4 font-mono text-sm font-bold uppercase tracking-wider text-black"
      >
        Start encrypted chat
        <ArrowRight className="h-4 w-4" strokeWidth={2.5} aria-hidden />
      </Link>
      <div className="font-mono text-xs leading-relaxed text-[var(--text-muted)]">
        <p className="break-all">{address}</p>
        <p className="mt-3">
          New here?{' '}
          <Link href="/security" className="text-[var(--accent)] underline">
            See what is and isn&apos;t private
          </Link>
        </p>
      </div>
    </main>
  );
}
