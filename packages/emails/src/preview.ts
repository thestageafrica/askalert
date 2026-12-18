import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BUYER_NOTICE_MILESTONES,
  renderBuyerNoticeEmail,
  renderVendorEventEmail,
} from './notices';
import { PREVIEW_NOW, PREVIEW_VENDOR_ROWS, PREVIEW_VENDOR_STATUS_ROWS } from './preview-rows';
import { renderAuthEmails } from './render';
import { VENDOR_STATUS_KINDS, renderVendorStatusEmail } from './vendor-status';
import type { AuthEmailHookPayload, EmailActionType } from './types';

const root = dirname(fileURLToPath(import.meta.url));
const outDir = join(root, '..', 'preview');

const actions: EmailActionType[] = [
  'signup',
  'magiclink',
  'recovery',
  'invite',
  'email_change',
  'reauthentication',
];

function sample(action: EmailActionType): AuthEmailHookPayload {
  return {
    user: {
      id: '8484b834-f29e-4af2-bf42-80644d154f76',
      email: 'preview@askalert.com',
      new_email: action === 'email_change' ? 'new@askalert.com' : undefined,
    },
    email_data: {
      token: '305805',
      token_hash: `hash_${action}`,
      redirect_to: 'https://www.askalert.com/auth/callback/',
      email_action_type: action,
      site_url: 'https://www.askalert.com',
      token_new: action === 'email_change' ? '654321' : '',
      token_hash_new: action === 'email_change' ? 'hash_current' : '',
      old_email: '',
    },
  };
}

mkdirSync(outDir, { recursive: true });

const indexRows: string[] = [];

for (const action of actions) {
  const mails = renderAuthEmails(sample(action), {
    supabaseUrl: 'https://krrvatcjgytdbsiyvqyh.supabase.co',
    siteUrl: 'https://www.askalert.com',
    logoUrl: 'https://www.askalert.com/brand/askalert-logo-email.png',
  });

  mails.forEach((mail, index) => {
    const base = mails.length > 1 ? `${action}-${index + 1}` : action;
    writeFileSync(join(outDir, `${base}.html`), mail.html, 'utf8');
    writeFileSync(join(outDir, `${base}.txt`), mail.text, 'utf8');
    indexRows.push(`<li><a href="./${base}.html">${mail.subject}</a></li>`);
  });
}

const LOGO = 'https://www.askalert.com/brand/askalert-logo-email.png';
const noticeRows: string[] = [];
const noticeDir = join(outDir, 'notices');
mkdirSync(noticeDir, { recursive: true });

function writeNotice(name: string, mail: { subject: string; html: string; text: string }): void {
  writeFileSync(join(noticeDir, `${name}.html`), mail.html, 'utf8');
  writeFileSync(join(noticeDir, `${name}.txt`), mail.text, 'utf8');
  noticeRows.push(`<li><a href="./notices/${name}.html">${name}: ${mail.subject}</a></li>`);
}

// Example data only. No real names, numbers or addresses.
for (const milestone of BUYER_NOTICE_MILESTONES) {
  writeNotice(
    `buyer-${milestone}`,
    renderBuyerNoticeEmail({
      milestone,
      requestId: '3f2b7c1e-8a44-4d59-9f0e-5a7d2c9b1e60',
      requestTitle: 'Two-bedroom shortlet, Lekki',
      quoteTotalMinor: ['first_quote', 'quotes_ready', 'vendor_offer', 'updated_quote', 'negotiation_update'].includes(milestone)
        ? 18500000
        : null,
      vendorName: ['vendor_offer', 'updated_quote', 'first_quote'].includes(milestone) ? 'Lekki Stays' : null,
      quoteCount: milestone === 'shortlist_ready' ? 3 : null,
      quoteValidUntil: milestone === 'shortlist_reminder' ? '2026-12-24T16:00:00Z' : null,
      claimKind: milestone === 'claim_update' ? 'warranty_fault_returned' : null,
      claimStatus: milestone === 'claim_update' ? 'under_review' : null,
      now: PREVIEW_NOW,
      logoUrl: LOGO,
    }),
  );
}

for (const row of PREVIEW_VENDOR_ROWS) {
  writeNotice(
    `vendor-${row.kind}`,
    renderVendorEventEmail({
      kind: row.kind,
      eventType: row.eventType,
      title: row.title,
      body: row.body,
      path: row.url,
      facts: row.facts,
      now: PREVIEW_NOW,
      logoUrl: LOGO,
    }),
  );
}
// The generic update email, for a notice the database cannot describe.
writeNotice(
  'vendor-update',
  renderVendorEventEmail({
    kind: 'update',
    title: 'Your listing was updated',
    body: 'We updated your listing details.',
    path: '/vendor/profile/',
    logoUrl: LOGO,
  }),
);

for (const kind of VENDOR_STATUS_KINDS) {
  const copy = PREVIEW_VENDOR_STATUS_ROWS[kind];
  writeNotice(
    `vendor-status-${kind}`,
    renderVendorStatusEmail({
      kind,
      title: copy.title,
      body: copy.body,
      deepLink: '/vendor/onboarding/?step=documents',
      logoUrl: LOGO,
    }),
  );
}

writeFileSync(
  join(outDir, 'index.html'),
  `<!DOCTYPE html><html><body><h1>AskAlert email preview</h1><h2>Sign-in</h2><ul>${indexRows.join('')}</ul><h2>Buyer and vendor notices</h2><ul>${noticeRows.join('')}</ul></body></html>`,
  'utf8',
);

console.log(`Wrote ${indexRows.length + noticeRows.length} preview emails to ${outDir}`);
