'use client';

import { useEffect, useState } from 'react';
import { fetchCancelLine } from '../../lib/app/cancel-cost';
import { authClient } from '../../lib/auth/supabase-auth';

/** What a cancellation costs and returns, read from the server before the button that cancels. */
export function CancelCost({ bookingId }: { bookingId: string }) {
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    const client = authClient();
    if (!client) return;
    let live = true;
    void fetchCancelLine(client, bookingId).then((next) => {
      if (live) setLine(next);
    });
    return () => {
      live = false;
    };
  }, [bookingId]);
  return (
    <p role="status" className="text-sm font-semibold text-foreground">
      {line ?? 'Working out what you get back…'}
    </p>
  );
}
