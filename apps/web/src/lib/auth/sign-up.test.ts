import { describe, expect, it } from 'vitest';
import { submitSignUp, type SignUpClient } from './sign-up';

const request = { email: 'new@example.test', password: 'x', displayName: 'Test', phoneE164: '+2348031234567', redirectTo: 'http://localhost/auth/callback/' };
const NOW = '2026-01-02T10:00:00.000Z';
type Response = Awaited<ReturnType<SignUpClient['auth']['signUp']>>;

const user = (over: Partial<NonNullable<Response['data']['user']>> = {}): Response => ({
  data: { user: { id: 'u1', identities: [{}], created_at: NOW, confirmation_sent_at: NOW, ...over }, session: null },
  error: null,
});

function stub(response: Response | Error, sent: string[] = []): SignUpClient {
  return {
    rpc: async () => ({ data: false, error: null }),
    auth: {
      signUp: async (input) => {
        sent.push(input.email);
        if (response instanceof Error) throw response;
        return response;
      },
    },
  };
}

const offline = 'We could not reach AskAlert. Check your connection and try again.';

describe('submitSignUp', () => {
  it('new email', async () => {
    const result = await submitSignUp(stub(user({ confirmation_sent_at: '2026-01-02T10:00:00.400Z' })), request);
    expect(result).toMatchObject({ error: null, outcome: 'new' });
  });

  it('existing confirmed email: the empty identities list', async () => {
    const result = await submitSignUp(stub(user({ identities: [] })), request);
    expect(result).toMatchObject({ error: null, outcome: 'exists' });
  });

  it('existing email when confirmations are off: the user_already_exists error', async () => {
    const response: Response = { data: { user: null, session: null }, error: { message: 'User already registered', code: 'user_already_exists' } };
    expect(await submitSignUp(stub(response), request)).toMatchObject({ error: null, outcome: 'exists' });
  });

  it('existing unconfirmed email: an older account with a fresh confirmation', async () => {
    const result = await submitSignUp(stub(user({ created_at: '2026-01-01T09:00:00.000Z' })), request);
    expect(result).toMatchObject({ error: null, outcome: 'resent' });
  });

  it('network error returned by the auth client', async () => {
    const response: Response = { data: { user: null, session: null }, error: { message: 'Failed to fetch', name: 'AuthRetryableFetchError' } };
    expect(await submitSignUp(stub(response), request)).toMatchObject({ error: offline, outcome: null });
  });

  it('network error thrown', async () => {
    expect(await submitSignUp(stub(new TypeError('Failed to fetch')), request)).toMatchObject({ error: offline, outcome: null });
  });

  it('network error on the phone check, which runs first', async () => {
    const client: SignUpClient = { ...stub(user()), rpc: async () => ({ data: null, error: { message: 'TypeError: Failed to fetch' } }) };
    expect(await submitSignUp(client, request)).toMatchObject({ error: offline, outcome: null });
  });

  it('spaces are trimmed and capitals do not change the outcome', async () => {
    const sent: string[] = [];
    const result = await submitSignUp(stub(user({ identities: [] }), sent), { ...request, email: '  New@Example.TEST  ' });
    expect(sent).toEqual(['New@Example.TEST']);
    expect(result.outcome).toBe('exists');
  });
});
