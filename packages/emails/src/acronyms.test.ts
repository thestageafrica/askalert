import { describe, expect, it } from 'vitest';
import { renderEmail } from './email';

describe('AC and the other capitals in email', () => {
  it('writes AC in the heading, the text and the summary', () => {
    const mail = renderEmail({
      subject: 'Your Ac Repair quote', label: 'Your request', heading: 'Ac Repair quote', intro: 'You have a quote for Ac Servicing.',
      summary: [{ label: 'Service', value: 'Ac Repair' }], button: { label: 'Open', path: '/app/requests/' }, footnote: 'Short note.',
      manage: 'buyer', logoUrl: 'https://www.askalert.com/logo.png', siteUrl: 'https://www.askalert.com',
    });
    expect(mail.html).toContain('AC Repair quote');
    expect(mail.html).toContain('AC Servicing');
    expect(mail.html).not.toMatch(/\bAc (Repair|Servicing)/);
    expect(mail.text).toContain('AC Repair');
    expect(mail.text).not.toMatch(/\bAc (Repair|Servicing)/);
  });
});
