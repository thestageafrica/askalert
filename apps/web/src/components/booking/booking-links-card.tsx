'use client';

import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import { fetchBookingLinks, openBookingChat, type BookingLinks } from '../../lib/app/booking-links-remote';
import { navigateStatic } from '../../lib/app/static-nav';
import type { BookingPlan } from '../../lib/app/booking-plan';

/** Chat with the other side, and (for the vendor) back to the lead. The channel is the lead's own; it is reused. */
export function BookingLinksCard({ plan }: { plan: BookingPlan }) {
  const [links, setLinks] = useState<BookingLinks | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bookingId = plan.booking_id;

  useEffect(() => {
    const client = authClient();
    if (!client) return;
    let cancelled = false;
    void fetchBookingLinks(client, bookingId).then((l) => {
      if (!cancelled) setLinks(l);
    });
    return () => {
      cancelled = true;
    };
  }, [bookingId]);

  const isVendor = plan.caller_role === 'vendor';
  if (plan.caller_role === 'admin') return null;

  const openChat = async () => {
    const client = authClient();
    if (!client) return;
    setBusy(true);
    setError(null);
    const id = links?.conversationId ?? (await openBookingChat(client, bookingId));
    setBusy(false);
    if (!id) {
      setError('Could not open the chat. Please try again.');
      return;
    }
    navigateStatic(isVendor ? `/vendor/chat/open/?id=${encodeURIComponent(id)}` : `/app/chat/open/?id=${encodeURIComponent(id)}`);
  };

  return (
    <section aria-label="Chat and lead" className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <h2 className="text-xs font-bold uppercase tracking-wide text-orange-text">Talk to the {isVendor ? 'buyer' : 'vendor'}</h2>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" className="min-h-11" loading={busy} onClick={() => void openChat()}>
          Open chat
        </Button>
        {isVendor && links?.leadId ? (
          <Button href={`/vendor/leads/?lead=${encodeURIComponent(links.leadId)}`} variant="secondary" className="min-h-11">
            View lead
          </Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
