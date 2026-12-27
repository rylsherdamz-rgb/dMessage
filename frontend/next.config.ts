import type { NextConfig } from "next";
import * as fs from 'node:fs';
import * as path from 'node:path';
import { APP_ROUTES } from './src/lib/site';

const deploymentPath = path.resolve(process.cwd(), '..', 'deployment.json');

let env: Record<string, string> = {};

try {
  const dep = JSON.parse(fs.readFileSync(deploymentPath, 'utf-8'));
  env = {
    NEXT_PUBLIC_CONTRACT_USER_REGISTRY: dep.contracts.user_registry.id,
    NEXT_PUBLIC_CONTRACT_SOCIAL_GRAPH: dep.contracts.social_graph.id,
    NEXT_PUBLIC_CONTRACT_MESSAGES: dep.contracts.messages.id,
    NEXT_PUBLIC_STELLAR_NETWORK: 'testnet',
    NEXT_PUBLIC_SOROBAN_RPC: 'https://soroban-testnet.stellar.org'
  };
} catch (error) {
  // A malformed deployment manifest would otherwise make production silently
  // fall back to testnet defaults, leaving the client and relayer on different
  // networks. Local development can still provide the values through .env.local.
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`Unable to load deployment.json: ${(error as Error).message}`);
  }
  console.warn(`Unable to load deployment.json: ${(error as Error).message}`);
}

const isDev = process.env.NODE_ENV !== 'production';
const rpcOrigin = new URL(
  env.NEXT_PUBLIC_SOROBAN_RPC ??
    process.env.NEXT_PUBLIC_SOROBAN_RPC ??
    'https://soroban-testnet.stellar.org',
).origin;

/**
 * CSP for the routes that show decrypted messages or hold keys. It blocks every
 * third-party script and limits where data can be sent, so an injected script has
 * no easy way to load more code or exfiltrate keys. 'unsafe-inline' is needed for
 * Next's inline bootstrap on statically rendered pages.
 */
const appCsp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval' https://va.vercel-scripts.com" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://stellar.creit.tech",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  `connect-src 'self' ${rpcOrigin} https://gateway.pinata.cloud${isDev ? ' ws:' : ''}`,
  "worker-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** Public pages run AdSense, which needs open script/frame sources. */
const publicCsp = [
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: publicCsp },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  // Conversation URLs contain the peer's address; never send paths cross-origin.
  { key: 'Referrer-Policy', value: 'strict-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  // Wallets that open a popup need window.opener, hence allow-popups.
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(self), microphone=(self), geolocation=(), payment=(), browsing-topics=()',
  },
];

const nextConfig: NextConfig = {
  env,
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // Later entries override earlier ones for the same header.
      ...APP_ROUTES.map((route) => ({
        source: `${route}/:path*`,
        headers: [{ key: 'Content-Security-Policy', value: appCsp }],
      })),
    ];
  },
};

export default nextConfig;
