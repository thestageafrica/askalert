/**
 * The vendor's payout account on WhatsApp: "Is this your account: NAME?" with Yes and No buttons.
 *
 * The vendor sends the bank and the 10-digit account number in one message. The worker resolves the
 * name and makes the provider account at that moment, but it stays unusable until the vendor taps
 * Yes. The number is used once: it is never stored, never logged and never repeated back (only the
 * last four digits are shown). The saved copy of the message has the number removed (see
 * redactAccountNumbers). Nothing here logs names, numbers or message text.
 */
import type { BookingReply } from './booking-inbound';

export const BANK_PENDING_KIND = 'bank_input';
const MAX_TRIES = 3;

export type BankResolveResult =
  | { status: 'ok'; checkId: string; accountName: string; bankName: string; last4: string; match: 'match' | 'review' }
  | { status: 'not_a_vendor' }
  | { status: 'identity_not_verified' }
  | { status: 'bank_not_found' }
  | { status: 'several_banks'; names: string[] }
  | { status: 'account_not_found' }
  | { status: 'too_many_checks' }
  | { status: 'error' };

export type BankAnswerResult = {
  status: 'confirmed' | 'discarded' | 'pending_review' | 'expired' | 'identity_not_verified' | 'not_found' | 'error';
  changed?: boolean;
  pausedUntil?: string | null;
};

export type BankInboundDeps = {
  siteUrl: string;
  getPending: (identityId: string) => Promise<{ kind: string; payload: Record<string, unknown> } | null>;
  setPending: (identityId: string, kind: string, payload: Record<string, unknown>) => Promise<void>;
  clearPending: (identityId: string) => Promise<void>;
  /** Is this person a vendor who can add an account? */
  isVendor: (userId: string) => Promise<boolean>;
  resolve: (input: { userId: string; bankText: string; accountNumber: string }) => Promise<BankResolveResult>;
  answer: (input: { userId: string; checkId: string; yes: boolean }) => Promise<BankAnswerResult>;
};

const text = (body: string): BookingReply => ({ kind: 'text', body });

const START = /^\s*(?:i\s+(?:want|need)\s+to\s+)?(?:add|change|update|set(?:\s*up)?|new)\s+(?:my\s+|a\s+|the\s+)?(?:payout\s+|bank\s+)?(?:bank|account)(?:\s+(?:account|details|number))?\s*\.?\s*$|^\s*bank\s+(?:account|details)\s*$/i;

export function wantsToAddBank(input: string): boolean {
  return START.test(input);
}

