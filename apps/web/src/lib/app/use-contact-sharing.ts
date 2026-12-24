'use client';

import { useEffect, useState } from 'react';
import { fetchContactSharing } from './contact-sharing';

/**
 * True while phone numbers and the address may be shared in this chat. Asked again when a message arrives
 * (the visit card follows a payment) and when the window is focused (a cancellation posts no message).
 */
export function useContactSharing(conversationId: string | null, messageCount: number): boolean {
  const [open, setOpen] = useState<{ id: string; open: boolean } | null>(null);

  useEffect(() => {
    if (!conversationId) return;
    let cancelled = false;
    const load = () =>
      void fetchContactSharing(conversationId).then((value) => {
        if (!cancelled) setOpen({ id: conversationId, open: value });
      });
    load();
    window.addEventListener('focus', load);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', load);
    };
  }, [conversationId, messageCount]);

  return open !== null && open.id === conversationId && open.open;
}
