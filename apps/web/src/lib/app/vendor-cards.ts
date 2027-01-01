/** The vendor card: what a buyer sees about a vendor, how cards are ordered, and what the request page says while vendors answer. */
import { countOf } from '@askalert/core';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';
import { compressChatImage } from './chat-media';
import { bucketStore } from './media-links';

export const PORTFOLIO_BUCKET = 'vendor-portfolio';

const ratingSchema = z.object({ count: z.number().int(), stars: z.number().nullable(), average: z.number().nullable(), is_new: z.boolean() });
export type VendorRating = z.infer<typeof ratingSchema>;

/** What a vendor offers, by category. Null: everything in it. */
export const offersSchema = z.record(z.array(z.string()).nullable());
export type Offers = z.infer<typeof offersSchema>;

export const vendorCardSchema = z.object({
  vendor_id: z.string(),
  name: z.string(),
  avatar_url: z.string().nullable(),
  checked: z.object({ identity: z.boolean(), business: z.boolean() }),
  rating: ratingSchema,
  jobs_done: z.number().int(),
  areas: z.array(z.string()),
  reply_minutes: z.number().nullable(),
  open_today: z.boolean(),
  pitch: z.string().nullable(),
  work_photos: z.number().int(),
  work_cover: z.string().nullable(),
  in_area: z.boolean().optional(),
  area_name: z.string().nullable().optional(),
  saved: z.boolean().default(false),
  shortlisted: z.boolean().default(false),
  /** Only on the saved list. */
  can_ask: z.boolean().optional(),
  saved_at: z.string().optional(),
  offers: offersSchema.optional(),
  area_slugs: z.array(z.string()).optional(),
});
export type VendorCardData = z.infer<typeof vendorCardSchema>;

const directSchema = z.object({
  vendor_id: z.string(), name: z.string(), asked_at: z.string(), opened_at: z.string().nullable(), state: z.enum(['waiting', 'late', 'declined', 'answered']),
});
/** A request that went to one vendor only, and where that stands. */
export type DirectState = z.infer<typeof directSchema>;

const boardSchema = z.object({
  direct: directSchema.nullish(),
  asked: z.number().int(), answered: z.number().int(), declined: z.number().int(), withdrew: z.number().int(), lifecycle: z.string(), cards: z.array(vendorCardSchema),
});
export type VendorBoard = z.infer<typeof boardSchema>;

const reviewSchema = z.object({
  id: z.string(), rating: z.number().int(), tags: z.array(z.string()), comment: z.string(), by: z.string(), reply: z.string().nullable(), at: z.string(), edited: z.boolean(),
});
export type VendorReview = z.infer<typeof reviewSchema>;
const pageSchema = z.object({ card: vendorCardSchema, about: z.string(), services: z.array(z.string()), reviews: z.array(reviewSchema),
  can_ask: z.boolean().optional(), offers: offersSchema.optional(), joined: z.string().optional() });
export type VendorPage = z.infer<typeof pageSchema>;
const mineSchema = z.object({ rating: ratingSchema, reviews: z.array(reviewSchema) });
const ownReviewSchema = z.object({
  id: z.string(), rating: z.number().int(), comment: z.string(), tags: z.array(z.string()), reply: z.string().nullable(), hidden: z.boolean(), edit_until: z.string().nullable(),
}).nullable();
export type OwnReview = NonNullable<z.infer<typeof ownReviewSchema>>;

const photoSchema = z.object({ id: z.string(), path: z.string(), thumb: z.string(), caption: z.string(), alt: z.string(), category: z.string().nullable() });
export type WorkPhoto = z.infer<typeof photoSchema>;
const photosSchema = z.object({ total: z.number().int(), images: z.array(photoSchema) });
const ownPhotoSchema = photoSchema.extend({
  path: z.string().nullable(), thumb: z.string().nullable(), cover: z.boolean(), hidden: z.boolean(),
  status: z.enum(['scanning', 'clean', 'rejected', 'not_scanned', 'review']), reason: z.string().nullable(),
});
export type OwnPhoto = z.infer<typeof ownPhotoSchema>;
const ownPhotosSchema = z.object({ approved: z.boolean(), max: z.number().int(), categories: z.array(z.string()), images: z.array(ownPhotoSchema) });
export type OwnPhotos = z.infer<typeof ownPhotosSchema>;

