import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { RatingRow } from './ratings-view';

vi.stubGlobal('React', React);
vi.mock('../lib/admin-store', () => ({ useAdminStore: () => ({ role: 'support' }) }));
const { RatingItem } = await import('./ratings-view');

const row: RatingRow = { id: 'r', rating: 1, tags: ['late'], comment: 'Came late', reply: null, at: '2026-12-01T10:00:00Z', vendor: 'Bola Repairs', vendor_profile_id: 'v', booking_id: 'b', disputed: true, checked: false, hidden: false, hidden_reason: null };
const html = (part: Partial<RatingRow>, editable = true) => renderToStaticMarkup(<RatingItem row={{ ...row, ...part }} editable={editable} act={() => undefined} />);

describe('ratings desk', () => {
  it('a rating after a dispute can be kept, or hidden with a reason', () => {
    expect(html({})).toContain('The booking had a dispute');
    expect(html({})).toContain('Keep it');
    expect(html({})).toMatch(/<button[^>]*disabled=""[^>]*>Hide/);
  });
  it('a hidden one shows why and can be shown again', () => {
    expect(html({ hidden: true, hidden_reason: 'Abusive words' })).toContain('Hidden: Abusive words');
    expect(html({ hidden: true })).toContain('Show again');
  });
  it('gives no buttons to a role that only reads', () => {
    expect(html({}, false)).not.toContain('<button');
  });
});
