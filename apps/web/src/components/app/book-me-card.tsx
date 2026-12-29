'use client';

/** "Book me on AskAlert": the vendor's link for customers they already have. Shared by the vendor themselves. */
import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { bookMeMessage, bookMeUrl, loadMyBookMe } from '../../lib/app/direct-vendor';
import { waShare } from '../../lib/plug/my-code';

export function BookMeCard() {
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let live = true;
    void loadMyBookMe().then((id) => live && setVendorId(id));
    return () => {
      live = false;
    };
  }, []);
  if (!vendorId) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(bookMeUrl(vendorId));
      setNotice('Link copied.');
    } catch {
      setNotice('We could not copy it. Use the WhatsApp button instead.');
    }
  };
  return (
    <section aria-labelledby="book-me" className="space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-5">
      <h2 id="book-me" className="text-sm font-extrabold text-foreground">Book me on AskAlert</h2>
      <p className="text-sm text-muted-foreground">Send this to customers you already have. Their request comes to you only. It is separate from your invite code and does not count on your track.</p>
      <div className="grid grid-cols-2 gap-2">
        <Button className="min-h-11" variant="secondary" href={waShare(bookMeMessage(vendorId))} target="_blank" rel="noopener noreferrer">WhatsApp</Button>
        <Button className="min-h-11" variant="secondary" onClick={() => void copy()}>Copy link</Button>
      </div>
      <p role="status" aria-live="polite" className="text-sm text-muted-foreground">{notice}</p>
    </section>
  );
}
