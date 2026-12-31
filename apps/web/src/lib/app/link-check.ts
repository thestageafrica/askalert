/**
 * A change that replaces a payment (another split, a new invoice, a cancelled invoice) is refused by the database while the old
 * payment page may still be paid. Then we have that page checked and closed at Flutterwave, and send the same change once more.
 */
import type { AskAlertSupabase } from '@askalert/db';

type Reply = { data: unknown; error: { message: string } | null };
type Client = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<Reply>;
  functions: { invoke: (name: string, opts: { method: 'POST'; body: unknown }) => Promise<{ data: unknown; error: unknown }> };
};

const WORDS = {
  link_already_paid: 'This was already paid, so nothing changed. Refresh to see your payment.',
  link_paid_late: 'Your payment came in after this invoice closed. We received it and will return it.',
  link_opening: 'Your payment page is still opening. Please try again in a moment.',
  link_check_unreachable: 'We could not check your last payment with Flutterwave, so nothing changed. Please try again in a minute.',
} as const;
type LinkCode = keyof typeof WORDS;
const isCode = (value: unknown): value is LinkCode => typeof value === 'string' && value in WORDS;

/** The sentence for one of these refusals, or null when the message is about something else. */
export function linkProblem(message: string | null | undefined): { code: LinkCode; text: string } | null {
  if (!message) return null;
  const code = (Object.keys(WORDS) as LinkCode[]).find((c) => message.includes(c));
  return code ? { code, text: WORDS[code] } : null;
}

async function checkLink(client: Client, paymentId: string): Promise<LinkCode | null> {
  const { error } = await client.functions.invoke('check-payment-link', { method: 'POST', body: { payment_id: paymentId } });
  if (!error) return null;
  const response = (error as { context?: Response }).context;
  const body = (await response?.clone?.().json().catch(() => null)) as { code?: unknown } | null | undefined;
  // No answer, or one we do not know: nobody told us the page is closed.
  return isCode(body?.code) ? body.code : 'link_check_unreachable';
}

export async function rpcAfterLinkCheck(anyClient: AskAlertSupabase, fn: string, args: Record<string, unknown>): Promise<Reply> {
  const client = anyClient as unknown as Client;
  let reply = await client.rpc(fn, args);
  // A payment can have been replaced before, so a second old page is possible. Three is more than there ever are.
  for (let turn = 0; turn < 3; turn += 1) {
    const paymentId = reply.error?.message.match(/link_check_needed:([0-9a-f-]{36})/i)?.[1];
    if (!paymentId) return reply;
    const problem = await checkLink(client, paymentId);
    if (problem) return { data: null, error: { message: problem } };
    reply = await client.rpc(fn, args);
  }
  return reply.error?.message.includes('link_check_needed') ? { data: null, error: { message: 'link_check_unreachable' } } : reply;
}
