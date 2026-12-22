import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GENERIC_PUSH, PUSH_COPY, pushTextFor } from '../../../../supabase/functions/_shared/push-copy';

// Milestones the buyer drain fans out to push (supabase buyer_fanout_milestone, plus the vendor offer notice).
const PUSH_MILESTONES = [
  'first_quote', 'quotes_ready', 'vendor_offer', 'vendors_contacted', 'negotiation_update', 'shortlist_ready', 'payment_due',
  'deal_agreed', 'booking_confirmed', 'job_completed', 'review_request', 'inspection_scheduled', 'check_in_code',
  'quote_ready_approve', 'job_started', 'claim_update',
];

const all = [...Object.values(PUSH_COPY), GENERIC_PUSH];

describe('push text', () => {
  it('has fixed text for every milestone that sends a push, and none is the generic fallback line', () => {
    for (const m of PUSH_MILESTONES) {
      expect(PUSH_COPY[m], m).toBeDefined();
      expect(pushTextFor(m)).not.toEqual(GENERIC_PUSH);
      expect(pushTextFor(m).body).not.toContain('There is an update on your ask');
    }
  });

  it('has no placeholder, so no name, title or amount can be filled in', () => {
    for (const t of all) {
      for (const text of [t.title, t.body]) {
        expect(text, text).not.toMatch(/\{[^}]*\}|\$\{|%s|%d|<%|\{\{/);
        expect(text, text).not.toMatch(/\b(vendorName|businessName|requestTitle|title|amount|total|fee|balance|budget|price|ceiling)\b\s*[:=]/i);
      }
    }
  });

  it('carries no money, fee, balance, budget, contact or currency text', () => {
    for (const t of all) {
      for (const text of [t.title, t.body]) {
        expect(text, text).not.toMatch(/₦|\bNGN\b|\bkobo\b|\d/);
        expect(text, text).not.toMatch(/\b(budget|ceiling|commission|fee|balance|price|naira|escrow|held?|protected funds|release funds|safekeeping|Paystack)\b/i);
        expect(text, text).not.toMatch(/@|\+234|https?:/i);
      }
    }
  });

  it('send-push builds the push from this table and never forwards the notice title or body', () => {
    const source = readFileSync(resolve(__dirname, '../../../../supabase/functions/send-push/index.ts'), 'utf8');
    expect(source).toContain('pushTextFor(');
    expect(source).not.toMatch(/title:\s*notification\.title/);
    expect(source).not.toMatch(/body:\s*notification\.body/);
  });

  it('gives an unknown milestone the generic line, not the notice text', () => {
    expect(pushTextFor('something_new')).toEqual(GENERIC_PUSH);
    expect(pushTextFor(null)).toEqual(GENERIC_PUSH);
  });
});
