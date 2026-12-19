import { describe, expect, it } from 'vitest';
import { FOOTER_TAGLINE, footerTagline, renderAuthEmailHtml, renderEmail, renderBuyerNoticeEmail } from './index';
import { NEUTRAL_COPY, stagedCopy } from './staged-copy';

const base = { logoUrl: 'https://www.askalert.com/logo.png', siteUrl: 'https://www.askalert.com' };

describe('the email footer follows the staged wording flag', () => {
  it('is neutral by default and for anything that is not exactly true', () => {
    expect(FOOTER_TAGLINE).toBe(NEUTRAL_COPY.footerTagline);
    for (const flag of [undefined, null, false]) expect(footerTagline(flag)).toBe(NEUTRAL_COPY.footerTagline);
    const html = renderAuthEmailHtml({ ...base, preheader: 'p', headline: 'Hello', intro: 'Intro text', footerNote: 'note' });
    expect(html).toContain(NEUTRAL_COPY.footerTagline);
    expect(html).not.toContain(stagedCopy(true).footerTagline);
  });

  it('carries the staged line when the flag is true, through the layout, renderEmail and a buyer notice', () => {
    const layout = renderAuthEmailHtml({ ...base, preheader: 'p', headline: 'Hello', intro: 'Intro text', footerNote: 'note', staged: true });
    expect(layout).toContain(stagedCopy(true).footerTagline);
    expect(layout).not.toContain(NEUTRAL_COPY.footerTagline);

    const mail = renderEmail({ ...base, subject: 'Subject', label: 'Label', heading: 'Heading', intro: 'Intro text', button: { label: 'Open', path: '/app/' }, footnote: 'note', staged: true });
    expect(mail.html).toContain(stagedCopy(true).footerTagline);
    const off = renderEmail({ ...base, subject: 'Subject', label: 'Label', heading: 'Heading', intro: 'Intro text', button: { label: 'Open', path: '/app/' }, footnote: 'note' });
    expect(off.html).toContain(NEUTRAL_COPY.footerTagline);

    const notice = (staged?: boolean) => renderBuyerNoticeEmail({ milestone: 'vendor_offer', requestId: 'r1', ...base, staged }).html;
    expect(notice(true)).toContain(stagedCopy(true).footerTagline);
    expect(notice(false)).toContain(NEUTRAL_COPY.footerTagline);
    expect(notice()).toContain(NEUTRAL_COPY.footerTagline);
  });
});
