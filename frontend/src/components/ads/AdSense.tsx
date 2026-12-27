'use client';

import { useLayoutEffect } from 'react';
import Script from 'next/script';

export const ADS_LOADED = 'dmAdsLoaded';

/** Google AdSense. Render on public content pages only, never in the app. */
export function AdSense() {
  // Flag on mount, not on load: a script still downloading would otherwise
  // finish inside the app after a quick navigation.
  useLayoutEffect(() => {
    document.documentElement.dataset[ADS_LOADED] = '1';
  }, []);
  return (
    <Script
      id="adsense"
      async
      src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-9036167200642924"
      crossOrigin="anonymous"
      strategy="afterInteractive"
    />
  );
}
