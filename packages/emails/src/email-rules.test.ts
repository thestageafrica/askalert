import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { EmailRenderError, bannedEmailWording, renderEmail } from './email';
import { renderAuthEmailHtml } from './layout';
import { BUYER_NOTICE_MILESTONES, VENDOR_EVENT_KINDS, renderBuyerNoticeEmail, renderVendorEventEmail, vendorEventKind } from './notices';
import { BrevoEmailProvider } from './providers/brevo';
import { ResendEmailProvider } from './providers/resend';
import { sendEmail } from './send';
import { resolveNotificationSender } from './senders';
import type { EmailProvider } from './types';
import { VENDOR_STATUS_KINDS, renderVendorStatusEmail } from './vendor-status';
import { isServedPath, normalizeWebPath, OLD_LINK_SHAPE_NAMES, webLinks } from './web-links';

// The scanning tests read the whole repo. On a busy machine that takes longer than the default 5 seconds.
vi.setConfig({ testTimeout: 60_000 });

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const LOGO = 'https://www.askalert.com/brand/askalert-logo-email.png';
const ID = '3f2b7c1e-8a44-4d59-9f0e-5a7d2c9b1e60';

function walk(dir: string, accept: (file: string) => boolean, out: string[] = []): string[] {
  const skip = new Set(['node_modules', 'dist', '.next', 'out', '.turbo', '.git', 'coverage', 'preview']);
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const full = join(dir, name);
    const info = statSync(full);
    if (info.isDirectory()) walk(full, accept, out);
    else if (accept(full)) out.push(full);
  }
  return out;
}

const rel = (file: string): string => relative(ROOT, file).split(sep).join('/');
const isTest = (file: string): boolean => /\.test\.[cm]?[jt]sx?$/.test(file) || file.includes(`${sep}__tests__${sep}`);
const isBundle = (file: string): boolean => /-bundle\.js$/.test(file) || file.endsWith('.min.js');

/** Source files a rule applies to: app and package source, Edge Functions and scripts. Not tests, bundles, or tools/. */
function sourceFiles(): string[] {
  const roots = ['apps', 'packages', 'supabase/functions', 'scripts'].map((r) => join(ROOT, r));
  return roots.flatMap((root) =>
    walk(root, (f) => /\.(ts|tsx|mjs|cjs|js)$/.test(f) && !isTest(f) && !isBundle(f) && !f.endsWith('.d.ts')),
  );
}

function stripComments(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n');
}

const sampleBuyer = (milestone: string) =>
  renderBuyerNoticeEmail({
    milestone,
    requestId: ID,
    requestTitle: 'Two-bedroom shortlet, Lekki',
    quoteTotalMinor: 18500000,
    vendorName: 'Lekki Stays',
    logoUrl: LOGO,
  });