export const REVIEW_TAGS: ReadonlyArray<{ value: string; label: string; good: boolean }> = [
  { value: 'on_time', label: 'On time', good: true },
  { value: 'good_work', label: 'Good work', good: true },
  { value: 'friendly', label: 'Friendly', good: true },
  { value: 'fair_price', label: 'Fair price', good: true },
  { value: 'clean', label: 'Left it clean', good: true },
  { value: 'clear_messages', label: 'Easy to reach', good: true },
  { value: 'late', label: 'Came late', good: false },
  { value: 'poor_work', label: 'Work was not good', good: false },
  { value: 'untidy', label: 'Left a mess', good: false },
  { value: 'hard_to_reach', label: 'Hard to reach', good: false },
];
export const tagLabel = (value: string): string => REVIEW_TAGS.find((t) => t.value === value)?.label ?? '';

const ERRORS: ReadonlyArray<[RegExp, string]> = [
  [/review_exists/, 'You already rated this job.'],
  [/not_completed/, 'You can rate the vendor once the job is done.'],
  [/edit_closed/, 'The time to change this rating has passed.'],
  [/review_hidden/, 'AskAlert took this rating down, so it cannot be changed.'],
  [/comment_too_long|reply_invalid/, 'That text is too long or too short.'],
  [/already_replied/, 'You already replied to this rating.'],
  [/vendor_not_found/, 'This vendor is not on AskAlert right now.'],
  [/vendor_not_approved/, 'You can add work photos once your profile is approved.'],
  [/photo_limit/, 'You have reached the most photos you can have. Remove one to add another.'],
  [/photo_rate_limited/, 'That is a lot of photos at once. Try again in an hour.'],
  [/photo_type/, 'Use a JPEG, PNG or WebP photo.'],
  [/category_invalid/, 'Choose a category you offer.'],
  [/not_signed_in|JWT/, 'Please sign in again.'],
];
const say = (message: string) => ERRORS.find(([re]) => re.test(message))?.[1] ?? 'That did not work. Please try again.';

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
async function ask<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, fn: string, args: Record<string, unknown> = {}): Promise<Result<T>> {
  const client = authClient() as unknown as SupabaseClient | null;
  if (!client) return { ok: false, error: 'Please sign in to continue.' };
  const { data, error } = await client.rpc(fn, args);
  if (error) return { ok: false, error: say(error.message) };
  const parsed = schema.safeParse(data);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, error: say('') };
}
const done = z.object({ ok: z.boolean() }).passthrough();

export const loadBoard = (requestId: string) => ask(boardSchema, 'buyer_request_vendors', { p_request_id: requestId });
export const loadVendorPage = (vendorId: string, before: string | null = null) => ask(pageSchema, 'vendor_public_page', { p_vendor: vendorId, p_before: before });
export const loadMyCard = () => ask(pageSchema, 'vendor_my_card');
export const loadMyReviews = (before: string | null = null) => ask(mineSchema, 'vendor_my_reviews', { p_before: before });
export const loadWorkPhotos = (vendorId: string, offset = 0) => ask(photosSchema, 'vendor_portfolio_page', { p_vendor: vendorId, p_offset: offset });
export const loadMyPhotos = () => ask(ownPhotosSchema, 'portfolio_mine');
export const loadSavedVendors = () => ask(z.array(vendorCardSchema), 'buyer_saved_vendors');
export const loadOwnReview = (bookingId: string) => ask(ownReviewSchema, 'buyer_booking_review', { p_booking_id: bookingId });
export const saveVendor = (vendorId: string, on: boolean) => ask(done, 'buyer_save_vendor', { p_vendor: vendorId, p_on: on });
export const shortlistVendor = (requestId: string, vendorId: string, on: boolean) => ask(done, 'buyer_shortlist_vendor', { p_request_id: requestId, p_vendor: vendorId, p_on: on });
export const replyToReview = (id: string, text: string) => ask(done, 'vendor_reply_review', { p_review_id: id, p_reply: text });
export const removeWorkPhoto = (id: string) => ask(done, 'portfolio_remove', { p_image: id });
export const saveWorkPhotos = (images: readonly OwnPhoto[]) => ask(done, 'portfolio_save', {
  p_images: images.map((i) => ({ id: i.id, caption: i.caption, alt: i.alt, category: i.category, cover: i.cover, hidden: i.hidden })),
});
/** The buyer's chat with one vendor about one request. Contact details stay masked there until a booking is paid. */
export async function chatWithVendor(requestId: string, vendorId: string): Promise<Result<string>> {
  const res = await ask(z.object({ conversation_id: z.string() }), 'conversation_ensure_buyer_vendor', { p_request_id: requestId, p_vendor_profile_id: vendorId });
  return res.ok ? { ok: true, data: res.data.conversation_id } : res;
}

