'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { loadVendorPage, saveVendor, type VendorPage } from '../../lib/app/vendor-cards';
import { AppHeader } from '../app/app-header';
import { EmptyState } from '../app/empty-state';
import { ReviewList } from './reviews';
import { VendorCard, VendorCardSkeleton } from './vendor-card';
import { WorkPhotos } from './work-photos';

/** A vendor as buyers see them: the card, past work and ratings. */
export function VendorPageView({ vendorId }: { vendorId: string }) {
  const [page, setPage] = useState<VendorPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [end, setEnd] = useState(false);

  const load = useCallback(async () => {
    const res = await loadVendorPage(vendorId);
    if (!res.ok) return setError(res.error);
    setError(null);
    setPage(res.data);
    setEnd(res.data.reviews.length < 10);
  }, [vendorId]);
  useEffect(() => {
    void load();
  }, [load]);

  const older = async () => {
    const last = page?.reviews.at(-1);
    if (!page || !last) return;
    const res = await loadVendorPage(vendorId, last.at);
    if (!res.ok) return setError(res.error);
    setPage({ ...page, reviews: [...page.reviews, ...res.data.reviews] });
    setEnd(res.data.reviews.length < 10);
  };
  const save = async (on: boolean) => {
    if (!page) return;
    setPage({ ...page, card: { ...page.card, saved: on } });
    const res = await saveVendor(vendorId, on);
    if (!res.ok) {
      setError(res.error);
      setPage({ ...page, card: { ...page.card, saved: !on } });
    }
  };

  return (
    <div className="mx-auto max-w-3xl">
      <div className="lg:hidden"><AppHeader title={page?.card.name ?? 'Vendor'} subtitle="Past work and ratings" /></div>
      <div className="space-y-6 px-4 py-5 lg:px-0">
        {error && !page ? <EmptyState title="We could not open this vendor" description={error} action={<Button type="button" variant="secondary" onClick={() => void load()}>Try again</Button>} /> : null}
        {!page && !error ? <div aria-busy="true" aria-label="Loading vendor"><VendorCardSkeleton /></div> : null}
        {page ? (
          <>
            <VendorCard card={{ ...page.card, pitch: null }} link={false} onSave={(on) => void save(on)}>
              {page.about ? <p className="mt-3 whitespace-pre-line break-words text-sm text-foreground">{page.about}</p> : null}
            </VendorCard>
            {error ? <p role="alert" className="text-sm font-semibold text-danger">{error}</p> : null}
            <section aria-labelledby="vendor-work" className="space-y-3">
              <h2 id="vendor-work" className="text-lg font-extrabold text-foreground">Past work</h2>
              <WorkPhotos vendorId={vendorId} />
            </section>
            <section aria-labelledby="vendor-ratings" className="space-y-3">
              <h2 id="vendor-ratings" className="text-lg font-extrabold text-foreground">Ratings</h2>
              <ReviewList reviews={page.reviews} />
              {!end && page.reviews.length ? <Button type="button" variant="secondary" className="w-full" onClick={() => void older()}>Show older ratings</Button> : null}
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}
