import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderBuyerNoticeEmail, claimChange, shortlistValidityLine, subjectWithTitle, BUYER_NOTICE_MILESTONES } from './notices';
import { PREVIEW_NOW, PREVIEW_VENDOR_ROWS, PREVIEW_VENDOR_STATUS_ROWS } from './preview-rows';
import { EmailRenderError, renderEmail } from './email';
import { properPlaceName, renderVendorEventEmail, timeLeftText, vendorEventKind, vendorEventTarget, VENDOR_EVENT_KINDS } from './vendor-events';
import { VENDOR_STATUS_KINDS, VENDOR_STATUS_TARGET, renderVendorStatusEmail } from './vendor-status';
import { isServedPath } from './web-links';

const LOGO = 'https://www.askalert.com/brand/askalert-logo-email.png';
const WEB = fileURLToPath(new URL('../../../apps/web/src/app', import.meta.url));

function render(row: (typeof PREVIEW_VENDOR_ROWS)[number]) {
  return renderVendorEventEmail({
    kind: row.kind,
    eventType: row.eventType,
    title: row.title,
    body: row.body,
    path: row.url,
    facts: row.facts,
    now: PREVIEW_NOW,
    logoUrl: LOGO,
  });
}

const rowFor = (kind: string) => PREVIEW_VENDOR_ROWS.find((r) => r.kind === kind)!;
const plain = (mail: { text: string }) => mail.text;
const hrefOf = (mail: { html: string }): string => /href="(https:\/\/www\.askalert\.com\/[^"]*)"/.exec(mail.html)![1]!.replace(/&amp;/g, '&');

