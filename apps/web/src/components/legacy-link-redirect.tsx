'use client';

import { useEffect } from 'react';
import { legacyRedirectTarget } from '../lib/legacy-links';

/** On the 404 page: a link sent before the site moved to query-string pages is sent to the page that exists now. */
export function LegacyLinkRedirect() {
  useEffect(() => {
    const target = legacyRedirectTarget(window.location.pathname, window.location.search);
    if (target) {
      window.location.replace(target);
    }
  }, []);
  return null;
}
