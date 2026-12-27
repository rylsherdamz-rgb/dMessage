'use client';

import { useLayoutEffect } from 'react';
import { usePathname } from 'next/navigation';
import { isAppRoute } from '@/lib/site';
import { ADS_LOADED } from './AdSense';

// The security policy belongs to the document, so where it was loaded matters.
const loadedOnPublicPage = typeof window !== 'undefined' && !isAppRoute(window.location.pathname);

/**
 * Client-side navigation keeps the current document. Coming from a public page,
 * the app would run under that page's loose CSP, possibly beside an ad script and
 * next to decrypted messages. Entering an app route therefore forces a fresh
 * document, which has no ad script and is served with the strict CSP.
 */
export function AdGuard() {
  const pathname = usePathname();
  useLayoutEffect(() => {
    if (
      isAppRoute(pathname) &&
      (loadedOnPublicPage || document.documentElement.dataset[ADS_LOADED])
    ) {
      window.location.reload();
    }
  }, [pathname]);
  return null;
}