describe('vendor event emails have a structured body', () => {
  it('has an example row for every kind except the generic update', () => {
    expect(PREVIEW_VENDOR_ROWS.map((r) => r.kind).sort()).toEqual(VENDOR_EVENT_KINDS.filter((k) => k !== 'update').sort());
  });

  it('a real notification row maps to its kind, and the email shows the row\'s facts, not its text', () => {
    for (const row of PREVIEW_VENDOR_ROWS) {
      expect(vendorEventKind(row.eventType, row.title), row.eventType).toBe(row.kind);
    }
    const lead = render(rowFor('new_lead'));
    expect(lead.text).not.toContain(rowFor('new_lead').body.split('\n')[0]!.replace(' · Deep cleaning', ''));
  });

  it('new lead: service and quantity, area as a proper name, when needed, time left, inspection line', () => {
    const mail = render(rowFor('new_lead'));
    const text = plain(mail);
    expect(mail.subject).toBe('New lead: Deep cleaning × 2, Window cleaning × 1 in Lekki Phase 1, Lagos');
    expect(text).toContain('Deep cleaning × 2, Window cleaning × 1');
    expect(text).toContain('Lekki Phase 1, Lagos');
    expect(text).toContain('Sun 20 Dec 2026, 09:00');
    expect(text).toContain('5 hours');
    expect(text).toContain('Inspection first requested, preferred Thu 17 Dec 2026, 10:30');
  });

  it('new lead says nothing about a budget, minimum, maximum or range, even when the notice body does', () => {
    for (const kind of ['new_lead', 'lead_reminder']) {
      const row = rowFor(kind);
      expect(row.body.toLowerCase()).toMatch(/budget/);
      const mail = render(row);
      expect(`${mail.subject}\n${mail.text}\n${mail.html}`).not.toMatch(/budget|minimum|maximum|range|₦45,000|45,000/i);
    }
    // And with no facts at all the body is not used, so a stored summary cannot leak a budget.
    const bare = renderVendorEventEmail({ kind: 'new_lead', title: 'New lead', body: 'Budget: ₦45,000', path: '/vendor/leads/', logoUrl: LOGO });
    expect(bare.text).not.toMatch(/budget|45,000/i);
    // A budget key in the facts is dropped.
    const sneaky = renderVendorEventEmail({
      kind: 'new_lead',
      title: 'New lead',
      body: '',
      path: '/vendor/leads/',
      facts: { service: 'Plumbing', budgetMaxMinor: 9900000, budgetMinMinor: 100, budget: 'Budget: ₦99,000' },
      logoUrl: LOGO,
    });
    expect(sneaky.text).not.toMatch(/budget|99,000|9900000/i);
  });

  it('new lead without an inspection request has no inspection line', () => {
    const row = { ...rowFor('new_lead'), facts: { ...rowFor('new_lead').facts, inspectionRequested: undefined, inspectionWhen: undefined } };
    expect(render(row).text).not.toMatch(/inspection/i);
  });

  it('lead reminder says how long is left, and the area is written as a name', () => {
    const text = plain(render(rowFor('lead_reminder')));
    expect(text).toContain('Lekki Phase 1, Lagos');
    expect(text).toContain('2 hours');
  });

  it('buyer message: first name and request title, never the message text', () => {
    const mail = render(rowFor('buyer_message'));
    const all = `${mail.subject}\n${mail.text}\n${mail.html}`;
    expect(mail.subject).toBe('Ada sent you a message: Deep clean before we move in');
    expect(all).toContain('Ada');
    expect(all).toContain('Deep clean before we move in');
    expect(all).not.toContain('come earlier on Sunday');
    // Even with no facts the notice body (the message text) is not used.
    const bare = renderVendorEventEmail({ kind: 'buyer_message', title: 'x', body: 'My secret message text', path: '/vendor/chat/', logoUrl: LOGO });
    expect(bare.text).not.toContain('secret message text');
  });

  it('quote accepted, quote closed, booking, visit, payout, plan and account have their own words', () => {
    expect(plain(render(rowFor('quote_accepted')))).toMatch(/Ada accepted your quote for Deep clean before we move in/);
    expect(plain(render(rowFor('quote_accepted')))).toContain('₦42,000');
    expect(plain(render(rowFor('quote_closed')))).toMatch(/chose another vendor/);
    expect(plain(render(rowFor('booking_confirmed')))).toContain('Sun 20 Dec 2026, 09:00');
    expect(plain(render(rowFor('visit_reminder')))).toContain('Fri 18 Dec 2026, 14:00');
    const payout = render(rowFor('payout'));
    expect(payout.subject).toBe('Your payout is on its way');
    expect(plain(payout)).toContain('₦37,800');
    const plan = render(rowFor('plan_allowance'));
    expect(plan.subject).toBe('Your WhatsApp allowance is running low');
    expect(plain(plan)).toContain('Growth');
    expect(render(rowFor('account')).subject).toBe('Your payout details were approved');
  });

  it('a cancelled request and a failed payout read differently', () => {
    const cancelled = renderVendorEventEmail({
      kind: 'quote_closed', title: 'x', body: 'x', path: '/vendor/quotes/', eventType: 'request_cancelled',
      facts: { requestTitle: 'Repaint' }, logoUrl: LOGO,
    });
    expect(cancelled.text).toMatch(/cancelled their request for Repaint/);
    const failed = renderVendorEventEmail({
      kind: 'payout', title: 'x', body: 'x', path: '/vendor/earnings/', eventType: 'payout.failed', logoUrl: LOGO,
    });
    expect(failed.subject).toBe('We could not send your payout');
  });

  it('a payout email gives the amount, the payout fee and what arrives, and says when it is carried over', () => {
    const base = { kind: 'payout' as const, title: 'x', body: 'x', path: '/vendor/earnings/', logoUrl: LOGO };
    const sent = renderVendorEventEmail({
      ...base, eventType: 'payout.paid', facts: { amountMinor: 997_312, payoutGrossMinor: 1_000_000, payoutFeeMinor: 2688 },
    });
    for (const part of ['10,000', '26.88', '9,973.12', 'Payout fee', 'cost of sending money to your bank']) expect(sent.text).toContain(part);
    const waiting = renderVendorEventEmail({ ...base, eventType: 'payout.below_minimum', facts: { amountMinor: 2000 } });
    expect(waiting.text).toContain('Your balance is below the minimum payout');
  });

  it('no real email carries a "Sample ..." prefix, and renderEmail refuses one', () => {
    for (const row of PREVIEW_VENDOR_ROWS) {
      const mail = render(row);
      expect(mail.subject).not.toMatch(/^\s*sample/i);
      expect(mail.text).not.toMatch(/sample vendor notice|exactly as it appears/i);
    }
    for (const kind of VENDOR_STATUS_KINDS) {
      const copy = PREVIEW_VENDOR_STATUS_ROWS[kind];
      const mail = renderVendorStatusEmail({ kind, title: copy.title, body: copy.body, deepLink: '/vendor/', logoUrl: LOGO });
      expect(mail.text).not.toMatch(/sample review result|exactly as it appears/i);
    }
    try {
      renderEmail({ subject: 'Sample vendor notice: new lead', label: 'x', heading: 'h', intro: 'i', button: { label: 'b', path: '/vendor/' }, footnote: 'f', logoUrl: LOGO });
      throw new Error('should have refused');
    } catch (err) {
      expect(err).toBeInstanceOf(EmailRenderError);
      expect((err as EmailRenderError).code).toBe('sample_text');
    }
  });

  it('no vendor event email uses banned wording', () => {
    for (const row of PREVIEW_VENDOR_ROWS) {
      const mail = render(row);
      expect(`${mail.subject} ${mail.text}`).not.toMatch(/\bescrow\b|\bheld\b|\bhold(s|ing)?\b|protected funds|release funds|safekeeping|paystack/i);
    }
  });
});