type RatingInput = { rating: number; comment: string; tags: string[] };
export const sendRating = (target: { bookingId?: string; inspectionBookingId?: string }, input: RatingInput) =>
  ask(z.object({ review_id: z.string() }), 'buyer_submit_review', {
    p_booking_id: target.bookingId ?? null, p_rating: input.rating, p_comment: input.comment, p_inspection_booking_id: target.inspectionBookingId ?? null, p_tags: input.tags,
  });
export const editRating = (id: string, input: RatingInput) => ask(done, 'buyer_edit_review', { p_review_id: id, p_rating: input.rating, p_comment: input.comment, p_tags: input.tags });

/** Draws the photo again (no location data), uploads it and hands it over to be checked. Null when it worked. */
export async function addWorkPhoto(file: File): Promise<string | null> {
  const small = await compressChatImage(file, 0, 'portfolio_image_mb');
  if (!small.ok) return small.error;
  const slot = await ask(z.object({ image_id: z.string(), path: z.string() }), 'portfolio_start', { p_content_type: small.mime });
  if (!slot.ok) return slot.error;
  const up = await bucketStore(PORTFOLIO_BUCKET)?.upload(slot.data.path, small.blob, { contentType: small.mime, upsert: false });
  if (!up || up.error) return 'The photo did not arrive. Please try again.';
  const sent = await ask(done, 'portfolio_submit', { p_image: slot.data.image_id });
  if (!sent.ok) return sent.error;
  return sent.data.ok ? null : 'That photo is too large.';
}

// ── How a card reads ────────────────────────────────────────────────────────

/** Only what AskAlert really looked at, in plain words. Null when nothing was. */
export function checkedLabel(card: Pick<VendorCardData, 'checked'>): string | null {
  if (card.checked.identity && card.checked.business) return 'ID and business checked';
  if (card.checked.identity) return 'ID checked';
  return card.checked.business ? 'Business checked' : null;
}

export function ratingText(r: VendorRating): string {
  if (r.average !== null) return `${r.average.toFixed(1)} (${countOf(r.count, 'rating')})`;
  return r.count === 0 ? 'New on AskAlert' : `New on AskAlert (${r.count} ${r.count === 1 ? 'rating' : 'ratings'})`;
}

export function replyText(minutes: number | null): string | null {
  if (minutes === null) return null;
  if (minutes < 60) return `Usually replies in ${Math.max(1, Math.round(minutes))} min`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `Usually replies in ${hours} ${hours === 1 ? 'hour' : 'hours'}` : 'Usually replies in a day or more';
}

/** The filter leaves "[number hidden]" in public text. Here it reads as dots. */
export const softMarks = (text: string): string => text.replace(/\[(?:[a-z]+ )?hidden\]/gi, '•••');

export type SavedSort = 'recent' | 'rating' | 'reply';
export const SAVED_SORTS: ReadonlyArray<{ value: SavedSort; label: string }> = [{ value: 'recent', label: 'Recently saved' }, { value: 'rating', label: 'Rating' }, { value: 'reply', label: 'Fastest replies' }];
/** Newest first as the server gives them; a vendor with no rating or no reply time yet comes last. */
export function sortSaved(cards: readonly VendorCardData[], sort: SavedSort): VendorCardData[] {
  if (sort === 'recent') return [...cards];
  const value = (c: VendorCardData) => (sort === 'rating' ? -(c.rating.average ?? -1) : (c.reply_minutes ?? Number.MAX_SAFE_INTEGER));
  return [...cards].sort((a, b) => value(a) - value(b));
}

export function areaText(card: Pick<VendorCardData, 'in_area' | 'area_name' | 'areas'>): string | null {
  if (card.in_area && card.area_name) return `Works in ${card.area_name}`;
  return card.areas.length ? `Works in ${card.areas.slice(0, 2).join(' and ')}` : null;
}

// ── Order and filters ───────────────────────────────────────────────────────

