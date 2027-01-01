import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AUDIT_KINDS, AUDIT_WORDS, CHECK_WORDS, READ_WORDS } from '../lib/audit-words';
import { auditQuery, checkResult, dayHeading, entryDetails, entryText, maskText, recordLink, safePayload, whoText, type AuditEntry, type AuditFilters } from '../lib/audit-entry';

vi.stubGlobal('React', React);
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: () => undefined }), usePathname: () => '/audit/' }));
const { AuditList, AuditRow, SystemRow } = await import('./audit-view');

const ID = 'aaaaaaaa-0123-4567-89ab-cccccccccccc';
const entry = (change: Partial<AuditEntry>): AuditEntry => ({ id: ID, at: '2027-01-01T09:52:00Z', since: '2027-01-01T09:52:00Z', n: 1, records: 1, by: 'staff', who: 'staff@askalert.test', actor: ID, action: 'x', table: 't', record_id: null, payload: {}, ...change });
const plain = (e: AuditEntry) => entryText(e).replaceAll('*', '');
const html = (e: AuditEntry) => renderToStaticMarkup(<ul><AuditRow entry={e} startOpen /></ul>);

describe('the dictionary', () => {
  it('gives every action a sentence with no codes in it, with and without its values', () => {
    expect(AUDIT_WORDS.size).toBeGreaterThan(250);
    const kinds = new Set(AUDIT_KINDS.map(([k]) => k));
    const full = { key: 'some_key', kind: 'proof_of_address', enabled: true, on: false, category: 'home_repairs', service: 'leak_repair', amount_minor: 250000, gross_minor: 100, title: 'Hello', status: 'under_review', step: 'READY_FOR_PICKUP', check: 'bank_ok', field: 'legal_name', outcome: 'refund_part', decision: 'pay_vendor', mode: 'test_mode', role: 'agent_main' };
    for (const [action, words] of AUDIT_WORDS) for (const payload of [{}, full]) {
      const said = plain(entry({ action, payload, table: action === 'staff_read' ? 'payment_record' : 'some_table' }));
      expect(said, action).toMatch(/^[A-Z].{5,}/);
      expect(said, action).not.toMatch(/[_{}|]|undefined|null/);
      expect(kinds.has(words.kind)).toBe(true);
    }
    for (const table of Object.keys(READ_WORDS)) expect(plain(entry({ action: 'staff_read', table }))).not.toContain('_');
    for (const words of Object.values(CHECK_WORDS)) expect(words).not.toContain('_');
  });
  it('never uses a word that is banned in our texts', () => {
    for (const { text } of [...AUDIT_WORDS.values()]) expect(text).not.toMatch(/escrow|\bhold\b|\bheld\b|protected funds|release funds|safekeeping|paystack/i);
  });
  it('makes words out of an action it does not know', () => {
    expect(plain(entry({ action: 'moon_base.opened_now', table: 'moon_bases' }))).toBe('Moon base opened now, in moon bases');
    expect(plain(entry({ action: 'somethingNew', table: null }))).toBe('Something new');
    expect(plain(entry({ action: 'staff_read', table: 'new_list' }))).toBe('Opened new list');
  });
  it('says the examples of the design', () => {
    expect(plain(entry({ action: 'feature_switch_changed', payload: { key: 'club_payments', enabled: true } }))).toBe('Turned ON the setting “Ivy Business Club payments”');
    expect(plain(entry({ action: 'staff_read', table: 'payment_record' }))).toBe('Opened a payment record');
    expect(plain(entry({ action: 'vendor_document_uploaded', payload: { kind: 'government_id' } }))).toBe('A vendor uploaded an ID document');
    expect(plain(entry({ action: 'watchdog_run', n: 60 }))).toBe('Health check ran 60 times. No change.');
    expect(plain(entry({ action: 'price_changed', label: 'Extra chat message', payload: { key: 'extra_chat_message', old: 5, new: 200 } }))).toBe('Changed the setting Extra chat message');
  });
});