describe('rule 1: one branded layout', () => {
  it('renderEmail has the logo header, orange label, heading, body, summary, one button, the plain link, and the footer', () => {
    const mail = sampleBuyer('first_quote');
    expect(mail.html).toContain('alt="AskAlert"');
    expect(mail.html).toContain('#ff7500');
    expect(mail.html).toContain('<h1');
    expect(mail.html).toContain('If the button does not work, paste this link into your browser');
    expect((mail.html.match(/bgcolor="#ff7500"/g) ?? []).length).toBe(1);
    expect(mail.html).toContain('Manage notifications');
    expect(mail.html).toContain('/app/notifications/');
    expect(mail.html).toContain('support@askalert.com');
    expect(mail.text).toContain('Manage notifications: https://www.askalert.com/app/notifications/');
    expect(mail.text).toContain(`https://www.askalert.com/app/request/open/?id=${ID}`);
  });

  it('every buyer, vendor-event and vendor-status email goes through it', () => {
    const all = [
      ...BUYER_NOTICE_MILESTONES.map((m) => sampleBuyer(m)),
      ...VENDOR_EVENT_KINDS.map((kind) =>
        renderVendorEventEmail({ kind, title: 'A title', body: 'A body.', path: '/vendor/leads/', logoUrl: LOGO }),
      ),
      ...VENDOR_STATUS_KINDS.map((kind) =>
        renderVendorStatusEmail({ kind, title: 'A title', body: 'A body.', deepLink: '/vendor/', logoUrl: LOGO }),
      ),
    ];
    expect(all.length).toBeGreaterThan(30);
    for (const mail of all) {
      expect(mail.html).toContain('<!--askalert-email:v1-->');
      expect(mail.html).toContain('alt="AskAlert"');
      expect(mail.html).toContain('Manage notifications');
      expect(mail.subject.length).toBeGreaterThan(5);
      expect(mail.subject.length).toBeLessThanOrEqual(80);
    }
  });

  it('has 2 to 4 summary lines on every buyer email that has the request title and a total', () => {
    for (const milestone of BUYER_NOTICE_MILESTONES) {
      const mail = sampleBuyer(milestone);
      const rows = (mail.html.match(/font-weight:600;color:#0f1545;vertical-align:top/g) ?? []).length;
      expect(rows).toBeGreaterThanOrEqual(2);
      expect(rows).toBeLessThanOrEqual(4);
    }
  });

  it('refuses more than 4 summary lines and empty fields', () => {
    const base = {
      subject: 'A subject',
      label: 'Label',
      heading: 'Heading',
      intro: 'Intro',
      button: { label: 'Open', path: '/app/' },
      footnote: 'Note',
      manage: 'buyer' as const,
      logoUrl: LOGO,
    };
    const rows = [1, 2, 3, 4, 5].map((n) => ({ label: `L${n}`, value: `V${n}` }));
    expect(() => renderEmail({ ...base, summary: rows })).toThrow(EmailRenderError);
    expect(() => renderEmail({ ...base, heading: ' ' })).toThrow(EmailRenderError);
  });

  it('has no plain-body senders: nothing outside the providers talks to a mail API or calls a provider directly', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      const path = rel(file);
      if (/(^|\/)providers\/(resend|brevo|fallback)\.ts$/.test(path)) continue;
      const text = stripComments(readFileSync(file, 'utf8'));
      if (/api\.resend\.com|api\.brevo\.com/.test(text)) offenders.push(`${path}: calls a mail API directly`);
      if (/\b(mailer|provider|resend|brevo)\.send\(/.test(text) && !path.endsWith('/send.ts')) {
        offenders.push(`${path}: calls a provider's send directly`);
      }
      if (/new (Resend|Brevo)EmailProvider\(/.test(text) && !/\b(sendEmail|sendBrandedEmail)\b/.test(text)) {
        offenders.push(`${path}: builds a provider but never uses the one sendEmail`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('rule 2: naked-email guard', () => {
  const calls: unknown[] = [];
  const provider: EmailProvider = {
    name: 'spy',
    send: async (input) => {
      calls.push(input);
      return { ok: true, providerId: 'x', provider: 'spy' };
    },
  };

  it('refuses a raw text body, a raw HTML body, and HTML that only imitates the layout', async () => {
    const onRefused = vi.fn();
    const bodies = [
      { html: '', text: 'Hello, your quote is ready.' },
      { html: '<p>Hello</p><a href="https://x.example">Open</a>', text: 'Hello' },
      { html: '<html><body><img alt="AskAlert"/></body></html>', text: 'Hello' },
    ];
    for (const body of bodies) {
      const result = await sendEmail(provider, { to: 'a@b.co', subject: 'Hi', idempotencyKey: 'k', ...body }, onRefused);
      expect(result).toEqual({ ok: false, errorCode: 'not_branded', provider: 'spy' });
    }
    expect(calls).toHaveLength(0);
    expect(onRefused).toHaveBeenCalledTimes(3);
    expect(onRefused).toHaveBeenCalledWith('not_branded');
  });

  it('sends a rendered email', async () => {
    const mail = sampleBuyer('quotes_ready');
    const result = await sendEmail(provider, { to: 'a@b.co', subject: mail.subject, html: mail.html, text: mail.text, idempotencyKey: 'k' });
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('sends the sign-in layout too (same marker)', async () => {
    const html = renderAuthEmailHtml({ logoUrl: LOGO, siteUrl: 'https://www.askalert.com', preheader: 'p', headline: 'h', intro: 'i', footerNote: 'f' });
    const result = await sendEmail(provider, { to: 'a@b.co', subject: 's', html, text: 'h', idempotencyKey: 'k2' });
    expect(result.ok).toBe(true);
  });

  it('the providers refuse a raw body themselves, before any network call', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const raw = { to: 'a@b.co', subject: 'Hi', html: '<p>raw</p>', text: 'raw', idempotencyKey: 'k' };
    expect(await new ResendEmailProvider('re_x', 'A <n@askalert.com>').send(raw)).toMatchObject({ ok: false, errorCode: 'not_branded' });
    expect(await new BrevoEmailProvider('key', 'n@askalert.com').send(raw)).toMatchObject({ ok: false, errorCode: 'not_branded' });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('the Edge Functions mark the delivery failed with not_branded and raise the hourly alert', () => {
    const buyer = readFileSync(join(ROOT, 'supabase/functions/process-jobs/buyer-deliveries.ts'), 'utf8');
    expect(buyer).toMatch(/NOT_BRANDED \? NOT_BRANDED/);
    expect(buyer).toMatch(/raiseJobAlert\(client, 'buyer_email', NOT_BRANDED\)/);
    const vendor = readFileSync(join(ROOT, 'supabase/functions/send-vendor-status-email/index.ts'), 'utf8');
    expect(vendor).toMatch(/ops_raise_job_alert/);
    expect(vendor).toMatch(/NOT_BRANDED/);
  });
});

describe('rule 3: links', () => {
  it('the only buyer request link shape is /app/request/open/?id=<id>', () => {
    expect(webLinks.request(ID)).toBe(`/app/request/open/?id=${ID}`);
    expect(webLinks.quote(ID)).toBe(`/app/request/open/?id=${ID}`);
  });

  it('repairs every old shape it knows, and says which shapes there are', () => {
    expect(normalizeWebPath(`/app/request/${ID}`)).toBe(`/app/request/open/?id=${ID}`);
    expect(normalizeWebPath(`/app/request/${ID}/success`)).toBe(`/app/request/done/?id=${ID}`);
    expect(normalizeWebPath(`/app/requests/detail/?id=${ID}`)).toBe('/app/requests/');
    expect(normalizeWebPath(`/app/invoice/?id=${ID}`)).toBe(`/checkout/?id=${ID}`);
    expect(normalizeWebPath('/vendor/help/')).toBe('/app/help/');
    expect(normalizeWebPath('/app/?tab=credits')).toBe('/app/credits/');
    expect(normalizeWebPath('https://evil.example/app/')).toBeNull();
    expect(normalizeWebPath('//evil.example')).toBeNull();
    expect(OLD_LINK_SHAPE_NAMES.length).toBeGreaterThanOrEqual(10);
  });

  it('a button never carries a path the static export does not serve', () => {
    const mail = renderBuyerNoticeEmail({ milestone: 'first_quote', requestId: ID, path: '/app/request/somewhere/else/entirely', logoUrl: LOGO });
    expect(mail.html).toContain(`https://www.askalert.com/app/request/open/?id=${ID}`);
    const vendor = renderVendorEventEmail({ kind: 'new_lead', title: 't', body: 'b', path: '/app/request/open/?id=1', logoUrl: LOGO });
    expect(vendor.html).toContain('https://www.askalert.com/vendor/');
  });

  /** Paths written as string literals in source, templates and migrations. */
  function literalPaths(text: string): string[] {
    const found: string[] = [];
    const pattern = /(['"`])(\/(?:app|vendor)(?:\/[A-Za-z0-9_\-/.]*)?)(?=[?'"`$]|\{\{|$)/g;
    for (const match of stripComments(text).matchAll(pattern)) found.push(match[2]!);
    return found;
  }

  it('no source file writes a link the static export does not serve', () => {
    const offenders = new Set<string>();
    // The link builder itself lists the old shapes it repairs. /app/new/<category>/ is built from a prefix.
    const ownRules = /(^|\/)web-links\.ts$/;
    const prefixes = new Set(['/app/new/', '/app/new']);
    for (const file of sourceFiles()) {
      const path = rel(file);
      if (ownRules.test(path)) continue;
      // A line that matches the current page (startsWith, pathname) is not a link.
      const lines = stripComments(readFileSync(file, 'utf8')).split('\n').filter((line) => !/startsWith\(|pathname/.test(line));
      for (const found of literalPaths(lines.join('\n'))) {
        if (prefixes.has(found) || /\/\[/.test(found)) continue;
        if (!isServedPath(found)) offenders.add(`${path}: ${found}`);
      }
    }
    expect([...offenders]).toEqual([]);
  });

  const REPAIR_MIGRATION = '20261211000105_vendor_event_emails_and_links.sql';

  // Applied function bodies that still write an old shape. The notifications triggers repair it before it is stored,
  // which tools/verify scenario 287 proves. A new migration must write the served shape; do not add to this list.
  const REPAIRED_ON_SAVE = new Set([
    '20261211000133_push_events_queue.sql: /vendor/help/',
    '20261211000181_money_read_one_reader.sql: /app/chat/',
    '20261211000182_counters_never_from_ceiling.sql: /app/chat/',
  ]);

  it('stored links are repaired by one function and a trigger, and later migrations write only served shapes', () => {
    const dir = join(ROOT, 'supabase/migrations');
    const repair = readFileSync(join(dir, REPAIR_MIGRATION), 'utf8');
    expect(repair).toMatch(/function public\.normalize_web_link/);
    expect(repair).toMatch(/create trigger notifications_normalize_link\s+before insert on public\.notifications/);
    const offenders: string[] = [];
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.sql') && n > REPAIR_MIGRATION)) {
      for (const found of literalPaths(readFileSync(join(dir, name), 'utf8'))) {
        if (!isServedPath(found) && !REPAIRED_ON_SAVE.has(`${name}: ${found}`)) offenders.push(`${name}: ${found}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the 404 page rewrites old links (client-side redirect in the static export)', () => {
    const notFound = readFileSync(join(ROOT, 'apps/web/src/app/not-found.tsx'), 'utf8');
    expect(notFound).toContain('LegacyLinkRedirect');
    const redirect = readFileSync(join(ROOT, 'apps/web/src/components/legacy-link-redirect.tsx'), 'utf8');
    expect(redirect).toContain('window.location.replace');
  });

  it('the copies of the link builder are the same file as the one in core', () => {
    const core = readFileSync(join(ROOT, 'packages/core/src/web-links.ts'), 'utf8');
    expect(readFileSync(join(ROOT, 'packages/emails/src/web-links.ts'), 'utf8')).toBe(core);
    const edge = readFileSync(join(ROOT, 'supabase/functions/_shared/auth-email/web-links.ts'), 'utf8');
    expect(edge).toBe(core);
  });
});

describe('rule 4: content', () => {
  it('has proper copy for first quote, shortlist ready, vendors contacted, request received, vendor offer and updated quote', () => {
    for (const milestone of ['first_quote', 'shortlist_ready', 'vendors_contacted', 'request_received', 'vendor_offer', 'updated_quote']) {
      const mail = sampleBuyer(milestone);
      expect(mail.subject).not.toBe('An update on your request');
      expect(mail.html).toContain('What happens next');
    }
  });

  it('shows the request title and the quote total, formatted in naira from kobo', () => {
    const mail = sampleBuyer('first_quote');
    expect(mail.html).toContain('Two-bedroom shortlet, Lekki');
    expect(mail.html).toMatch(/₦185,000/);
  });

  it('carries no vendor contact details, no budget, no escrow or hold wording', () => {
    for (const milestone of BUYER_NOTICE_MILESTONES) {
      const mail = sampleBuyer(milestone);
      const copy = `${mail.subject} ${mail.text}`;
      expect(bannedEmailWording(copy)).toBeNull();
      expect(copy).not.toMatch(/budget|ceiling/i);
      expect(copy).not.toMatch(/\+?234\d{8,}|\b0[789]\d{9}\b/);
      expect(copy.replace(/support@askalert\.com/g, '')).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    }
  });

  it('refuses text that breaks the wording rules', () => {
    expect(() => renderVendorEventEmail({ kind: 'update', title: 'Funds held', body: 'Held until later.', path: '/vendor/', logoUrl: LOGO })).toThrow(EmailRenderError);
    // A request title with banned wording is refused too, in the subject and the body.
    expect(() => renderVendorEventEmail({ kind: 'buyer_message', title: 'x', body: 'x', path: '/vendor/', facts: { requestTitle: 'Escrow job' }, logoUrl: LOGO })).toThrow(EmailRenderError);
  });
});

describe('rule 5: vendor events', () => {
  it('gives every vendor event kind a branded email', () => {
    for (const kind of VENDOR_EVENT_KINDS) {
      const mail = renderVendorEventEmail({ kind, title: 'Title', body: 'Body.', path: '/vendor/', logoUrl: LOGO });
      expect(mail.html).toContain('<!--askalert-email:v1-->');
      expect(mail.html).toContain('/vendor/notifications/');
    }
  });

  it('maps each notification event type to a kind, and anything unknown to a generic update', () => {
    expect(vendorEventKind('vendor_lead')).toBe('new_lead');
    expect(vendorEventKind('vendor_lead', 'Reminder: a lead is still open')).toBe('lead_reminder');
    expect(vendorEventKind('chat_message')).toBe('buyer_message');
    expect(vendorEventKind('quote_accepted')).toBe('quote_accepted');
    expect(vendorEventKind('booking.paid')).toBe('booking_confirmed');
    expect(vendorEventKind('visit_reminder_24h')).toBe('visit_reminder');
    expect(vendorEventKind('payout.paid')).toBe('payout');
    expect(vendorEventKind('wa_allowance_soft')).toBe('plan_allowance');
    expect(vendorEventKind('admin.grant_plan')).toBe('plan_allowance');
    expect(vendorEventKind('something_new')).toBe('update');
  });

  it('uses the same drain rules as review results: one row per notice, back-off, no double send', () => {
    const migration = readFileSync(join(ROOT, 'supabase/migrations/20261211000105_vendor_event_emails_and_links.sql'), 'utf8');
    expect(migration).toMatch(/on conflict \(notification_id\) do nothing/);
    expect(migration).toMatch(/notifications\.vendor_event_email/);
    const fn = readFileSync(join(ROOT, 'supabase/functions/send-vendor-status-email/index.ts'), 'utf8');
    expect(fn).toMatch(/idempotencyKey: `vendor_status:\$\{row\.outbox_id\}`/);
    const original = readFileSync(join(ROOT, 'supabase/migrations/20260363000001_vendor_status_feedback.sql'), 'utf8');
    expect(original).toMatch(/attempts \+ 1 >= 5/);
  });
});

describe('rule 6: senders', () => {
  const env = (values: Record<string, string>) => ({ get: (name: string) => values[name] });

  it('uses the notifications sender with a support reply-to, and never the sign-in address', () => {
    const sender = resolveNotificationSender(
      env({ EMAIL_NOTIFICATIONS_FROM: 'AskAlert <notifications@askalert.com>', EMAIL_REPLY_TO: 'support@askalert.com', EMAIL_FROM: 'AskAlert <auth@askalert.com>' }),
    );
    expect(sender).toEqual({ from: 'AskAlert <notifications@askalert.com>', replyTo: 'support@askalert.com', supportEmail: 'support@askalert.com' });
    expect(resolveNotificationSender(env({ EMAIL_FROM: 'AskAlert <auth@askalert.com>' }))).toBeNull();
    expect(
      resolveNotificationSender(env({ EMAIL_NOTIFICATIONS_FROM: 'AskAlert <auth@askalert.com>', EMAIL_FROM: 'AskAlert <auth@askalert.com>', EMAIL_REPLY_TO: 'support@askalert.com' })),
    ).toBeNull();
    expect(resolveNotificationSender(env({ EMAIL_NOTIFICATIONS_FROM: 'AskAlert <notifications@askalert.com>' }))).toBeNull();
  });

  it('only the sign-in function reads EMAIL_FROM', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      const path = rel(file);
      if (path === 'supabase/functions/send-auth-email/index.ts' || path.endsWith('/senders.ts') || path.endsWith('/send-test-email.ts')) continue;
      if (/Deno\.env\.get\('(EMAIL_FROM|RESEND_FROM)'\)|process\.env\.(EMAIL_FROM|RESEND_FROM)/.test(stripComments(readFileSync(file, 'utf8')))) {
        offenders.push(path);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('rule 7: copy', () => {
  it('no email says staged payouts, and none says names are private', () => {
    const files = [
      ...walk(join(ROOT, 'packages/emails/src'), (f) => f.endsWith('.ts') && !isTest(f)),
      ...walk(join(ROOT, 'supabase/templates'), (f) => f.endsWith('.html')),
      ...walk(join(ROOT, 'supabase/functions/_shared/auth-email'), (f) => f.endsWith('.ts')),
    ];
    for (const file of files) {
      // staged-copy.ts is the one file that may hold the staged wording; it is gated by the runtime flag (stagedCopy).
      if (file.endsWith('staged-copy.ts')) continue;
      const text = readFileSync(file, 'utf8');
      expect(text, rel(file)).not.toMatch(/staged payouts?/i);
      expect(text, rel(file)).not.toMatch(/names stay private/i);
    }
    expect(sampleBuyer('vendors_contacted').text).toMatch(/Contact details stay private until payment/);
  });

  it('says the same thing in the milestone copy the in-app, push and WhatsApp notices use', () => {
    const core = readFileSync(join(ROOT, 'packages/core/src/buyer-milestones.ts'), 'utf8');
    expect(core).toContain('Contact details stay private until payment.');
    expect(core).not.toMatch(/Names stay private/);
    const migration = readFileSync(join(ROOT, 'supabase/migrations/20261211000294_after_payment_wording_and_whatsapp_phones.sql'), 'utf8');
    expect(migration).toContain('Contact details stay private until payment.');
  });
});