export type SortKey = 'best' | 'price_low' | 'price_high' | 'rating' | 'reply';
export const SORTS: ReadonlyArray<{ value: SortKey; label: string }> = [
  { value: 'best', label: 'Best match' },
  { value: 'price_low', label: 'Price, low to high' },
  { value: 'price_high', label: 'Price, high to low' },
  { value: 'rating', label: 'Rating' },
  { value: 'reply', label: 'Fastest reply' },
];
export type FilterKey = 'rated' | 'work' | 'today' | 'shortlist';
export const FILTERS: ReadonlyArray<{ value: FilterKey; label: string }> = [
  { value: 'rated', label: 'Rated 4 and above' },
  { value: 'work', label: 'Has work photos' },
  { value: 'today', label: 'Open today' },
  { value: 'shortlist', label: 'Shortlisted' },
];

/** Ratings, finished jobs, area and reply time. Price is not part of it, and neither is anything about the buyer's budget. */
export function matchScore(card: VendorCardData | undefined): number {
  if (!card) return 0;
  return (card.rating.average ?? 3.5) * 20 + Math.min(card.jobs_done, 20) + (card.in_area ? 15 : 0) + (card.open_today ? 5 : 0)
    + (card.reply_minutes !== null && card.reply_minutes <= 60 ? 5 : 0) + (card.work_photos ? 3 : 0);
}

type Row = { id: string; vendorId?: string; priceMinor: number };
export function arrange<Q extends Row>(quotes: readonly Q[], cards: ReadonlyMap<string, VendorCardData>, sort: SortKey, filters: ReadonlySet<FilterKey>): Q[] {
  const of = (q: Q) => (q.vendorId ? cards.get(q.vendorId) : undefined);
  const kept = quotes.filter((q) => {
    const c = of(q);
    return (!filters.has('rated') || (c?.rating.average ?? 0) >= 4) && (!filters.has('work') || Boolean(c?.work_photos)) && (!filters.has('today') || c?.open_today === true)
      && (!filters.has('shortlist') || c?.shortlisted === true);
  });
  const by: Record<SortKey, (a: Q, b: Q) => number> = {
    best: (a, b) => matchScore(of(b)) - matchScore(of(a)),
    price_low: (a, b) => a.priceMinor - b.priceMinor,
    price_high: (a, b) => b.priceMinor - a.priceMinor,
    rating: (a, b) => (of(b)?.rating.average ?? 0) - (of(a)?.rating.average ?? 0),
    reply: (a, b) => (of(a)?.reply_minutes ?? Infinity) - (of(b)?.reply_minutes ?? Infinity) || 0,
  };
  // Equal cards keep one fixed order, so the list does not jump when it is read again.
  return kept.sort((a, b) => by[sort](a, b) || a.id.localeCompare(b.id));
}

export type BoardState = 'searching' | 'waiting' | 'first' | 'some' | 'all' | 'expired' | 'none';
export function boardState(board: Pick<VendorBoard, 'asked' | 'answered' | 'lifecycle'> | null, quotes: number): BoardState {
  if (board?.lifecycle === 'EXPIRED') return 'expired';
  if (quotes === 0) {
    if (!board || (board.asked === 0 && board.lifecycle !== 'NEEDS_ADMIN')) return 'searching';
    return board.lifecycle === 'NEEDS_ADMIN' || board.answered >= board.asked ? 'none' : 'waiting';
  }
  if (board && board.asked > 0 && board.answered >= board.asked) return 'all';
  return quotes === 1 ? 'first' : 'some';
}

export function boardWords(state: BoardState, board: Pick<VendorBoard, 'asked' | 'answered'> | null): { title: string; body: string } {
  const count = board && board.asked > 0 ? `${Math.min(board.answered, board.asked)} of ${countOf(board.asked, 'vendor')} ${board.asked === 1 ? 'has' : 'have'} answered` : '';
  switch (state) {
    case 'searching':
      return { title: 'Looking for the right vendors', body: 'We are matching your request with vendors who do this work in your area.' };
    case 'waiting':
      return { title: count, body: 'Vendors are looking at your request. Quotes appear here as they come in, and we will tell you.' };
    case 'first':
      return { title: 'Your first quote is here', body: count ? `${count}. You can choose now or wait for more.` : 'You can choose now or wait for more.' };
    case 'some':
      return { title: count || 'Quotes are coming in', body: 'You can choose now or wait for more.' };
    case 'all':
      return { title: 'Every vendor has answered', body: 'Compare them and choose the one you like.' };
    case 'expired':
      return { title: 'This request has ended', body: 'It ran out of time. You can send it again.' };
    case 'none':
      return { title: 'No vendor is free for this yet', body: 'Try another date or area, or let AskAlert look further for you.' };
  }
}
