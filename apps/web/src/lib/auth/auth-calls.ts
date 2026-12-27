/** The auth calls Supabase guards with CAPTCHA. Each takes the token when there is one. */
type Result = Promise<{ error: { message: string } | null }>;

export type AuthCallsClient = {
  signInWithOtp: (input: { email: string; options: { emailRedirectTo: string; captchaToken?: string } }) => Result;
  resetPasswordForEmail: (email: string, options: { redirectTo: string; captchaToken?: string }) => Result;
  resend: (input: { type: 'signup'; email: string; options: { emailRedirectTo: string; captchaToken?: string } }) => Result;
};

export const emailLinkSignIn = (auth: AuthCallsClient, email: string, redirectTo: string, captchaToken?: string) =>
  auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo, captchaToken } });

export const passwordReset = (auth: AuthCallsClient, email: string, redirectTo: string, captchaToken?: string) =>
  auth.resetPasswordForEmail(email, { redirectTo, captchaToken });

export const resendSignUp = (auth: AuthCallsClient, email: string, redirectTo: string, captchaToken?: string) =>
  auth.resend({ type: 'signup', email, options: { emailRedirectTo: redirectTo, captchaToken } });
