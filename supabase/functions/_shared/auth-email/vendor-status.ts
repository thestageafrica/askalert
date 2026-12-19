import { renderEmail } from './email.ts';
import { safeWebPath, webLinks } from './web-links.ts';

/**
 * Vendor status emails (profile review). They go through renderEmail like every other AskAlert email.
 */
export const VENDOR_STATUS_KINDS = [
  'submitted',
  'needs_info',
  'approved',
  'reinstated',
  'rejected',
  'suspended',
] as const;

export type VendorStatusKind = (typeof VENDOR_STATUS_KINDS)[number];

const COPY: Record<VendorStatusKind, { subject: string; label: string; ctaLabel: string; next: string }> = {
  submitted: { subject: 'We are checking your AskAlert profile', label: 'Profile review', ctaLabel: 'See your status', next: 'We tell you as soon as the check is done.' },
  needs_info: { subject: 'We need a bit more from you', label: 'Action needed', ctaLabel: 'Fix this', next: 'Send the missing items so we can finish the check.' },
  approved: { subject: 'You are approved on AskAlert', label: 'Approved', ctaLabel: 'Open your leads', next: 'New leads reach you here and on WhatsApp.' },
  reinstated: { subject: 'Your AskAlert account is back', label: 'Account restored', ctaLabel: 'Open your leads', next: 'New leads reach you again.' },
  rejected: { subject: 'An update on your AskAlert profile', label: 'Profile review', ctaLabel: 'See details', next: 'Open the app to read the reason.' },
  suspended: { subject: 'Your AskAlert vendor account is paused', label: 'Account paused', ctaLabel: 'See details', next: 'Open the app to see why and what to do.' },
};

const FOOTER_NOTE =
  'You are getting this because you have a vendor profile on AskAlert. Open the app to read the details.';

/**
 * Where each review result opens. Approved and reinstated vendors go to their leads. Every other result goes to the
 * onboarding page, which shows the status panel and the fix-it steps (the same panel the leads page shows). The link
 * stored on the notice is not used: it pointed approved vendors at the documents step.
 */
export const VENDOR_STATUS_TARGET: Readonly<Record<VendorStatusKind, string>> = {
  submitted: webLinks.vendor.onboarding(),
  needs_info: webLinks.vendor.onboarding(),
  approved: webLinks.vendor.leads(),
  reinstated: webLinks.vendor.leads(),
  rejected: webLinks.vendor.onboarding(),
  suspended: webLinks.vendor.onboarding(),
};

/** Only links inside the vendor area are allowed. Anything else goes to the vendor home. */
const SAFE_DEEP_LINK = /^\/vendor\/[a-z0-9/_-]*(\?[a-z0-9_=&-]*)?$/;

export function safeVendorDeepLink(path: string): string {
  const repaired = safeWebPath(path, webLinks.vendor.home());
  return SAFE_DEEP_LINK.test(repaired) ? repaired : webLinks.vendor.home();
}

export type VendorStatusEmailInput = {
  kind: VendorStatusKind;
  /** The in-app notification title and body. The email says the same thing. */
  title: string;
  body: string;
  /** The notice's stored link. Kept for the record; the button uses VENDOR_STATUS_TARGET. */
  deepLink: string;
  logoUrl: string;
  siteUrl?: string;
  supportEmail?: string;
  /** Show the staged wording in the footer. Read from the database at send time; off unless true. */
  staged?: boolean;
};

export type VendorStatusEmail = { subject: string; html: string; text: string };

export function renderVendorStatusEmail(input: VendorStatusEmailInput): VendorStatusEmail {
  const copy = COPY[input.kind];
  const email = renderEmail({
    subject: copy.subject,
    label: copy.label,
    heading: input.title,
    intro: input.body,
    summary: [{ label: 'What happens next', value: copy.next }],
    button: { label: copy.ctaLabel, path: VENDOR_STATUS_TARGET[input.kind] },
    footnote: FOOTER_NOTE,
    manage: 'vendor',
    logoUrl: input.logoUrl,
    siteUrl: input.siteUrl,
    supportEmail: input.supportEmail,
    staged: input.staged,
  });
  return { subject: email.subject, html: email.html, text: email.text };
}
