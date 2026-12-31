import { isBrandedBody } from '../email.ts';
import type { EmailProvider, EmailSendInput, EmailSendResult } from '../types.ts';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

/** What became of an email: "delivered", "bounced" and so on. "unknown" when this key may not ask, null when the line failed. */
export async function resendLastEvent(apiKey: string, providerId: string, endpoint = RESEND_ENDPOINT): Promise<string | null> {
  try {
    const response = await fetch(`${endpoint}/${encodeURIComponent(providerId)}`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(4000) });
    if ([401, 403, 404].includes(response.status)) return 'unknown';
    const event = response.ok ? ((await response.json()) as { last_event?: unknown }).last_event : null;
    return typeof event === 'string' ? event.slice(0, 30) : null;
  } catch {
    return null;
  }
}

export class ResendEmailProvider implements EmailProvider {
  readonly name = 'resend';

  // Plain fields, not constructor parameter properties: the Node-based pre-deploy check loads this file with type
  // stripping, which does not support them.
  private readonly apiKey: string;
  private readonly from: string;
  private readonly timeoutMs: number;
  private readonly endpoint: string;

  constructor(
    apiKey: string,
    from: string,
    timeoutMs = 4000,
    /** Only the pre-deploy check changes this, so it can run without sending real mail. */
    endpoint = RESEND_ENDPOINT,
  ) {
    this.apiKey = apiKey;
    this.from = from;
    this.timeoutMs = timeoutMs;
    this.endpoint = endpoint;
  }

  async send(input: EmailSendInput): Promise<EmailSendResult> {
    if (!isBrandedBody(input)) {
      return { ok: false, errorCode: 'not_branded', provider: this.name };
    }
    if (!this.apiKey) {
      return { ok: false, errorCode: 'resend_missing_api_key', provider: this.name };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(this.endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': input.idempotencyKey.slice(0, 256),
        },
        body: JSON.stringify({
          from: input.from ?? this.from,
          ...(input.replyTo ? { reply_to: input.replyTo } : {}),
          to: [input.to],
          subject: input.subject,
          html: input.html,
          text: input.text,
          ...(input.headers ? { headers: input.headers } : {}),
        }),
      });

      if (response.ok) {
        const body = (await response.json()) as { id?: string };
        return {
          ok: true,
          provider: this.name,
          providerId: body.id ?? 'resend_ok',
        };
      }

      return {
        ok: false,
        provider: this.name,
        errorCode: `resend_http_${response.status}`,
      };
    } catch (error) {
      const aborted = error instanceof Error && error.name === 'AbortError';
      return {
        ok: false,
        provider: this.name,
        errorCode: aborted ? 'resend_timeout' : 'resend_network_error',
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
