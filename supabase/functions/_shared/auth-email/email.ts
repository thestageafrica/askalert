import { publicSiteUrl } from './confirmation-url.ts';
import { hasBrandedMarker, renderAuthEmailHtml, renderAuthEmailText } from './layout.ts';
import { NOTIFICATION_SETTINGS_PATH, absoluteWebUrl } from './web-links.ts';

/**
 * renderEmail is the only way to make the body of a transactional email. It uses the shared layout (logo header,
 * orange label, heading, body, summary lines, one primary button, the plain link under it, footer with Manage
 * notifications and support). The one send function (send.ts) accepts nothing else.
 */

export const DEFAULT_SUPPORT_EMAIL = 'support@askalert.com';

export type EmailSummaryRow = { label: string; value: string };

export type RenderEmailInput = {
  subject: string;
  /** The small orange label above the heading, e.g. "Your request". */
  label: string;
  heading: string;
  intro: string;
  /** 2 to 4 lines: request title, quote total, what happens next. Empty or missing is allowed for short notices. */
  summary?: ReadonlyArray<EmailSummaryRow>;
  /** A site path (repaired by the link builder), or for internal admin alerts only, a full https address. */
  button: { label: string; path?: string; absoluteUrl?: string };
  /** One short line under the button. */
  footnote: string;
  /** Which notification settings page the footer links to. Internal admin alerts leave it out. */
  manage?: 'buyer' | 'vendor';
  /** One-click unsubscribe page for this person, mode and group. Never set for a message that cannot be switched off. */
  unsubscribeUrl?: string;
  logoUrl: string;
  siteUrl?: string;
  supportEmail?: string;
  /** Show the staged wording in the footer. Read from the database at send time; off unless true. */
  staged?: boolean;
  preheader?: string;
};

export type BrandedEmail = Readonly<{
  brand: 'askalert-branded-v1';
  subject: string;
  html: string;
  text: string;
}>;

export const MAX_SUMMARY_ROWS = 4;

/** Wording the copy rules keep out of every email. */
const BANNED_EMAIL_WORDING: RegExp[] = [
  /\bescrow\b/i,
  /\bheld\b/i,
  /\bhold(?:s|ing)?\b/i,
  /\bprotected funds?\b/i,
  /\brelease funds?\b/i,
  /\bsafekeeping\b/i,
  /\bpaystack\b/i,
];

export function bannedEmailWording(text: string): string | null {
  for (const pattern of BANNED_EMAIL_WORDING) {
    if (pattern.test(text)) return pattern.source;
  }
  return null;
}

/** Preview and test text must never reach a real inbox. */
const SAMPLE_PREFIX = /^\s*sample\b/i;

export class EmailRenderError extends Error {
  readonly code: 'empty_field' | 'too_many_summary_rows' | 'banned_wording' | 'sample_text';

  constructor(code: 'empty_field' | 'too_many_summary_rows' | 'banned_wording' | 'sample_text') {
    super(code);
    this.name = 'EmailRenderError';
    this.code = code;
  }
}

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function renderEmail(input: RenderEmailInput): BrandedEmail {
  const summary = (input.summary ?? [])
    .map((row) => ({ label: clean(row.label), value: clean(row.value) }))
    .filter((row) => row.label && row.value);
  if (summary.length > MAX_SUMMARY_ROWS) throw new EmailRenderError('too_many_summary_rows');

  const subject = clean(input.subject);
  const heading = clean(input.heading);
  const intro = clean(input.intro);
  const label = clean(input.label);
  if (!subject || !heading || !intro || !label || !input.button.label.trim()) {
    throw new EmailRenderError('empty_field');
  }
  if ([subject, heading, intro, label].some((part) => SAMPLE_PREFIX.test(part))) throw new EmailRenderError('sample_text');
  const everything = [subject, heading, intro, label, input.button.label, input.footnote, ...summary.map((r) => r.value)];
  // Internal admin alerts (full https button) quote what a buyer typed, so the wording rules do not apply to them.
  const internal = Boolean(input.button.absoluteUrl);
  if (!internal && everything.some((part) => bannedEmailWording(part) !== null)) {
    throw new EmailRenderError('banned_wording');
  }

  const siteUrl = publicSiteUrl(input.siteUrl);
  const layout = {
    logoUrl: input.logoUrl,
    siteUrl,
    preheader: clean(input.preheader ?? intro).slice(0, 140),
    headline: heading,
    intro,
    label,
    summary,
    ctaLabel: clean(input.button.label),
    ctaUrl:
      input.button.absoluteUrl && /^https:\/\//.test(input.button.absoluteUrl)
        ? input.button.absoluteUrl
        : absoluteWebUrl(input.button.path ?? '/app/', siteUrl),
    footerNote: clean(input.footnote),
    unsubscribeUrl: input.unsubscribeUrl && /^https:\/\//.test(input.unsubscribeUrl) ? input.unsubscribeUrl : undefined,
    manageUrl: input.manage ? `${siteUrl}${NOTIFICATION_SETTINGS_PATH[input.manage]}` : undefined,
    supportEmail: input.supportEmail ?? DEFAULT_SUPPORT_EMAIL,
    staged: input.staged === true,
  };

  return {
    brand: 'askalert-branded-v1',
    subject,
    html: renderAuthEmailHtml(layout),
    text: renderAuthEmailText(layout),
  };
}

/** True only for a body made by the shared layout. */
export function isBrandedBody(email: { html: string; text: string }): boolean {
  return hasBrandedMarker(email.html) && email.text.trim().length > 0 && email.html.includes('alt="AskAlert"');
}
