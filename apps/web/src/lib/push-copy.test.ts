import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUSINESS_NAME_MAX,
  BUSINESS_NAME_PLACEHOLDER,
  GENERIC_PUSH,
  JOB_STARTED_NAMELESS_BODY,
  NAMELESS_VENDOR,
  PUSH_COPY,
  businessNameForPush,
  pushTextFor,
} from '../../../../supabase/functions/_shared/push-copy';
import { GROUP_KIND, PUSH_EVENTS, pushEventFor } from '../../../../supabase/functions/_shared/push-events';

// Milestones the buyer drain fans out to push (supabase buyer_fanout_milestone, plus the vendor offer notice).
const PUSH_MILESTONES = [
  'first_quote', 'quotes_ready', 'vendor_offer', 'vendors_contacted', 'negotiation_update', 'shortlist_ready', 'payment_due',
  'deal_agreed', 'booking_confirmed', 'job_completed', 'review_request', 'inspection_scheduled', 'check_in_code',
  'quote_ready_approve', 'job_started', 'claim_update',
];

type Entry = { where: string; title: string; body: string };
const entries: Entry[] = [
  ...Object.entries(PUSH_COPY).map(([k, t]) => ({ where: `milestone ${k}`, ...t })),
  { where: 'generic', ...GENERIC_PUSH },
  ...PUSH_EVENTS.map((e) => ({ where: `event ${e.key}`, title: e.title, body: e.body })),
];

/** The one text allowed to hold a placeholder, and the one placeholder it may hold. */
const isVendorOfferBody = (e: Entry) => e.where === 'milestone vendor_offer' || e.where === 'milestone job_started';