/** The 10-digit account number and the words around it. null when there is no number. */
export function parseBankMessage(input: string): { bankText: string; accountNumber: string } | null {
  const digits = input.match(/(?<!\d)\d{10}(?!\d)/g);
  if (!digits || digits.length !== 1) return null;
  const accountNumber = digits[0]!;
  const bankText = input.replace(accountNumber, ' ').replace(/[^\p{L}\p{N}\s&.'-]/gu, ' ').replace(/\s+/g, ' ').trim();
  return bankText.length >= 2 ? { bankText, accountNumber } : null;
}

/** Removes anything that looks like an account number from text that is about to be saved. */
export function redactAccountNumbers(input: string): { text: string; redacted: boolean } {
  const out = input.replace(/(?<!\d)\d{10}(?!\d)/g, '[account number]');
  return { text: out, redacted: out !== input };
}

const PROMPT =
  'Send your bank name and your 10-digit account number in one message, for example: GTBank 0123456789. We use the number once to check the name and do not keep it.';

function failureReply(result: BankResolveResult): string {
  switch (result.status) {
    case 'not_a_vendor':
      return 'This is for vendor accounts. Open the AskAlert app to set up your vendor profile first.';
    case 'identity_not_verified':
      return 'We need to finish verifying your identity before you can add a payout account. Open the app to continue.';
    case 'bank_not_found':
      return 'We could not find that bank. Send the bank name again with the 10-digit account number.';
    case 'several_banks':
      return `That matches more than one bank: ${result.names.slice(0, 4).join(', ')}. Send the full bank name with the account number.`;
    case 'account_not_found':
      return 'We could not find an account with those details. Check the bank and the number and send them again.';
    case 'too_many_checks':
      return 'You have tried a few times just now. Please wait an hour or add the account in the app.';
    default:
      return 'Something went wrong on our side. Please try again in a moment or add the account in the app.';
  }
}

export async function handleBankText(
  deps: BankInboundDeps,
  input: { userId: string; identityId: string; text: string },
): Promise<BookingReply[] | null> {
  const pending = await deps.getPending(input.identityId);
  const waiting = pending?.kind === BANK_PENDING_KIND;

  if (!waiting) {
    if (!wantsToAddBank(input.text)) return null;
    if (!(await deps.isVendor(input.userId))) return [text(failureReply({ status: 'not_a_vendor' }))];
    await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries: 0 });
    return [text(PROMPT)];
  }

  const tries = Number((pending!.payload as { tries?: number }).tries ?? 0) + 1;
  const parsed = parseBankMessage(input.text);
  if (!parsed) {
    if (tries >= MAX_TRIES) {
      await deps.clearPending(input.identityId);
      return [text('We could not read that. You can add the account in the app instead, or send "add bank" to try again.')];
    }
    await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries });
    return [text(PROMPT)];
  }

  // A failure must still answer the vendor, never leave them waiting.
  const result: BankResolveResult = await deps
    .resolve({ userId: input.userId, bankText: parsed.bankText, accountNumber: parsed.accountNumber })
    .catch((): BankResolveResult => ({ status: 'error' }));
  if (result.status !== 'ok') {
    if (result.status === 'bank_not_found' || result.status === 'several_banks' || result.status === 'account_not_found') {
      if (tries >= MAX_TRIES) {
        await deps.clearPending(input.identityId);
        return [text(`${failureReply(result)} You can also add the account in the app.`)];
      }
      await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries });
    } else {
      await deps.clearPending(input.identityId);
    }
    return [text(failureReply(result))];
  }

  await deps.clearPending(input.identityId);
  const review = result.match === 'review';
  const question = `Is this your account: ${result.accountName}? ${result.bankName}, ending ${result.last4}.`;
  const note = review ? '\n\nThis name is not the same as your verified name. If you say yes, an admin will check it before it is used.' : '';
  return [
    {
      kind: 'buttons',
      body: `${question}${note}`,
      buttons: [
        { id: `bank:yes:${result.checkId}`, title: review ? 'Send for review' : 'Yes, it is mine' },
        { id: `bank:no:${result.checkId}`, title: 'No' },
      ],
    },
  ];
}

const BUTTON = /^bank:(yes|no):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export async function handleBankButton(
  deps: BankInboundDeps,
  input: { userId: string; replyId: string },
): Promise<BookingReply[] | null> {
  const m = BUTTON.exec(input.replyId);
  if (!m) return null;
  const result = await deps.answer({ userId: input.userId, checkId: m[2]!, yes: m[1] === 'yes' });
  switch (result.status) {
    case 'confirmed':
      return [
        text(
          result.changed
            ? 'Saved. Because you changed your account, payouts are paused for a short time to keep your money safe. We will tell you when they start again.'
            : 'Saved. Your payout account is ready.',
        ),
      ];
    case 'pending_review':
      return [text('Thanks. An admin will check the name and we will tell you the result.')];
    case 'discarded':
      return [text('No problem. Nothing was saved. Send "add bank" to try again.')];
    case 'identity_not_verified':
      return [text('We need to finish verifying your identity first. Open the app to continue.')];
    case 'expired':
    case 'not_found':
      return [text('That check has expired. Send "add bank" to start again.')];
    default:
      return [text('Something went wrong on our side. Please try again in a moment.')];
  }
}
