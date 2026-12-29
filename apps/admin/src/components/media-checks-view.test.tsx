import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('React', React);
vi.mock('../lib/admin-store', () => ({ useAdminStore: () => ({ role: 'support' }) }));
const { MediaCheckRow } = await import('./media-checks-view');
const { mediaQueueSchema, waitingAge } = await import('../lib/chat-photos');

const [photo, voice] = mediaQueueSchema.parse([
  { id: 'a', kind: 'image', status: 'review', reason: 'qr', from: 'vendor', place: 'chat', source: 'whatsapp', seconds: null, at: '2026-12-28T10:00:00Z', thumb: null },
  { id: 'b', kind: 'voice', status: 'review', reason: 'no_transcript', from: 'buyer', source: 'whatsapp', seconds: 12, at: '2026-12-28T10:00:00Z', thumb: null },
]);
const html = (item: typeof photo, editable = true) => renderToStaticMarkup(<MediaCheckRow item={item!} editable={editable} decide={() => undefined} />);

describe('media being checked', () => {
  it('says what it is and why it waits', () => {
    expect(html(photo)).toContain('Photo from a vendor, in a chat');
    expect(html(photo)).toContain('It shows a QR code');
    expect(html({ ...photo!, place: 'portfolio' })).toContain('Photo from a vendor, for their work photos');
    expect(html(voice)).toContain('Voice note from a buyer, in a chat, 12 seconds');
  });
  it('a voice note with no transcript cannot be approved before the words are written', () => {
    expect(html(voice)).toMatch(/<button[^>]*disabled[^>]*>Approve/);
    expect(html(photo)).not.toMatch(/<button[^>]*disabled=""[^>]*>Approve/);
  });
  it('nothing waits without the scan: no Approve button', () => {
    expect(html({ ...photo!, status: 'not_scanned' })).not.toContain('>Approve<');
  });
  it('shows no decisions to a role that cannot make them', () => {
    expect(html(photo, false)).not.toContain('Refuse');
  });
  it('gives the age in minutes, hours or days', () => {
    const at = (minutes: number) => waitingAge('2026-12-28T10:00:00Z', Date.parse('2026-12-28T10:00:00Z') + minutes * 60_000);
    expect([at(5), at(125), at(4320)]).toEqual(['5 min', '2 h', '3 days']);
  });
});
