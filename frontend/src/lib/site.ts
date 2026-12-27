/** Canonical public URL, used for SEO metadata, the sitemap and invite links. */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL ?? 'https://dmessage.vercel.app'
).replace(/\/$/, '');

export const REPO_URL = 'https://github.com/rylsherdamz-rgb/dMessage';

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
