import { PHONE_TAKEN_MESSAGE, phoneUniqueErrorMessage } from './phone';

export type SignUpOutcome = 'new' | 'exists' | 'resent';
export type SignUpResult = { error: string | null; outcome: SignUpOutcome | null; userId: string | null; hasSession: boolean };

export type SignUpClient = {
  rpc: (name: 'is_phone_taken', args: { p_phone: string; p_except_user_id: null }) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  auth: {
    signUp: (input: {
      email: string;
      password: string;
      options: { emailRedirectTo: string; captchaToken?: string; data: { display_name: string; phone_e164: string; plug_ticket?: string } };
    }) => Promise<{
      data: {
        user: { id: string; identities?: unknown[]; created_at?: string; confirmation_sent_at?: string } | null;
        session: unknown;
      };
      error: { message: string; code?: string; name?: string } | null;
    }>;
  };
};

export type SignUpRequest = { email: string; password: string; displayName: string; phoneE164: string; redirectTo: string; captchaToken?: string; plugTicket?: string | null };

export const OFFLINE_MESSAGE = 'We could not reach AskAlert. Check your connection and try again.';

/**
 * A new account's confirmation goes out as the account is created. Auth only re-sends one after its send window (60 seconds),
 * so a clearly older account in the response is one that was already waiting to be confirmed.
 */
const RESENT_AFTER_MS = 30_000;

const failed = (error: string): SignUpResult => ({ error, outcome: null, userId: null, hasSession: false });
const exists: SignUpResult = { error: null, outcome: 'exists', userId: null, hasSession: false };

const isNetworkError = (error: { message?: string; name?: string }) =>
  error.name === 'AuthRetryableFetchError' || /failed to fetch|fetch failed|networkerror|load failed/i.test(error.message ?? '');

type SignUpData = Awaited<ReturnType<SignUpClient['auth']['signUp']>>['data'];

/**
 * Reads only the sign-up response. Auth answers a confirmed account with a stand-in user that has no identities, and an
 * unconfirmed one with the stored user (identities kept, old created_at, fresh confirmation_sent_at).
 */
function readOutcome({ user, session }: SignUpData): SignUpOutcome {
  if (session || !user) return 'new';
  if (user.identities && user.identities.length === 0) return 'exists';
  const age = Date.parse(user.confirmation_sent_at ?? '') - Date.parse(user.created_at ?? '');
  return age > RESENT_AFTER_MS ? 'resent' : 'new';
}

export async function submitSignUp(client: SignUpClient, request: SignUpRequest): Promise<SignUpResult> {
  try {
    const phone = await client.rpc('is_phone_taken', { p_phone: request.phoneE164, p_except_user_id: null });
    if (phone.error) return failed(isNetworkError(phone.error) ? OFFLINE_MESSAGE : phone.error.message);
    if (phone.data) return failed(PHONE_TAKEN_MESSAGE);
    const { data, error } = await client.auth.signUp({
      email: request.email.trim(),
      password: request.password,
      options: {
        emailRedirectTo: request.redirectTo,
        captchaToken: request.captchaToken,
        // A referral ticket is a random ID that works once. The code itself is never sent here.
        data: { display_name: request.displayName, phone_e164: request.phoneE164, ...(request.plugTicket ? { plug_ticket: request.plugTicket } : {}) },
      },
    });
    if (error) {
      if (error.code === 'user_already_exists') return exists;
      if (isNetworkError(error)) return failed(OFFLINE_MESSAGE);
      return failed(phoneUniqueErrorMessage(error.message) ?? error.message);
    }
    const outcome = readOutcome(data);
    if (outcome === 'exists') return exists;
    return { error: null, outcome, userId: data.user?.id ?? null, hasSession: Boolean(data.session) };
  } catch (thrown) {
    return failed(thrown instanceof Error && !isNetworkError(thrown) ? thrown.message : OFFLINE_MESSAGE);
  }
}
