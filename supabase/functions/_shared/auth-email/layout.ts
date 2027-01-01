import { fixAcronyms } from './display-label.ts';
import { NEUTRAL_COPY, stagedCopy } from './staged-copy.ts';
export type LayoutInput = {
  logoUrl: string;
  siteUrl: string;
  preheader: string;
  headline: string;
  intro: string;
  ctaLabel?: string;
  ctaUrl?: string;
  code?: string;
  footerNote: string;
  /** The small orange label above the heading. Defaults to the brand line. */
  label?: string;
  /** 2 to 4 short lines: request title, quote total, what happens next. */
  summary?: ReadonlyArray<{ label: string; value: string }>;
  /** "Manage notifications" link in the footer (absolute URL). */
  manageUrl?: string;
  /** "Unsubscribe" link in the footer (absolute URL). Left out for messages that cannot be switched off. */
  unsubscribeUrl?: string;
  /** Support address shown in the footer. */
  supportEmail?: string;
  /** The body as safe HTML made by renderRich, in place of the one intro paragraph. Never anything a person typed. */
  richHtml?: string;
  /** Where the company is, for the footer. */
  address?: string;
  /** Show the staged wording in the footer. Off unless true. */
  staged?: boolean;
};

/**
 * Every email made by this layout carries this marker. The one send function refuses a body without it, so a plain
 * text or hand-written HTML email cannot go out.
 */
export const BRANDED_MARKER = 'askalert-email:v1';
export const BRANDED_MARKER_HTML = `<!--${BRANDED_MARKER}-->`;

export function hasBrandedMarker(html: string): boolean {
  return html.includes(BRANDED_MARKER_HTML);
}

export const DEFAULT_LABEL = 'Ask. Alert. Delivered.';
/** Only claims we can make today. Payment-staging wording is left out until it is live and approved. */
export const FOOTER_TAGLINE: string = NEUTRAL_COPY.footerTagline;

/** The footer line for the current flag. The neutral line unless the flag is exactly true. */
export function footerTagline(staged: boolean | null | undefined): string {
  return stagedCopy(staged).footerTagline;
}

