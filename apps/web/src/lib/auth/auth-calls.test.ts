import { describe, expect, it } from 'vitest';
import { emailLinkSignIn, passwordReset, passwordSignIn, resendSignUp, type AuthCallsClient } from './auth-calls';
import { submitSignUp, type SignUpClient } from './sign-up';

function stub() {
  const sent: unknown[] = [];
  const record = async (...args: unknown[]) => {
    sent.push(args);
    return { error: null };
  };
  const auth: AuthCallsClient = { signInWithPassword: record, signInWithOtp: record, resetPasswordForEmail: record, resend: record };
  return { auth, sent };
}

describe('the captcha token reaches Supabase', () => {
  it('password sign-in', async () => {
    const { auth, sent } = stub();
    await passwordSignIn(auth, 'a@example.test', 'x', 'tok');
    expect(JSON.stringify(sent)).toContain('"captchaToken":"tok"');
  });
  it('email link sign-in', async () => {
    const { auth, sent } = stub();
    await emailLinkSignIn(auth, 'a@example.test', 'http://localhost/c/', 'tok');
    expect(JSON.stringify(sent)).toContain('"captchaToken":"tok"');
  });
  it('password reset', async () => {
    const { auth, sent } = stub();
    await passwordReset(auth, 'a@example.test', 'http://localhost/r/', 'tok');
    expect(JSON.stringify(sent)).toContain('"captchaToken":"tok"');
  });
  it('resending a confirmation', async () => {
    const { auth, sent } = stub();
    await resendSignUp(auth, 'a@example.test', 'http://localhost/c/', 'tok');
    expect(JSON.stringify(sent)).toContain('"captchaToken":"tok"');
  });
  it('sign-up', async () => {
    let options: unknown;
    const client: SignUpClient = {
      rpc: async () => ({ data: false, error: null }),
      auth: { signUp: async (input) => ((options = input.options), { data: { user: null, session: null }, error: null }) },
    };
    await submitSignUp(client, { email: 'a@example.test', password: 'x', displayName: 'T', phoneE164: '+2348031234567', redirectTo: 'http://localhost/c/', captchaToken: 'tok' });
    expect(options).toMatchObject({ captchaToken: 'tok' });
  });
});
