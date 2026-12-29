'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { loadMyCard, loadMyReviews, type VendorPage, type VendorReview } from '../../lib/app/vendor-cards';
import { ReviewList } from './reviews';
import { RatingLine, VendorCard, VendorCardSkeleton } from './vendor-card';

/** "How buyers see you": the same card buyers get. */
export function VendorPreview() {
  const [page, setPage] = useState<VendorPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void loadMyCard().then((res) => (res.ok ? setPage(res.data) : setError(res.error)));
  }, []);
  return (
    <section aria-labelledby="preview-title" className="space-y-3">
      <h2 id="preview-title" className="text-lg font-extrabold text-foreground">How buyers see you</h2>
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
