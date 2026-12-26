import { UNNAMED_REFUND_EVENT, isUnnamedRefund, secretsMatch } from '../../../supabase/functions/_shared/webhook-guard';
import { forwardToSupabase } from './forward';
import { logInfo, safeName } from './log';

export function verifyFlutterwaveSignature(secretHash: string, verifHashHeader: string | null): Promise<boolean> {
  return secretsMatch(verifHashHeader, secretHash);
}

export function isNoiseFlutterwaveEvent(eventName: string | undefined): boolean {
  if (!eventName) {
    return true;
  }
  return !(
    eventName === 'charge.completed' ||
    eventName.startsWith('transfer.') ||
    eventName.startsWith('refund.')
  );
}

export async function handleFlutterwavePost(options: {
  rawBody: string;
  verifHashHeader: string | null;
  flutterwaveSecretHash: string;
  sharedSecret: string;
  supabaseFunctionUrl: string;
  supabaseAnonKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<Response> {
  const valid = await verifyFlutterwaveSignature(
    options.flutterwaveSecretHash,
    options.verifHashHeader,
  );
  if (!valid) {
    logInfo('flutterwave_reject', { code: 'invalid_signature' });
    return new Response('Unauthorized', { status: 401 });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(options.rawBody) as unknown;
  } catch {
    logInfo('flutterwave_reject', { code: 'invalid_json' });
    return new Response('Bad Request', { status: 400 });
  }

  const named =
    typeof parsed === 'object' &&
    parsed !== null &&
    'event' in parsed &&
    typeof (parsed as { event?: unknown }).event === 'string'
      ? (parsed as { event: string }).event
      : '';
  // A refund message without a name goes to the refund status check instead of being dropped.
  const event = named || (isUnnamedRefund(parsed) ? UNNAMED_REFUND_EVENT : 'unknown');

  if (isNoiseFlutterwaveEvent(event)) {
    logInfo('flutterwave_noise', { event: safeName(event) });
    return new Response(JSON.stringify({ ok: true, dropped: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  logInfo('flutterwave_accepted', { event: safeName(event) });

  const forward = await forwardToSupabase({
    url: options.supabaseFunctionUrl,
    sharedSecret: options.sharedSecret,
    source: 'flutterwave',
    supabaseAnonKey: options.supabaseAnonKey,
    body: {
      source: 'flutterwave',
      provider_key: 'flutterwave',
      event,
      payload: parsed,
    },
    fetchImpl: options.fetchImpl,
  });

  // A 200 here would tell Flutterwave the payment message was received when it was not.
  return new Response(
    JSON.stringify({
      ok: forward.ok,
      upstreamOk: forward.ok,
      upstreamStatus: forward.status,
    }),
    {
      status: forward.ok ? 200 : 502,
      headers: { 'content-type': 'application/json' },
    },
  );
}
