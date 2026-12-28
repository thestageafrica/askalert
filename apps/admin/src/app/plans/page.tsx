'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Plans moved to "Pricing and plans". Old links and bookmarks still land there. */
export default function PlansPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/pricing/');
  }, [router]);
  return <p className="text-sm text-muted-foreground">Opening Pricing and plans…</p>;
}
