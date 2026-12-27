import type { Metadata } from 'next';
import { AdSense } from '@/components/ads/AdSense';
import { AboutUs } from '@/components/landing/AboutUs';
import { SiteHeader } from '@/components/marketing/SiteHeader';
import { Footer } from '@/components/landing/Footer';
import { pageMetadata } from '@/lib/site';

export const metadata: Metadata = pageMetadata(
  '/about',
  'About us',
  'Why we built dMessage, an open source encrypted messenger for Stellar wallets, what we stand for, and what comes next.',
);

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
