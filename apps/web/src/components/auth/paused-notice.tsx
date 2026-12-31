'use client';

import { useToast } from '@askalert/ui';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { PAUSED } from '../../lib/auth/paused-events';

/** Says which day a paused feature opens again, and links to where the person can ask us to look again. */
export function PausedNotice() {
  const { toast } = useToast();
  const router = useRouter();
  const pathname = usePathname() || '/';
  useEffect(() => {
    const tell = (event: Event) => toast({
      title: String((event as CustomEvent<unknown>).detail), tone: 'warning', durationMs: 9000,
      action: { label: 'Appeal', onClick: () => router.push(pathname.startsWith('/vendor') ? '/vendor/account/#paused' : '/app/account/#paused') },
    });
    window.addEventListener(PAUSED, tell);
    return () => window.removeEventListener(PAUSED, tell);
  }, [toast, router, pathname]);
  return null;
}