describe('an opened entry', () => {
  const lines = (e: AuditEntry) => Object.fromEntries(entryDetails(e).map((l) => [l.label, l.value]));
  it('shows before, after, where, who and when, in Lagos time', () => {
    expect(lines(entry({ action: 'feature_switch_changed', table: 'feature_switches', payload: { key: 'club_payments', enabled: true, reason: 'For the test' } }))).toEqual({
      Before: 'Off', After: 'On', Reason: 'For the test', Where: 'Admin, Settings, Features', Who: 'staff@askalert.test', When: '1 January 2027, 10:52' });
    expect(lines(entry({ action: 'price_changed', unit: 'naira', payload: { key: 'extra_chat_message', old: 5, new: 200 } }))).toMatchObject({ Before: expect.stringContaining('0.05'), After: expect.stringMatching(/2$/) });
    expect(lines(entry({ action: 'health_thresholds_changed', payload: { before: { red_minutes: 5, same: 1 }, after: { red_minutes: 9, same: 1 } } }))).toMatchObject({ 'Red minutes, before': '5', 'Red minutes, after': '9' });
  });
  it('links to the record when it has a page', () => {
    expect(recordLink(entry({ table: 'payments', record_id: ID }))?.href).toBe(`/payments/detail/?id=${ID}`);
    expect(recordLink(entry({ table: 'claims', payload: { booking_id: ID } }))?.label).toBe('Open the booking');
    expect(recordLink(entry({ table: 'app_settings' }))).toBeNull();
  });
  it('never shows a secret, a full phone number, a buyer’s email or bank details', () => {
    const payload = {
      phone: '+2348031234567', phone_e164: '2348031234567', note: 'Call 0803 123 4567 or ada.buyer@gmail.com', email: 'ada.buyer@gmail.com', access_token: 'abc', account_number: '0123456789', account_name: 'Ada Obi', nin: '12345678901',
      path: 'vendor/ada-passport.jpg', body: 'private words', reason: `key sk_live_${'a1'.repeat(20)}`, old: { bvn: '22345678901', phone: '08031234567' }, new: { bvn: '22345678902', phone: '08031234568' }, number: 2348031234567,
    };
    const shown = html(entry({ action: 'update', table: 'profiles', record_id: ID, payload })) + JSON.stringify(safePayload(entry({ payload })));
    for (const secret of ['8031234', '803 123', 'ada.buyer', 'abc', '0123456789', 'Ada Obi', '12345678901', 'passport', 'private words', 'sk_live', '22345678', '1234568']) expect(shown, secret).not.toContain(secret);
    expect(shown).toContain('4567');
    expect(maskText(`Record ${ID} on 2027-01-01T09:52:00Z`)).toBe(`Record ${ID} on 2027-01-01T09:52:00Z`);
    expect(whoText(entry({ by: 'person', who: null }))).toBe('A person using the app');
  });
  it('shows a health check as what needs a look, then the rest', () => {
    const e = entry({ by: 'system', action: 'watchdog_run', payload: { lifecycle_stuck: 20, unpaid_bookings: 14, payments_unverified: 6, human_backlog: 0, outbox_stuck: 0, source: 'watchdog', new_check: 0 } });
    expect(checkResult(e).clear).toBe(3);
    const shown = html(e).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(shown).toMatch(/3 things need a look Requests stuck in a stage 20 Bookings not paid 14 Payments not yet confirmed 6 3 other checks All clear/);
  });
});

describe('the list', () => {
  it('groups by day, and hides the system behind one row with its number', () => {
    const now = Date.parse('2027-01-01T12:00:00Z');
    expect(dayHeading('2026-12-31T23:30:00Z', now)).toBe('Today · 1 January');
    expect(dayHeading('2026-12-31T20:00:00Z', now)).toBe('Yesterday · 31 December 2026');
    const list = renderToStaticMarkup(<AuditList now={now} rows={[entry({ id: '1' }), entry({ id: '2', at: '2026-12-30T10:00:00Z' })]} />);
    expect(list.match(/<section/g)).toHaveLength(2);
    expect(renderToStaticMarkup(<SystemRow count={585} onShow={() => undefined} />)).toContain('System activity, 585 entries');
    expect(renderToStaticMarkup(<SystemRow count={10_001} onShow={() => undefined} />)).toContain('more than 10,000 entries');
  });
});

describe('what the server is asked', () => {
  const f: AuditFilters = { view: 'staff', from: '2027-01-01T00:00:00+01:00', to: null, kind: '', person: '', q: '', action: '', table: '', record: '' };
  it('asks for staff rows of today only, and sends the codes behind the words', () => {
    expect(auditQuery(f, null)).toEqual({ view: 'staff', from: f.from });
    const q = auditQuery({ ...f, q: 'Payment record', kind: 'viewing' }, null);
    expect(q.said_opened).toContain('payment_record');
    expect(q.actions).toContain('staff_read');
    expect(auditQuery({ ...f, kind: 'other' }, null).not_actions).toContain('watchdog_run');
    expect(auditQuery({ ...f, record: ID }, { at: '2027-01-01T09:52:00Z', id: ID })).toMatchObject({ view: 'all', record: ID, before_id: ID });
  });
});
