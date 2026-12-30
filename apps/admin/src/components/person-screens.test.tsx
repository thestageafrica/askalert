import { renderToStaticMarkup } from 'react-dom/server';
import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('React', React);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('../lib/supabase-browser', () => ({ adminBrowserClient: () => null }));
const { PersonCardsView } = await import('./person-cards');
const { foundHref } = await import('./find-by-id');
const { clubCsv } = await import('../lib/club');

const buyer = { name: 'Test Copy', user_code: 'AK-7H3-Q9M', old_code: 'BY-000001', joined_at: '2026-12-01T00:00:00Z', deleted: false, email_verified: true, photo_url: null, plan: null, requests: 2, bookings: 1, disputes: 0, suspended: false, blocked_in_chat: 1, last_active_at: null };
const vendor = { id: 'v1', name: 'Test Works', code: 'VN-000001', status: 'draft', submitted: false, photo_url: null, categories: ['AC'], areas: [], rating: { count: 0, average: null }, steps: [{ key: 'details', done: true }, { key: 'hours', done: false }], documents: 'none' as const, payout_last4: null, plan: null, suspended: false };

describe('the profile cards', () => {
  it('shows the ID, labels the old code, uses letters without a photo, and counts one person as a person', () => {
    const html = renderToStaticMarkup(<PersonCardsView data={{ buyer, vendor }} whatsapp="Verified, ending 1234" />);
    for (const words of ['AK-7H3-Q9M', 'Old code: BY-000001', '>TC<', 'By 1 person', 'Draft, application not submitted', '1 of 2 done. Missing: Working hours', 'Not set', 'ending 1234']) expect(html).toContain(words);
    expect(html).not.toContain('<img');
  });
  it('says plainly when there is no vendor application', () => {
    expect(renderToStaticMarkup(<PersonCardsView data={{ buyer: { ...buyer, photo_url: 'https://x.test/a.jpg' }, vendor: null }} whatsapp="No" />)).toMatch(/<img[^]*This person has no vendor application\./);
  });
});

describe('Find by ID and the members file', () => {
  it('opens the right page, and nothing for an unknown answer', () => {
    expect([foundHref({ kind: 'user', id: 'u' }), foundHref({ kind: 'booking', id: 'b' }), foundHref({ kind: 'payment', id: 'p' }), foundHref(null), foundHref({ kind: 'secret', id: 'x' })])
      .toEqual(['/users/detail/?id=u', '/bookings/detail/?id=b', '/payments/detail/?id=p', null, null]);
  });
  it('the members file has the two IDs and no name, even if one is sent', () => {
    const csv = clubCsv('members', [{ member_code: 'IVY-4K7Q2', user_code: 'AK-7H3-Q9M', user_id: 'u', name: 'Secret Name', side: 'import', level: 'member', joined_at: '2026-12-01', orders: 1 }]);
    expect(csv).toContain('IVY-4K7Q2');
    expect(csv).toContain('AK-7H3-Q9M');
    expect(csv).not.toMatch(/Secret|name/i);
  });
});
