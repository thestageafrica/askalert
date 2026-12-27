import { renderAccountMail, type AccountMailData, type AccountMailKind } from './account-mail.ts';
import { addressOf, resolveNotificationSender } from './auth-email/senders.ts';
import { sendEmail } from './auth-email/send.ts';
import type { EmailProvider } from './auth-email/types.ts';
import { BrevoEmailProvider } from './auth-email/providers/brevo.ts';
import { FallbackEmailProvider } from './auth-email/providers/fallback.ts';
import { ResendEmailProvider } from './auth-email/providers/resend.ts';

/** True when a provider took it. Never logs the address or the body. */
export async function sendAccountMail(to: string, kind: AccountMailKind, data: AccountMailData = {}): Promise<boolean> {
  const sender = resolveNotificationSender(Deno.env);
  if (!sender) return false;
  const logoUrl = Deno.env.get('EMAIL_LOGO_URL') ?? 'https://www.askalert.com/brand/askalert-logo-email.png';
  const providers: EmailProvider[] = [new ResendEmailProvider(Deno.env.get('RESEND_API_KEY') ?? '', sender.from)];
  const brevo = Deno.env.get('BREVO_API_KEY') ?? '';
  if (brevo) providers.push(new BrevoEmailProvider(brevo, addressOf(sender.from) ?? '', 'AskAlert'));
  const mail = renderAccountMail(kind, data, logoUrl);
  const result = await sendEmail(new FallbackEmailProvider(providers, () => undefined), {
    to,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    from: sender.from,
    replyTo: sender.replyTo,
    idempotencyKey: `account:${kind}:${crypto.randomUUID()}`,
  });
  return result.ok;
}
