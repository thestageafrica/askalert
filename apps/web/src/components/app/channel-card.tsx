'use client';

import { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Button, cn } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import { channelHref } from '../../lib/channel';
import { homeCard } from './home-parts';

/** The one invitation to the WhatsApp Channel on a home screen. Following it or closing it puts it away for good, on every phone. */
export function ChannelCard({ place }: { place: 'home' | 'vendor_approved' }) {
  const [gone, setGone] = useState(false);
  if (gone) return null;
  const close = () => {
    setGone(true);
    void (authClient() as unknown as SupabaseClient | null)?.rpc('channel_card_close', { p_place: place });
  };
  return (
    <section aria-labelledby="channel-heading" className={cn(homeCard, 'relative p-5 pr-14')}>
      <h2 id="channel-heading" className="text-base font-extrabold text-foreground">Follow AskAlert on WhatsApp</h2>
      <p className="mt-1 text-sm text-muted-foreground">News and tips from AskAlert, on our WhatsApp Channel.</p>
      <Button variant="secondary" className="mt-3 min-h-11" href={channelHref(place)} target="_blank" rel="noopener" onClick={close}>Follow the Channel</Button>
      <button type="button" onClick={close} aria-label="Close and do not show again" className="absolute right-2 top-2 flex size-11 items-center justify-center rounded-full text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
    </section>
  );
}
