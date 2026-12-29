'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { loadSavedVendors, saveVendor, type VendorCardData } from '../../lib/app/vendor-cards';
import { VendorCard, VendorCardSkeleton, vendorHref } from '../vendor-card/vendor-card';
import { EmptyState } from './empty-state';

export function SavedVendorsView() {
  const [items, setItems] = useState<VendorCardData[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await loadSavedVendors();
    setError(res.ok ? null : res.error);
    setItems(res.ok ? res.data : []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // A heart taken off stays on the page until it is left, so a slip can be undone.
  const save = async (card: VendorCardData, on: boolean) => {
    const put = (value: boolean) => setItems((now) => (now ?? []).map((c) => (c.vendor_id === card.vendor_id ? { ...c, saved: value } : c)));
    put(on);
    const res = await saveVendor(card.vendor_id, on);
    if (!res.ok) {
      put(!on);
      setError(res.error);
    }
  };

  return (
    <div className="mx-auto max-w-3xl">
      <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Favourites</p>
      <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Saved vendors</h1>
      <p className="mt-2 text-sm text-muted-foreground">Vendors you liked, ready for next time.</p>
      {error ? <p role="alert" className="mt-5 rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm text-danger">{error}</p> : null}
      <div className="mt-6">
        {items === null ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-busy="true" aria-label="Loading saved vendors"><VendorCardSkeleton /><VendorCardSkeleton /></div>
        ) : items.length === 0 && !error ? (
          <EmptyState title="No saved vendors yet" description="Tap the heart on a vendor you like and they will be here next time." action={<Button href="/app/">Browse categories</Button>} />
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {items.map((card) => (
              <li key={card.vendor_id}><VendorCard card={card} onSave={(on) => void save(card, on)} actions={<Button href={vendorHref(card.vendor_id)} variant="secondary" className="w-full">See work and ratings</Button>} /></li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
