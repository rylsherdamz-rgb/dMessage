import type { Metadata } from 'next';
import { AdSense } from '@/components/ads/AdSense';
import { AboutUs } from '@/components/landing/AboutUs';
import { SiteHeader } from '@/components/marketing/SiteHeader';
import { Footer } from '@/components/landing/Footer';

export const metadata: Metadata = {
  title: 'About us',
  alternates: { canonical: '/about' },
  description:
    'Learn about dMessage: who we are, why we built a decentralised end-to-end encrypted messaging platform on Stellar Soroban, and what we stand for.',
  keywords: [
    'about dMessage',
    'decentralized messaging',
    'privacy',
    'end-to-end encryption',
    'Stellar blockchain',
    'open source',
    'web3 messaging',
  ],
  openGraph: {
    title: 'About Us — dMessage',
    description:
      'dMessage is a decentralised, end-to-end encrypted messaging platform built on Stellar Soroban. Escape the surveillance. Own your conversations.',
    type: 'website',
  },
};

export default function AboutPage() {
  return (
    <main id="main-content" className="flex flex-col">
      <AdSense />
      <SiteHeader current="/about" />

      {/* ── Main content ── */}
      <AboutUs />

      <Footer />
    </main>
  );
}
