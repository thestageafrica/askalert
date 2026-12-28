'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { clubCall, clubDay, clubLoad, reviewsSchema, type ClubReviews, type Tracking } from '../../lib/app/club';
import { addClubImages } from '../../lib/app/club-media';
import { useAppLimit } from '../../lib/app/app-limits';
import { ThumbRow } from './carousel';
import { Stars, panel } from './parts';
import { PhotoPicker } from './photo-picker';

export const area = 'min-h-24 w-full rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Reviews of a product. Only members who collected an order can write one. */
export function ReviewList({ productId, batchId }: { productId: string; batchId: string | null }) {
  const [found, setFound] = useState<ClubReviews | null>(null);
  useEffect(() => {
    void clubLoad(reviewsSchema, 'club_product_reviews', { p_product: productId }).then((res) => setFound(res.data));
  }, [productId]);
  if (!found || found.reviews.length === 0) return null;
  const here = found.reviews.filter((r) => r.batch_id === batchId);
  const earlier = found.reviews.filter((r) => r.batch_id !== batchId);
  return (
    <section className={panel} aria-labelledby="club-reviews">
      <h2 id="club-reviews" className="text-base font-extrabold text-foreground">Reviews</h2>
      {found.average_tenths !== null ? <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground"><Stars tenths={found.average_tenths} /> {(found.average_tenths / 10).toFixed(1)} from {found.count} review{found.count === 1 ? '' : 's'}</p> : null}
      {([['From members who received this shipment', here], ['From members who received an earlier shipment of this product', earlier]] as const).map(([title, list]) => list.length ? (
        <div key={title} className="mt-4">
          <h3 className="text-sm font-bold text-foreground">{title}</h3>
          <ul className="divide-y divide-border/50">
            {list.map((r) => (
              <li key={r.id} className="space-y-2 py-3">
                <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><Stars tenths={r.rating * 10} /> {clubDay(r.at)}{r.mine ? ' · yours' : ''}{r.being_checked ? ' · being checked' : ''}</p>
                {r.text ? <p className="whitespace-pre-line text-sm text-foreground">{r.text}</p> : null}
                <ThumbRow images={r.images} name="Review" />
              </li>
            ))}
          </ul>
        </div>
      ) : null)}
    </section>
  );
}

/** Write or change the review of one collected order. */
export function ReviewForm({ orderId, saved, onSaved }: { orderId: string; saved: Tracking['review']; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(saved?.rating ?? 0);
  const [text, setText] = useState(saved?.text ?? '');
  const [photos, setPhotos] = useState<File[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const most = useAppLimit('club_review_images');
  const limit = most === null ? null : Math.max(0, most - (saved?.images.filter((i) => i.status !== 'rejected').length ?? 0));

  const send = useCallback(async () => {
    setBusy(true);
    const res = await clubCall('club_save_review', { p_order: orderId, p_rating: rating, p_text: text });
    const made = res.data as { review_id: string; filtered: boolean } | null;
    const pictures = made && photos.length ? await addClubImages('review', made.review_id, photos) : null;
    setBusy(false);
    setNotice(res.error ?? pictures ?? (made?.filtered ? 'Saved. Contact details were taken out.' : 'Thank you. Your review is saved.'));
    if (!res.error) {
      setPhotos([]);
      setOpen(false);
      onSaved();
    }
  }, [onSaved, orderId, photos, rating, text]);

  return (
    <div className="space-y-3">
      {saved && !open ? <div className="space-y-2"><p className="flex items-center gap-2 text-sm text-muted-foreground">Your review <Stars tenths={saved.rating * 10} /></p><ThumbRow images={saved.images} name="Your review" /></div> : null}
      {open ? (
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void send(); }}>
          <fieldset>
            <legend className="text-sm font-medium text-foreground">Your rating</legend>
            <div className="flex">
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className="flex size-11 cursor-pointer items-center justify-center rounded-full text-3xl leading-none focus-within:ring-2 focus-within:ring-orange-500">
                  <input type="radio" name={`rating-${orderId}`} className="sr-only" checked={rating === n} onChange={() => setRating(n)} aria-label={`${n} star${n === 1 ? '' : 's'}`} />
                  <span aria-hidden className={cn(n <= rating ? 'text-orange-500' : 'text-border')}>★</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block space-y-1.5 text-sm font-medium text-foreground">What was it like? (optional)
            <textarea className={area} value={text} maxLength={1000} onChange={(event) => setText(event.target.value)} />
          </label>
          <PhotoPicker photos={photos} onChange={setPhotos} limit={limit} />
          <div className="flex flex-wrap gap-2"><Button type="submit" disabled={rating === 0} loading={busy}>Save review</Button><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Close</Button></div>
        </form>
      ) : <Button type="button" variant="secondary" onClick={() => setOpen(true)}>{saved ? 'Change your review' : 'Write a review'}</Button>}
      {notice ? <p role="status" className="text-sm font-semibold text-foreground">{notice}</p> : null}
    </div>
  );
}
