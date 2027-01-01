'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { loadMyReviews, type VendorPage, type VendorReview } from '../../lib/app/vendor-cards';
import { ReviewList } from './reviews';
import Link from 'next/link';
import { RatingLine, VendorCard, VendorCardSkeleton, vendorHref } from './vendor-card';

/** "How buyers see you": the same card buyers get. `live` is false before approval, when no buyer can open the page. */
export function VendorPreview({ page, error, live }: { page: VendorPage | null; error: string | null; live: boolean }) {
  return (
    <section aria-labelledby="preview-title" className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h2 id="preview-title" className="text-base font-extrabold text-foreground">How buyers see you</h2>
        {page && live ? <Link href={vendorHref(page.card.vendor_id)} className="inline-flex min-h-11 items-center rounded-lg text-sm font-bold text-orange-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">Preview</Link> : null}
      </div>
      {page ? <VendorCard card={page.card} link={false} /> : error ? <p className="text-sm text-muted-foreground">{error}</p> : <VendorCardSkeleton />}
      <p className="text-xs text-muted-foreground">Buyers see your price on their own request only. They never see your phone number before they pay, and you never see other vendors&apos; prices.</p>
    </section>
  );
}

/** Ratings buyers left, with room for one answer to each. */
export function VendorRatings() {
  const [data, setData] = useState<{ rating: VendorPage['card']['rating']; reviews: VendorReview[] } | null>(null);
  const [more, setMore] = useState(false);
  const load = useCallback(async () => {
    const res = await loadMyReviews();
    if (!res.ok) return;
    setData(res.data);
    setMore(res.data.reviews.length === 20);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  if (!data) return null;
  const older = async () => {
    const res = await loadMyReviews(data.reviews.at(-1)?.at ?? null);
    if (!res.ok) return;
    setData({ ...data, reviews: [...data.reviews, ...res.data.reviews] });
    setMore(res.data.reviews.length === 20);
  };
  return (
    <section aria-labelledby="my-ratings" className="space-y-3 rounded-[1.75rem] border border-border/60 bg-card p-5 shadow-sm">
      <h2 id="my-ratings" className="text-lg font-extrabold text-foreground">Your ratings</h2>
      <RatingLine rating={data.rating} />
      <ReviewList reviews={data.reviews} onReplied={() => void load()} />
      {more ? <Button type="button" variant="secondary" className="w-full" onClick={() => void older()}>Show older ratings</Button> : null}
    </section>
  );
}
