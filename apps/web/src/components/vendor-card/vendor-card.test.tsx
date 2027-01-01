import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { OwnPhoto, VendorCardData } from '../../lib/app/vendor-cards';
import type { Quote } from '../../lib/app/types';

vi.stubGlobal('React', React);
const { VendorCard } = await import('./vendor-card');
const { QuotesBoard } = await import('./quotes-board');
const { RatingForm } = await import('./rating-form');
const { ReviewList } = await import('./reviews');
const { PhotoGrid } = await import('./work-photos');
const { movePhoto, photoState } = await import('./portfolio-manager');

const card: VendorCardData = {
  vendor_id: 'v1', name: 'Bola Repairs', avatar_url: null, checked: { identity: true, business: false }, rating: { count: 9, stars: 4.4, average: 4.4, is_new: false },
  jobs_done: 12, areas: ['Lekki Phase 1'], in_area: true, area_name: 'Lekki Phase 1', reply_minutes: 20, open_today: true, pitch: 'Fast and tidy', work_photos: 3, work_cover: null, saved: true, shortlisted: false,
};
const quote = (id: string, vendorId: string): Quote => ({ id, vendorId, vendorAlias: vendorId, verified: true, priceMinor: 2_500_000, availability: 'Tomorrow', rating: 0, reason: '' });
const html = (node: React.ReactElement) => renderToStaticMarkup(node);

describe('vendor card', () => {
  it('shows the facts, and what was checked in plain words', () => {
    const out = html(<VendorCard card={card} onSave={() => undefined} />);
    for (const text of ['Bola Repairs', '4.4 (9 ratings)', 'ID checked', '12 jobs done', 'Works in Lekki Phase 1', 'Usually replies in 20 min', 'Open today', 'Fast and tidy']) expect(out).toContain(text);
    expect(out).toContain('aria-pressed="true"');
    expect(out).toMatch(/\/app\/vendor\/?\?id=v1/);
  });
  it('claims nothing for a vendor who has nothing yet', () => {
    const out = html(<VendorCard card={{ ...card, checked: { identity: false, business: false }, rating: { count: 0, stars: null, average: null, is_new: true }, jobs_done: 0, open_today: false, reply_minutes: null }} />);
    expect(out).toContain('New on AskAlert');
    for (const text of ['checked', 'jobs done', 'Open today', 'replies', '★']) expect(out).not.toContain(text);
  });
});

describe('quotes board', () => {
  const board = { asked: 5, answered: 2, declined: 0, withdrew: 1, lifecycle: 'MATCHING', cards: [card] };
  it('has the actions on each card, and compare only when there is more than one', () => {
    const one = html(<QuotesBoard requestId="r" quotes={[quote('q1', 'v1')]} board={board} onSelect={() => undefined} onBoard={() => undefined} />);
    for (const text of ['2 of 5 vendors have answered', 'Select this vendor', 'View work (3)', 'Chat first', 'Add to shortlist', 'One vendor took their quote back']) expect(one).toContain(text);
    expect(one).not.toContain('Sort by');
    const two = html(<QuotesBoard requestId="r" quotes={[quote('q1', 'v1'), quote('q2', 'v2')]} board={board} onSelect={() => undefined} onBoard={() => undefined} />);
    for (const text of ['Sort by', 'Best match', 'Rated 4 and above', 'none of them sees your budget']) expect(two).toContain(text);
  });
  it('gives a next step when nobody is free', () => {
    const none = html(<QuotesBoard requestId="r" quotes={[]} board={{ ...board, answered: 5, withdrew: 0, cards: [] }} onSelect={() => undefined} onBoard={() => undefined} />);
    expect(none).toContain('No vendor is free for this yet');
    expect(none).toContain('/app/new/');
  });
});

describe('ratings', () => {
  it('starts with no stars chosen and nothing to send', () => {
    const out = html(<RatingForm target={{ bookingId: 'b' }} onSaved={() => undefined} />);
    expect(out).not.toContain('checked=""');
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>[^]*Send rating/);
  });
  it('a saved rating opens filled in', () => {
    const out = html(<RatingForm target={{ bookingId: 'b' }} saved={{ id: 'x', rating: 4, comment: 'Good', tags: ['on_time'], reply: null, hidden: false, edit_until: null }} onSaved={() => undefined} />);
    expect(out).toContain('Save changes');
    expect(out).toMatch(/aria-pressed="true"[^>]*>On time/);
  });
  it('shows the writer as a verified buyer, with one answer', () => {
    const review = { id: '1', rating: 5, tags: ['on_time'], comment: 'Neat', by: 'Verified buyer', reply: null, at: '2026-12-01T10:00:00Z', edited: false };
    expect(html(<ReviewList reviews={[review]} />)).not.toContain('Reply publicly');
    expect(html(<ReviewList reviews={[review]} onReplied={() => undefined} />)).toContain('Reply publicly');
    expect(html(<ReviewList reviews={[{ ...review, reply: 'Thank you' }]} onReplied={() => undefined} />)).toContain('You replied');
  });
});

describe('work photos', () => {
  const photo: OwnPhoto = { id: 'p1', path: 'a', thumb: 'b', caption: 'New sink', alt: '', category: null, cover: false, hidden: false, status: 'clean', reason: null };
  it('labels each photo as work done and opens it by name', () => {
    const out = html(<PhotoGrid photos={[{ ...photo, path: 'a', thumb: 'b' }]} onOpen={() => undefined} />);
    expect(out).toContain('Work done');
    expect(out).toContain('aria-label="Open New sink"');
  });
  it('tells the vendor where each photo stands', () => {
    expect(photoState({ status: 'review', reason: 'qr', hidden: false })).toBe('Being checked. Buyers cannot see it yet.');
    expect(photoState({ status: 'rejected', reason: 'contact_details', hidden: false })).toContain('contact details');
    expect(photoState({ status: 'clean', reason: null, hidden: true })).toBe('Hidden from buyers.');
  });
  it('moves a photo one place and stops at the ends', () => {
    const list = [photo, { ...photo, id: 'p2' }];
    expect(movePhoto(list, 1, -1).map((p) => p.id)).toEqual(['p2', 'p1']);
    expect(movePhoto(list, 0, -1).map((p) => p.id)).toEqual(['p1', 'p2']);
  });
});
