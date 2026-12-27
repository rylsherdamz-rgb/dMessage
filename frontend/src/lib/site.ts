/** Canonical public URL, used for SEO metadata, the sitemap and invite links. */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL ?? 'https://dmessage.vercel.app'
).replace(/\/$/, '');

export const REPO_URL = 'https://github.com/rylsherdamz-rgb/dMessage';

/**
 * Search and link-preview metadata for one public page. Next.js replaces
 * `openGraph` and `twitter` as a whole, so every page has to repeat all of it.
 */
export function pageMetadata(path: string, title: string, description: string) {
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      title,
      description,
      url: path,
      siteName: 'dMessage',
      type: 'website' as const,
      locale: 'en_US',
      images: ['/opengraph-image'],
    },
    twitter: {
      card: 'summary_large_image' as const,
      title,
      description,
      images: ['/opengraph-image'],
    },
  };
}

/** Ed25519 account address, e.g. GABC… */
export function isStellarAddress(value: string): boolean {
  return /^G[A-Z2-7]{55}$/.test(value);
}

export function inviteUrl(address: string): string {
  return `${window.location.origin}/invite/${address}`;
}

/**
 * Routes that show decrypted messages or manage keys. They get the strict CSP
 * and never load ads. Plain strings so next.config.ts can import this file.
 */
export const APP_ROUTES = [
  '/dashboard',
  '/conversation',
  '/archive',
  '/settings',
  '/onboarding',
  '/invite',
];

export function isAppRoute(pathname: string): boolean {
  return APP_ROUTES.some((r) => pathname === r || pathname.startsWith(`${r}/`));
}
