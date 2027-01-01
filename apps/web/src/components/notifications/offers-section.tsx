'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { loadOffers, offersCap, saveOffers, type Offers } from '../../lib/app/announcements';
import { useAppLimit } from '../../lib/app/app-limits';

/** Offers and news: off until the person turns it on, and the same for buyer and vendor mode. Hidden when the server cannot answer. */
export function OffersSection({ data, renderSwitch }: { data?: Offers; renderSwitch: (props: { checked: boolean; label: string; onChange: (next: boolean) => void }) => ReactNode }) {
  const [offers, setOffers] = useState<Offers | null>(data ?? null);
  const [failed, setFailed] = useState(false);
  const cap = offersCap(useAppLimit('announcement_whatsapp_days'));
  useEffect(() => { if (!data) void loadOffers().then(setOffers); }, [data]);
  if (!offers) return null;
  const change = async (channel: keyof Offers, on: boolean) => {
    const before = offers;
    setOffers({ ...offers, [channel]: on });
    const saved = await saveOffers(channel, on);
    setFailed(!saved);
    setOffers(saved ?? before);
  };
  return (
    <section aria-label="Offers and news" className="rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
      <h2 className="text-sm font-bold text-foreground">Offers and news</h2>
      <p className="text-xs text-muted-foreground">Offers, tips and news from AskAlert. Off until you turn it on, and the same in buyer and vendor mode. Notices about your account, or when the service is down, are separate.</p>
      <ul className="mt-2 divide-y divide-border/60 border-t border-border/60">
        {(['whatsapp', 'email'] as const).map((channel) => (
          <li key={channel} className="flex min-h-12 items-center justify-between gap-3 py-1">
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">{channel === 'whatsapp' ? 'WhatsApp' : 'Email'}</p>
              <p className="text-xs text-muted-foreground">{channel === 'whatsapp' ? `${cap} Reply STOP any time.`.trim() : 'Every email has a link to stop them.'}</p>
            </div>
            {renderSwitch({ checked: offers[channel], label: `Offers and news: ${channel === 'whatsapp' ? 'WhatsApp' : 'Email'}`, onChange: (next) => void change(channel, next) })}
          </li>
        ))}
      </ul>
      {failed ? <p role="alert" className="text-xs text-danger">Could not save. Your change was undone. Try again.</p> : null}
    </section>
  );
}
