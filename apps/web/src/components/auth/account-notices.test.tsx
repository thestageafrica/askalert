import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ExistingAccountNotice, ResentNotice } from './account-notices';

describe('account notices', () => {
  it('existing account: an error with both ways on, and no "check your email"', () => {
    const html = renderToStaticMarkup(<ExistingAccountNotice onSignIn={() => {}} onResetPassword={() => {}} />);
    expect(html).toContain('An account with this email already exists. Sign in, or reset your password.');
    expect(html).toContain('Sign in');
    expect(html).toContain('Reset password');
    expect(html.toLowerCase()).not.toContain('check your email');
  });

  it('unconfirmed account: says a new link was sent', () => {
    expect(renderToStaticMarkup(<ResentNotice />)).toContain('We have sent a new confirmation link. Check your email, including spam.');
  });
});
