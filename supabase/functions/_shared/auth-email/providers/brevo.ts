import { isBrandedBody } from '../email.ts';
import type { EmailProvider, EmailSendInput, EmailSendResult } from '../types.ts';

/** Brevo Transactional HTTP API — not SMTP. */
const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

export class BrevoEmailProvider implements EmailProvider {
  readonly name = 'brevo';

  constructor(
    private readonly apiKey: string,
    private readonly fromEmail: string,
    private readonly fromName = 'AskAlert',
    private readonly timeoutMs = 4000,
  ) {}

  private senderFor(input: EmailSendInput): { email: string; name: string } {
    const match = (input.from ?? '').match(/^(.*?)\s*<([^>]+)>$/);
    if (match) return { name: match[1]!.trim().replaceAll('"', '') || 'AskAlert', email: match[2]!.trim() };
    return { email: this.fromEmail, name: this.fromName };
  }

  async send(input: EmailSendInput): Promise<EmailSendResult> {
    if (!isBrandedBody(input)) {
      return { ok: false, errorCode: 'not_branded', provider: this.name };
    }
    if (!this.apiKey) {
      return { ok: false, errorCode: 'brevo_missing_api_key', provider: this.name };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(BREVO_ENDPOINT, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'api-key': this.apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender: this.senderFor(input),
          ...(input.replyTo ? { replyTo: { email: input.replyTo } } : {}),
          to: [{ email: input.to }],
          subject: input.subject,
          htmlContent: input.html,
          textContent: input.text,
          headers: {
            ...(input.headers ?? {}),
            'X-AskAlert-Idempotency-Key': input.idempotencyKey.slice(0, 256),
          },
        }),
      });

      if (response.ok) {
        const body = (await response.json()) as { messageId?: string };
        return {
          ok: true,
          provider: this.name,
          providerId: body.messageId ?? 'brevo_ok',
        };
      }

      return {
        ok: false,
        provider: this.name,
        errorCode: `brevo_http_${response.status}`,
      };
    } catch (error) {
      const aborted = error instanceof Error && error.name === 'AbortError';
      return {
        ok: false,
        provider: this.name,
        errorCode: aborted ? 'brevo_timeout' : 'brevo_network_error',
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
