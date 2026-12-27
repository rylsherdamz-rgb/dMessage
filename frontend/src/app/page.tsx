import { HeroScene } from '@/components/hero/HeroScene';
import { Marquee } from '@/components/landing/Marquee';
import { Features } from '@/components/landing/Features';
import { HowItWorks } from '@/components/landing/HowItWorks';
import { Contracts } from '@/components/landing/Contracts';
import { Faq } from '@/components/landing/Faq';
import { AdSense } from '@/components/ads/AdSense';
import { REPO_URL, SITE_URL } from '@/lib/site';
import type { Metadata } from 'next';
import { CTA } from '@/components/landing/CTA';
import { Footer } from '@/components/landing/Footer';

export const metadata: Metadata = { alternates: { canonical: '/' } };

const JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: 'dMessage',
  url: SITE_URL,
  applicationCategory: 'CommunicationApplication',
  operatingSystem: 'Any (web browser)',
  description: 'End-to-end encrypted messaging between Stellar wallets.',
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  sameAs: [REPO_URL],
};

export default function Home() {
  return (
    <main id="main-content" className="flex flex-col">
      <AdSense />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD).replace(/</g, '\\u003c') }}
      />
      <HeroScene />
      <Marquee />
      <Features />
      <HowItWorks />
      <Contracts />
      <Faq />
      <CTA />
      <Footer />
    </main>
  );
}