describe('helpers', () => {
  it('writes area slugs as proper names', () => {
    expect(properPlaceName('lekki-phase-1')).toBe('Lekki Phase 1');
    expect(properPlaceName('VICTORIA ISLAND')).toBe('Victoria Island');
  });

  it('time left', () => {
    const now = new Date('2026-12-18T10:00:00Z');
    expect(timeLeftText('2026-12-18T10:30:00Z', now)).toBe('Closes in under an hour');
    expect(timeLeftText('2026-12-18T11:00:00Z', now)).toBe('Closes in 1 hour');
    expect(timeLeftText('2026-12-20T10:00:00Z', now)).toBe('Closes in 2 days');
    expect(timeLeftText('2026-12-18T09:00:00Z', now)).toBeUndefined();
    expect(timeLeftText(undefined, now)).toBeUndefined();
  });
});

describe('where each event opens, and that page exists in the static export', () => {
  const leadId = 'c1f0a7de-5b1e-4b8e-9a53-0f2f1d6a7e11';
  const cases: Array<{ name: string; kind: string; facts: Record<string, unknown>; eventType?: string; expectPath: string }> = [
    { name: 'new lead', kind: 'new_lead', facts: { leadId }, expectPath: `/vendor/leads/?lead=${leadId}` },
    { name: 'lead reminder', kind: 'lead_reminder', facts: { leadId }, expectPath: `/vendor/leads/?lead=${leadId}` },
    { name: 'new lead, no id', kind: 'new_lead', facts: {}, expectPath: '/vendor/leads/' },
    { name: 'buyer message with chat', kind: 'buyer_message', facts: { conversationId: 'abc-123', leadId }, expectPath: '/vendor/chat/open/?id=abc-123' },
    { name: 'buyer message with lead only', kind: 'buyer_message', facts: { leadId }, expectPath: `/vendor/leads/?lead=${leadId}` },
    { name: 'buyer message, nothing known', kind: 'buyer_message', facts: {}, expectPath: '/vendor/chat/' },
    { name: 'quote accepted', kind: 'quote_accepted', facts: {}, expectPath: '/vendor/quotes/' },
    { name: 'quote closed', kind: 'quote_closed', facts: {}, expectPath: '/vendor/quotes/' },
    { name: 'booking with id', kind: 'booking_confirmed', facts: { bookingId: 'b-1' }, expectPath: '/vendor/bookings/detail/?id=b-1' },
    { name: 'visit without id', kind: 'visit_reminder', facts: {}, expectPath: '/vendor/bookings/' },
    { name: 'payout to earnings', kind: 'payout', facts: {}, expectPath: '/vendor/earnings/' },
    { name: 'plan allowance to the plan page', kind: 'plan_allowance', facts: {}, expectPath: '/vendor/plan/' },
    { name: 'bank account to payout details', kind: 'account', facts: {}, eventType: 'vendor_bank_verified', expectPath: '/vendor/account/payout/' },
    { name: 'photo to the profile', kind: 'account', facts: {}, eventType: 'avatar.rejected', expectPath: '/vendor/profile/' },
    { name: 'account to the account page', kind: 'account', facts: {}, eventType: 'something.else', expectPath: '/vendor/account/' },
  ];

  /** /vendor/bookings/detail/?id=x  ->  apps/web/src/app/vendor/bookings/detail/page.tsx */
  function pageExists(path: string): boolean {
    const bare = path.split('?')[0]!.replace(/^\/|\/$/g, '');
    return existsSync(join(WEB, bare, 'page.tsx'));
  }

  for (const c of cases) {
    it(`${c.name} opens ${c.expectPath}`, () => {
      const facts = { ...c.facts, ...(c.eventType ? { eventType: c.eventType } : {}) };
      const path = vendorEventTarget(c.kind, facts);
      expect(path).toBe(c.expectPath);
      expect(isServedPath(path)).toBe(true);
      expect(pageExists(path)).toBe(true);
      const mail = renderVendorEventEmail({ kind: c.kind, title: 't', body: 'b', path: '/somewhere/else/', facts, logoUrl: LOGO, now: PREVIEW_NOW });
      expect(hrefOf(mail)).toBe(`https://www.askalert.com${c.expectPath}`);
    });
  }

  it('every example row opens a page that exists', () => {
    for (const row of PREVIEW_VENDOR_ROWS) {
      const href = new URL(hrefOf(render(row)));
      expect(isServedPath(href.pathname)).toBe(true);
      expect(existsSync(join(WEB, href.pathname.replace(/^\/|\/$/g, ''), 'page.tsx'))).toBe(true);
    }
  });

  it('review results: approved and reinstated open the leads page; the rest open the status page', () => {
    expect(VENDOR_STATUS_TARGET).toEqual({
      submitted: '/vendor/onboarding/',
      needs_info: '/vendor/onboarding/',
      approved: '/vendor/leads/',
      reinstated: '/vendor/leads/',
      rejected: '/vendor/onboarding/',
      suspended: '/vendor/onboarding/',
    });
    for (const kind of VENDOR_STATUS_KINDS) {
      const path = VENDOR_STATUS_TARGET[kind];
      expect(isServedPath(path)).toBe(true);
      expect(existsSync(join(WEB, path.replace(/^\/|\/$/g, ''), 'page.tsx'))).toBe(true);
      // The stored link says documents; the button must not.
      const copy = PREVIEW_VENDOR_STATUS_ROWS[kind];
      const mail = renderVendorStatusEmail({ kind, title: copy.title, body: copy.body, deepLink: '/vendor/onboarding/?step=documents', logoUrl: LOGO });
      expect(hrefOf(mail)).toBe(`https://www.askalert.com${path}`);
      expect(hrefOf(mail)).not.toContain('step=documents');
    }
  });
});

