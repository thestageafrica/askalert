import { describe, expect, it } from 'vitest';

// The email layout lives with the edge functions; a path built at run time keeps their imports out of this typecheck.
const MAIL = ['..', '..', '..', '..', '..', 'supabase', 'functions', '_shared', 'account-mail'].join('/');
type Render = (kind: 'staff_invite', data: { link: string; hours: number }, logo: string) => { text: string };

describe('staff invitation email', () => {
  it('says the Cloudflare Access step, and carries no role, note or internal id', async () => {
    const { renderAccountMail } = (await import(MAIL)) as { renderAccountMail: Render };
    const link = `https://admin.askalert.com/accept-invite/#token=${'ab'.repeat(32)}`;
    const mail = renderAccountMail('staff_invite', { link, hours: 48 }, 'https://www.askalert.com/l.png');
    expect(mail.text).toContain('Add this email to the Cloudflare Access policy for admin.askalert.com before they sign in');
    expect(mail.text).toContain('48 hours');
    expect(mail.text).toContain(link);
    expect(mail.text).not.toMatch(/super admin|operations|support admin|read-only|[0-9a-f]{8}-[0-9a-f]{4}/i);
  });
});
