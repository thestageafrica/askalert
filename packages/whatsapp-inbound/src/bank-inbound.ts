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

export type BankFinishResult = {
  status: 'confirmed' | 'number_changed' | 'account_changed' | 'check_not_usable' | 'identity_not_verified' | 'payout_locked' | 'error';
  changed?: boolean;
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
  /** What an approved check is for, so the vendor is asked for the right account. null when it cannot be used. */
  describeApproved: (input: { userId: string; checkId: string }) => Promise<{ bankName: string; last4: string } | null>;
  /** Finishes an admin-approved check with the full number, used once and not kept. */
  finish: (input: { userId: string; checkId: string; accountNumber: string }) => Promise<BankFinishResult>;
};

export type BankReply =
  | BookingReply
  | { kind: 'list'; body: string; buttonLabel: string; rows: { id: string; title: string }[] };

const text = (body: string): BankReply => ({ kind: 'text', body });

/** The banks most vendors use, shown as a tap list so they only type the account number. */
const POPULAR_BANKS: { key: string; title: string }[] = [
  { key: 'access', title: 'Access Bank' },
  { key: 'gtbank', title: 'GTBank' },
  { key: 'zenith', title: 'Zenith Bank' },
  { key: 'uba', title: 'UBA' },
  { key: 'firstbank', title: 'First Bank' },
  { key: 'opay', title: 'OPay' },
  { key: 'moniepoint', title: 'Moniepoint' },
  { key: 'kuda', title: 'Kuda' },
  { key: 'palmpay', title: 'PalmPay' },
];

const bankList = (): BankReply => ({
  kind: 'list',
  body: 'Which bank is your account with? Tap Choose bank. If yours is not there, pick Other bank.',
  buttonLabel: 'Choose bank',
  rows: [...POPULAR_BANKS.map((b) => ({ id: `bank:pick:${b.key}`, title: b.title })), { id: 'bank:pick:other', title: 'Other bank' }],
});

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
): Promise<BankReply[] | null> {
  const pending = await deps.getPending(input.identityId);
  const waiting = pending?.kind === BANK_PENDING_KIND;

  if (!waiting) {
    if (!wantsToAddBank(input.text)) return null;
    if (!(await deps.isVendor(input.userId))) return [text(failureReply({ status: 'not_a_vendor' }))];
    await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries: 0 });
    return [bankList()];
  }

  const tries = Number((pending!.payload as { tries?: number }).tries ?? 0) + 1;
  const finishCheck = typeof (pending!.payload as { finishCheck?: unknown }).finishCheck === 'string' ? (pending!.payload as { finishCheck: string }).finishCheck : '';
  if (finishCheck) {
    const num = /^\s*(\d{10})\s*$/.exec(input.text);
    if (!num) {
      if (tries >= MAX_TRIES) {
        await deps.clearPending(input.identityId);
        return [text('We could not read that. You can finish in the app instead.')];
      }
      await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries, finishCheck });
      return [text('Send just the 10-digit account number.')];
    }
    await deps.clearPending(input.identityId);
    const done = await deps.finish({ userId: input.userId, checkId: finishCheck, accountNumber: num[1]! }).catch((): BankFinishResult => ({ status: 'error' }));
    switch (done.status) {
      case 'confirmed':
        return [text(confirmedText(done.changed))];
      case 'number_changed':
      case 'account_changed':
        return [text('That is not the account that was approved. Tap the approval message again and send the approved account, or send "add bank" to start again.')];
      case 'identity_not_verified':
        return [text('We need to finish verifying your identity first. Open the app to continue.')];
      case 'payout_locked':
        return [text('Your password was reset by WhatsApp recently, so the payout account cannot be changed yet. Try again in a few days.')];
      case 'check_not_usable':
        return [text('That approval has expired. Send "add bank" to start again.')];
      default:
        return [text('Something went wrong on our side. Please try again in a moment.')];
    }
  }
  const chosen = typeof (pending!.payload as { bankText?: unknown }).bankText === 'string' ? ((pending!.payload as { bankText: string }).bankText) : '';
  const onlyNumber = /^\s*(\d{10})\s*$/.exec(input.text);
  const parsed = chosen && onlyNumber ? { bankText: chosen, accountNumber: onlyNumber[1]! } : parseBankMessage(input.text);
  if (!parsed) {
    if (tries >= MAX_TRIES) {
      await deps.clearPending(input.identityId);
      return [text('We could not read that. You can add the account in the app instead, or send "add bank" to try again.')];
    }
    await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries, ...(chosen ? { bankText: chosen } : {}) });
    return [text(chosen ? `Send just your 10-digit account number for ${chosen}.` : PROMPT)];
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
      await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries, ...(chosen && result.status === 'account_not_found' ? { bankText: chosen } : {}) });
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

const PICK = /^bank:pick:([a-z]+)$/;
const confirmedText = (changed: boolean | undefined): string =>
  changed
    ? 'Saved. Because you changed your account, payouts are paused for a short time to keep your money safe. We will tell you when they start again.'
    : 'Saved. Your payout account is ready.';

const FINISH = /^bank:finish:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const BUTTON = /^bank:(yes|no):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export async function handleBankButton(
  deps: BankInboundDeps,
  input: { userId: string; identityId: string; replyId: string },
): Promise<BankReply[] | null> {
  const pick = PICK.exec(input.replyId);
  if (pick) {
    if (!(await deps.isVendor(input.userId))) return [text(failureReply({ status: 'not_a_vendor' }))];
    if (pick[1] === 'other') {
      await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries: 0 });
      return [text(PROMPT)];
    }
    const bank = POPULAR_BANKS.find((b) => b.key === pick[1]);
    if (!bank) return [bankList()];
    await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries: 0, bankText: bank.title });
    return [text(`Now send your 10-digit account number for ${bank.title}. We use it once to check the name and do not keep it.`)];
  }
  const fin = FINISH.exec(input.replyId);
  if (fin) {
    const info = await deps.describeApproved({ userId: input.userId, checkId: fin[1]! }).catch(() => null);
    if (!info) return [text('That approval has expired. Send "add bank" to start again.')];
    await deps.setPending(input.identityId, BANK_PENDING_KIND, { tries: 0, finishCheck: fin[1]! });
    return [text(`Send the 10-digit number of your ${info.bankName} account ending ${info.last4} to finish. We use it once and do not keep it.`)];
  }
  const m = BUTTON.exec(input.replyId);
  if (!m) return null;
  const result = await deps.answer({ userId: input.userId, checkId: m[2]!, yes: m[1] === 'yes' });
  switch (result.status) {
    case 'confirmed':
      return [text(confirmedText(result.changed))];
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