/** AC, TV and the like in capitals, in every sentence of every email. */
function withAcronyms(input: LayoutInput): LayoutInput {
  return {
    ...input,
    headline: fixAcronyms(input.headline),
    intro: fixAcronyms(input.intro),
    preheader: fixAcronyms(input.preheader),
    footerNote: fixAcronyms(input.footerNote),
    summary: input.summary?.map((row) => ({ ...row, label: fixAcronyms(row.label), value: fixAcronyms(row.value) })),
  };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function renderAuthEmailHtml(rawInput: LayoutInput): string {
  const input = withAcronyms(rawInput);
  const logoUrl = escapeHtml(input.logoUrl);
  const siteUrl = escapeHtml(input.siteUrl);
  const headline = escapeHtml(input.headline);
  const intro = escapeHtml(input.intro);
  const footerNote = escapeHtml(input.footerNote);
  const preheader = escapeHtml(input.preheader);
  const label = escapeHtml(input.label ?? DEFAULT_LABEL);

  const summaryBlock =
    input.summary && input.summary.length > 0
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px 0;background:#f6f7fb;border-radius:12px;">
          ${input.summary
            .map(
              (row) => `<tr>
            <td style="padding:10px 14px;font-size:13px;color:#5b628a;width:38%;vertical-align:top;">${escapeHtml(row.label)}</td>
            <td style="padding:10px 14px;font-size:14px;font-weight:600;color:#0f1545;vertical-align:top;">${escapeHtml(row.value)}</td>
          </tr>`,
            )
            .join('\n          ')}
        </table>`
      : '';

  const manageLink = input.manageUrl
    ? `<a href="${escapeHtml(input.manageUrl)}" style="color:#8a90b0;text-decoration:underline;">Manage notifications</a>
                  ·
                  `
    : '';
  const unsubscribeLink = input.unsubscribeUrl
    ? `<a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#8a90b0;text-decoration:underline;">Unsubscribe from these emails</a>
                  ·
                  `
    : '';
  const supportLink = input.supportEmail
    ? `<a href="mailto:${escapeHtml(input.supportEmail)}" style="color:#8a90b0;text-decoration:underline;">${escapeHtml(input.supportEmail)}</a>
                  ·
                  `
    : '';

  const ctaBlock =
    input.ctaLabel && input.ctaUrl
      ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px 0;">
          <tr>
            <td align="center" bgcolor="#ff7500" style="border-radius:999px;">
              <a href="${escapeHtml(input.ctaUrl)}" style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:700;color:#0f1545;text-decoration:none;border-radius:999px;">
                ${escapeHtml(input.ctaLabel)}
              </a>
            </td>
          </tr>
        </table>
        <p style="margin:0 0 8px 0;font-size:13px;line-height:1.55;color:#5b628a;">
          If the button does not work, paste this link into your browser:
        </p>
        <p style="margin:0 0 20px 0;font-size:12px;line-height:1.5;word-break:break-all;">
          <a href="${escapeHtml(input.ctaUrl)}" style="color:#ff7500;text-decoration:underline;">${escapeHtml(input.ctaUrl)}</a>
        </p>`
      : '';

  const codeBlock = input.code
    ? `<p style="margin:0 0 20px 0;font-size:28px;letter-spacing:0.18em;font-weight:800;color:#0f1545;">${escapeHtml(input.code)}</p>`
    : '';

  return `<!DOCTYPE html>
${BRANDED_MARKER_HTML}
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <title>${headline}</title>
  </head>
  <body style="margin:0;padding:0;background:#f6f7fb;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f1545;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${preheader}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f6f7fb;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #e3e6f0;">
            <tr>
              <td style="padding:28px 28px 16px 28px;background:#0a0f33;">
                <img src="${logoUrl}" width="168" height="36" alt="AskAlert" style="display:block;border:0;outline:none;text-decoration:none;height:36px;width:auto;max-width:180px;" />
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <p style="margin:0 0 8px 0;font-size:12px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#ff7500;">
                  ${label}
                </p>
                <h1 style="margin:0 0 12px 0;font-size:24px;line-height:1.25;color:#0f1545;">${headline}</h1>
                ${input.richHtml ?? `<p style="margin:0 0 20px 0;font-size:15px;line-height:1.6;color:#1d2468;">${intro}</p>`}
                ${summaryBlock}
                ${codeBlock}
                ${ctaBlock}
                <p style="margin:0;font-size:12px;line-height:1.55;color:#5b628a;">${footerNote}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 28px 28px 28px;background:#f6f7fb;border-top:1px solid #e3e6f0;">
                <p style="margin:0 0 6px 0;font-size:13px;font-weight:700;color:#0f1545;">AskAlert</p>
                <p style="margin:0 0 10px 0;font-size:12px;line-height:1.5;color:#5b628a;">
                  ${footerTagline(input.staged)}
                </p>
                <p style="margin:0;font-size:11px;line-height:1.5;color:#8a90b0;">
                  ${manageLink}${unsubscribeLink}${supportLink}AskAlert Technologies Limited${input.address ? `, ${escapeHtml(input.address)}` : ''} ·
                  <a href="${siteUrl}" style="color:#8a90b0;text-decoration:underline;">${siteUrl.replace(/^https?:\/\//, '')}</a>
                  ·
                  <a href="${siteUrl}/privacy/" style="color:#8a90b0;text-decoration:underline;">Privacy</a>
                  ·
                  <a href="${siteUrl}/terms/" style="color:#8a90b0;text-decoration:underline;">Terms</a>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function renderAuthEmailText(rawInput: LayoutInput): string {
  const input = withAcronyms(rawInput);
  const lines = [
    input.headline,
    '',
    input.intro,
    '',
  ];
  for (const row of input.summary ?? []) {
    lines.push(`${row.label}: ${row.value}`);
  }
  if (input.summary && input.summary.length > 0) {
    lines.push('');
  }
  if (input.code) {
    lines.push(`Code: ${input.code}`, '');
  }
  if (input.ctaUrl) {
    lines.push(`${input.ctaLabel ?? 'Continue'}: ${input.ctaUrl}`, '');
  }
  lines.push(input.footerNote, '', input.address ? `AskAlert Technologies Limited, ${input.address}` : 'AskAlert · Lagos, Nigeria');
  if (input.manageUrl) {
    lines.push(`Manage notifications: ${input.manageUrl}`);
  }
  if (input.unsubscribeUrl) {
    lines.push(`Unsubscribe from these emails: ${input.unsubscribeUrl}`);
  }
  if (input.supportEmail) {
    lines.push(`Support: ${input.supportEmail}`);
  }
  lines.push(input.siteUrl);
  return lines.join('\n');
}