describe('buyer wording', () => {
  const base = { requestId: '3f2b7c1e-8a44-4d59-9f0e-5a7d2c9b1e60', requestTitle: 'Two-bedroom shortlet, Lekki', logoUrl: LOGO, now: PREVIEW_NOW };

  it('puts the request title in every subject', () => {
    for (const milestone of BUYER_NOTICE_MILESTONES) {
      const mail = renderBuyerNoticeEmail({ ...base, milestone });
      expect(mail.subject, milestone).toContain('Two-bedroom shortlet, Lekki');
    }
    expect(renderBuyerNoticeEmail({ ...base, milestone: 'first_quote' }).subject).toBe('Your first quote is in: Two-bedroom shortlet, Lekki');
    expect(subjectWithTitle('How did it go?', 'Repaint')).toBe('How did it go? Repaint');
    expect(subjectWithTitle('Hello', 'x'.repeat(200)).length).toBeLessThanOrEqual(78);
    expect(subjectWithTitle('Hello', null)).toBe('Hello');
  });

  it('says paused, not parked, and tells the buyer to open the request and tap Reopen', () => {
    const mail = renderBuyerNoticeEmail({ ...base, milestone: 'parked' });
    expect(mail.subject).toBe('We paused your request: Two-bedroom shortlet, Lekki');
    expect(mail.text).toContain('We paused your request');
    expect(mail.text).toContain('Open your request and tap Reopen');
    expect(mail.text).not.toMatch(/parked/i);
  });

  it('the shortlist reminder gives the real quote validity', () => {
    const mail = renderBuyerNoticeEmail({ ...base, milestone: 'shortlist_reminder', quoteValidUntil: '2026-12-24T16:00:00Z' });
    expect(mail.text).toContain('Your quotes are valid until Thu 24 Dec, 17:00.');
    expect(mail.text).not.toMatch(/limited time/i);
    expect(shortlistValidityLine('2026-12-01T00:00:00Z', PREVIEW_NOW)).toMatch(/run out/);
    expect(shortlistValidityLine(null)).toMatch(/see how long each quote is valid/);
    expect(renderBuyerNoticeEmail({ ...base, milestone: 'shortlist_reminder' }).text).not.toMatch(/limited time/i);
  });

  it('the claim update says what changed', () => {
    const mail = renderBuyerNoticeEmail({ ...base, milestone: 'claim_update', claimKind: 'warranty_fault_returned', claimStatus: 'under_review' });
    expect(mail.text).toContain('Your warranty claim changed. We are reviewing it.');
    expect(mail.text).toContain('In review');
    expect(claimChange(null, null).intro).toBe('There is news on your claim.');
    expect(claimChange('quality', 'resolved').intro).toBe('Your quality claim changed. It is resolved.');
  });

  it('"quote" for job prices, "inspection offer" for visits', () => {
    const quote = renderBuyerNoticeEmail({ ...base, milestone: 'vendor_offer', offerKind: 'custom', quoteTotalMinor: 4200000 });
    expect(quote.subject).toContain('A vendor sent you a quote');
    expect(quote.text).toContain('Quote total');
    expect(quote.text).not.toMatch(/offer/i);
    const visit = renderBuyerNoticeEmail({ ...base, milestone: 'vendor_offer', offerKind: 'inspection_offer', quoteTotalMinor: 1500000 });
    expect(visit.subject).toContain('A vendor sent you an inspection offer');
    expect(visit.text).toContain('Inspection fee');
    expect(visit.text).toContain('credited to the job');
    const revised = renderBuyerNoticeEmail({ ...base, milestone: 'vendor_offer', updated: true, offerKind: 'inspection_offer' });
    expect(revised.subject).toContain('A vendor updated their inspection offer');
    const revisedQuote = renderBuyerNoticeEmail({ ...base, milestone: 'vendor_offer', updated: true, offerKind: 'custom' });
    expect(revisedQuote.subject).toContain('A vendor updated their quote');
    const negotiation = renderBuyerNoticeEmail({ ...base, milestone: 'negotiation_update' });
    expect(negotiation.text).not.toMatch(/\boffer\b/i);
  });
});

describe('a payout whose fee AskAlert changed', () => {
  it('says so, shows both fees, even when the new fee is nothing, and carries the message', () => {
    const email = renderVendorEventEmail({
      kind: 'payout',
      eventType: 'payout.sent',
      title: 'Payout sent',
      body: '',
      path: '/vendor/earnings/',
      logoUrl: LOGO,
      facts: { amountMinor: 1000000, payoutGrossMinor: 1000000, payoutFeeMinor: 0, payoutFeeOriginalMinor: 2688, payoutFeeMessage: 'Waived this once.' },
    });
    for (const part of ['Payout fee adjusted by AskAlert', 'Original payout fee', '26.88', 'Payout fee charged', 'Message from AskAlert: Waived this once.']) {
      expect(email.text).toContain(part);
    }
  });
});
