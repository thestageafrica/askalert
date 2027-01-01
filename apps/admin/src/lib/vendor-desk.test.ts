import { describe, expect, it } from 'vitest';
import { actionWords, recordsHref, vendorAlerts, waitedText } from './vendor-desk';

const v = { status: 'pending_review', changes_open: 0, identity: 'matched', documents: 'valid' as const, documents_missing: 0, checks_done: 3, checks_needed: 3 };
describe('the vendor pages', () => {
  it('says what to do next, the most pressing first', () => {
    expect(vendorAlerts({ ...v, identity: 'manual', documents: 'expired' }).map((a) => a.tab)).toEqual(['identity', 'files']);
    expect(vendorAlerts({ ...v, checks_done: 1 })[0]).toMatchObject({ text: '2 checks to tick before a decision.', tab: 'checklist' });
    expect(vendorAlerts(v)[0]!.tab).toBe('decision');
    expect(vendorAlerts({ ...v, documents_missing: 1 })[0]!.text).toBe('One document is missing.');
    expect(vendorAlerts({ ...v, status: 'approved', identity: 'manual' })).toEqual([]);
  });
  it('asks staff to look at what an approved vendor changed', () => {
    expect(vendorAlerts({ ...v, status: 'approved', changes_open: 1 })).toMatchObject([{ text: 'Changed after approval: 1 detail to look at.', tab: 'profile' }]);
  });
  it('gives a role without access no hint about what it cannot see', () => {
    expect(vendorAlerts({ ...v, identity: null, documents: null as never, documents_missing: null, checks_done: null, checks_needed: null })).toEqual([]);
  });
  it('words and links', () => {
    const now = Date.parse('2026-12-30T12:00:00Z');
    expect([waitedText('2026-12-30T08:00:00Z', now), waitedText('2026-12-29T08:00:00Z', now), waitedText('2026-12-21T08:00:00Z', now), waitedText(null)]).toEqual(['since today', '1 day', '9 days', null]);
    expect(recordsHref('v1', 'leads')).toBe('/requests/?vendor=v1&kind=leads');
    expect(recordsHref('v1', 'bookings')).toBe('/bookings/?vendor=v1');
    expect(actionWords('vendor_note_added')).toBe('Note added');
    expect(actionWords('some_new.thing')).toBe('Some new thing');
  });
});
