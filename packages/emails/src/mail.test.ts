import { describe, expect, it } from 'vitest';
import { isBrandedBody } from './email';
import { renderStaffMail } from './mail';
import { signUnsubscribeToken, verifyUnsubscribeToken } from './unsubscribe';

const options = { logoUrl: 'https://www.askalert.com/logo.png', siteUrl: 'https://www.askalert.com', supportEmail: 'support@askalert.com', imageUrl: (p: string) => `https://files.example/${p}` };
const mail = { subject: 'About your review, {first_name}', body: 'Hi {first_name},\n\nYour ID is **{user_id}**.\n\n<script>alert(1)</script> [x](javascript:alert(1))\n\n[[Open]](/app/)', category: 'account' as const, firstName: '<img src=x onerror=1>', code: 'AK-AWM-XVC' };

describe('staff mail', () => {
  it('puts the fields in, keeps hostile text as text, and passes the brand check', () => {
    const out = renderStaffMail(mail, options);
    expect(isBrandedBody(out)).toBe(true);
    expect(out.html).toContain('<strong>AK-AWM-XVC</strong>');
    expect(out.html).toContain('&lt;img src=x onerror=1&gt;');
    expect(out.html).toContain('&lt;script&gt;');
    expect(out.html).not.toMatch(/<script|<img src=x|href="javascript/);
    expect(out.text).toContain('Open: https://www.askalert.com/app/');
    expect(out.html).not.toContain('Unsubscribe');
  });
  it('an offer needs its unsubscribe link, and the address is in the footer', () => {
    const offer = { ...mail, category: 'offer' as const, address: '1 Test Street, Lagos' };
    expect(() => renderStaffMail(offer, options)).toThrow('unsubscribe_missing');
    const out = renderStaffMail(offer, { ...options, unsubscribeUrl: 'https://www.askalert.com/unsubscribe/?t=abc' });
    expect(out.html).toContain('/unsubscribe/?t=abc');
    expect(out.html).toContain('1 Test Street, Lagos');
    expect(out.text).toContain('Unsubscribe from these emails');
  });
  it('the unsubscribe link knows the offers group', async () => {
    const token = await signUnsubscribeToken({ uid: '11111111-1111-4111-8111-111111111111', mode: 'buyer', group: 'offers' }, 'secret');
    expect(await verifyUnsubscribeToken(token, 'secret')).toMatchObject({ ok: true, payload: { group: 'offers' } });
  });
});
