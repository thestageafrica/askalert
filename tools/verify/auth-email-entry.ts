/** Test entry: the real send-auth-email function, with the email provider's address pointed at a local stand-in. */
const real = globalThis.fetch;
const provider = Deno.env.get('FAKE_PROVIDER_URL')!;
globalThis.fetch = (input, init) =>
  String(input).startsWith('https://api.resend.com/') ? real(provider, init) : Promise.reject(new Error('blocked_outbound'));
await import('../../supabase/functions/send-auth-email/index.ts');