describe('push text', () => {
  it('has fixed text for every milestone that sends a push, and none is the generic fallback line', () => {
    for (const m of PUSH_MILESTONES) {
      expect(PUSH_COPY[m], m).toBeDefined();
      expect(pushTextFor(m, 'Acme')).not.toEqual(GENERIC_PUSH);
      expect(pushTextFor(m, 'Acme').body).not.toContain('There is an update on your ask');
    }
  });

  it('allows exactly one placeholder, {businessName}, in the vendor offer and job started bodies, and none anywhere else', () => {
    for (const e of entries) {
      for (const [field, text] of [['title', e.title], ['body', e.body]] as const) {
        const stripped = isVendorOfferBody(e) && field === 'body' ? text.replace(BUSINESS_NAME_PLACEHOLDER, '') : text;
        expect(stripped, `${e.where} ${field}`).not.toMatch(/\{[^}]*\}|\$\{|%s|%d|<%|\{\{/);
        expect(stripped, `${e.where} ${field}`).not.toMatch(/\b(vendorName|businessName|requestTitle|title|amount|total|fee|balance|budget|price|ceiling)\b\s*[:=]/i);
      }
    }
    expect(PUSH_COPY.vendor_offer?.body).toBe('{businessName} sent you an offer. Open AskAlert to see it.');
    expect(PUSH_COPY.vendor_offer?.title).not.toContain('{');
    expect(PUSH_COPY.job_started).toEqual({ title: 'Job started', body: '{businessName} has started your job.' });
    const withName = Object.entries(PUSH_COPY).filter(([, t]) => t.body.includes('{businessName}')).map(([k]) => k).sort();
    expect(withName).toEqual(['job_started', 'vendor_offer']);
  });

  it('carries no money, fee, balance, budget, commission, contact or banned wording', () => {
    for (const e of entries) {
      const text = [e.title, isVendorOfferBody(e) ? e.body.replace(BUSINESS_NAME_PLACEHOLDER, '') : e.body].join(' ');
      expect(text, e.where).not.toMatch(/₦|\bNGN\b|\bkobo\b|\d/);
      expect(text, e.where).not.toMatch(/\b(budget|ceiling|commission|rate|fee|balance|price|naira|escrow|held?|hold|protected|safekeeping|release funds|Paystack|stages?|staged)\b/i);
      expect(text, e.where).not.toMatch(/@|\+234|https?:/i);
    }
  });

  it('shows only a clean public business name, cut to 40 characters, and "A vendor" when there is none', () => {
    expect(pushTextFor('vendor_offer', 'Acme Plumbing').body).toBe('Acme Plumbing sent you an offer. Open AskAlert to see it.');
    expect(businessNameForPush('x'.repeat(100)).length).toBeLessThanOrEqual(BUSINESS_NAME_MAX);
    for (const bad of [null, undefined, '', '   ', 12345, 'Call 08012345678', 'mail me@x.com', 'see www.x.com', '{businessName}']) {
      expect(businessNameForPush(bad), String(bad)).toBe(NAMELESS_VENDOR);
    }
    // No other milestone ever takes the name.
    expect(pushTextFor('first_quote', 'Acme Plumbing').body).not.toContain('Acme');
  });

  it('send-push builds the push from these tables and never forwards the notice title or body', () => {
    const source = readFileSync(resolve(__dirname, '../../../../supabase/functions/send-push/index.ts'), 'utf8');
    expect(source).toContain('pushTextFor(');
    expect(source).not.toMatch(/title:\s*notification\.title/);
    expect(source).not.toMatch(/body:\s*notification\.body/);
    // The name comes from the vendor's business name column only, never display_name.
    expect(source).toContain("select('business_name')");
    expect(source).not.toMatch(/display_name/);
  });

  it('job started names the business, or says "Your vendor" when there is no usable name', () => {
    expect(pushTextFor('job_started', 'Acme Plumbing')).toEqual({ title: 'Job started', body: 'Acme Plumbing has started your job.' });
    expect(pushTextFor('job_started', 'x'.repeat(100)).body.length).toBeLessThanOrEqual(BUSINESS_NAME_MAX + ' has started your job.'.length);
    for (const bad of [null, undefined, '', '   ', 12345, 'Call 08012345678', 'mail me@x.com', 'see www.x.com', '{businessName}']) {
      expect(pushTextFor('job_started', bad).body, String(bad)).toBe(JOB_STARTED_NAMELESS_BODY);
    }
    expect(JOB_STARTED_NAMELESS_BODY).toBe('Your vendor has started your job.');
  });

  it('gives an unknown milestone the generic line, not the notice text', () => {
    expect(pushTextFor('something_new')).toEqual(GENERIC_PUSH);
    expect(pushTextFor(null)).toEqual(GENERIC_PUSH);
  });
});

describe('push allowlist', () => {
  it('has unique keys, valid groups and modes, and no event type listed twice for the same mode', () => {
    const keys = new Set<string>();
    const pairs = new Set<string>();
    for (const e of PUSH_EVENTS) {
      expect(keys.has(e.key), e.key).toBe(false);
      keys.add(e.key);
      expect(['buyer', 'vendor']).toContain(e.mode);
      expect(['quotes', 'booking', 'messages', 'reminders', 'locked']).toContain(e.group);
      // The staff match notice has no event type of its own: the queue picks it for a vendor_lead that staff matched (migration 513).
      if (e.key !== 'vendor_team_lead') expect(e.eventTypes.length, e.key).toBeGreaterThan(0);
      expect(e.throttleMinutes).toBeGreaterThanOrEqual(0);
      for (const t of e.eventTypes) {
        expect(pairs.has(`${e.mode}:${t}`), `${e.mode}:${t}`).toBe(false);
        pairs.add(`${e.mode}:${t}`);
      }
      if (e.group !== 'locked') expect(GROUP_KIND[e.group], e.key).toBeTruthy();
    }
  });

  it('the nine vendor events and the buyer additions are all there, with the agreed words and exemptions', () => {
    const byKey = Object.fromEntries(PUSH_EVENTS.map((e) => [e.key, e]));
    expect(byKey.vendor_new_lead).toMatchObject({ body: 'New request in your area. Open AskAlert to view it.', quietExempt: false });
    expect(byKey.vendor_quote_chosen).toMatchObject({ body: 'A buyer chose your quote. Open AskAlert for the next step.', quietExempt: true });
    expect(byKey.vendor_booking_confirmed).toMatchObject({ body: 'A booking is confirmed. Open AskAlert for the details.', quietExempt: true });
    expect(byKey.vendor_payment_received).toMatchObject({ body: 'A payment was received. Open AskAlert to see it.', quietExempt: true });
    expect(byKey.vendor_payout_update?.body).toBe('There is an update on a payout. Open AskAlert to read it.');
    expect(byKey.vendor_message?.body).toBe('You have a new message. Open AskAlert to read it.');
    expect(byKey.vendor_visit?.body).toBe('A visit is coming up. Open AskAlert for the time.');
    expect(byKey.vendor_dispute).toMatchObject({ body: 'A dispute needs your attention. Open AskAlert to respond.', quietExempt: true });
    expect(byKey.vendor_account_status).toMatchObject({ body: 'Your account status changed. Open AskAlert to see it.', quietExempt: true });
    expect(byKey.buyer_payment_confirmed).toMatchObject({ group: 'booking', quietExempt: true, title: 'Payment confirmed', body: 'Your payment went through. Open AskAlert to see your receipt.' });
    for (const k of ['buyer_payment_confirmed', 'buyer_support_reply', 'buyer_refund_update', 'buyer_dispute_update', 'buyer_visit_changed', 'buyer_visit_no_show', 'buyer_visit_reminder']) {
      expect(byKey[k]?.mode, k).toBe('buyer');
    }
  });

  it('an event type not listed does not push, and a listed one is found only in its own mode', () => {
    expect(pushEventFor('admin.grant_credits', 'buyer')).toBeNull();
    expect(pushEventFor('payment.failed', 'buyer')).toBeNull();
    expect(pushEventFor('booking_confirmed', 'buyer')).toBeNull(); // the drain's own milestone
    expect(pushEventFor('vendor_lead', 'vendor')?.key).toBe('vendor_new_lead');
    expect(pushEventFor('vendor_lead', 'buyer')).toBeNull();
    expect(pushEventFor(null, 'vendor')).toBeNull();
  });

  it('never lists an event type that is also a drain milestone, so nothing can push twice', () => {
    for (const e of PUSH_EVENTS) for (const t of e.eventTypes) expect(PUSH_COPY[t], t).toBeUndefined();
  });
});
