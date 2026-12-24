import { REPORT_CATEGORIES, submitChatReport, type ReportCategory } from './chat-report';
import { MISTAKE_THANKS, submitMistakeReport, type MistakeCategory } from './mistake-report';

/** The one "Report a problem" form, in the buyer and the vendor chat. */
export const REPORT_PROBLEM = 'Report a problem';

export const PROBLEM_CHOICES = [
  { value: 'abuse', label: 'Abuse, harassment or scam' },
  { value: 'wrong', label: 'A wrong amount or wrong information' },
  { value: 'blocked', label: 'My message was wrongly blocked or hidden' },
  { value: 'other', label: 'Something else' },
] as const;

export type ProblemChoice = (typeof PROBLEM_CHOICES)[number]['value'];

export const ABUSE_THANKS = 'Thanks. Our team will review this chat.';

/** Every choice but abuse goes to the mistake reports queue. */
const MISTAKE_FOR: Record<Exclude<ProblemChoice, 'abuse'>, MistakeCategory> = {
  wrong: 'wrong_information',
  blocked: 'wrongly_blocked',
  other: 'other',
};

/** The mistake queue only takes buyer and vendor chats; other chats offer the abuse report. */
export const problemChoices = (relay: boolean) => PROBLEM_CHOICES.filter((c) => relay || c.value === 'abuse');

export async function submitProblem(input: {
  choice: ProblemChoice;
  /** Which kind of abuse; used by the Chat reports screen. */
  abuseCategory: ReportCategory;
  conversationId: string;
  messageId: string | null;
  note: string;
}): Promise<{ ok: true; thanks: string } | { ok: false; error: string }> {
  const { choice, conversationId, messageId } = input;
  const note = input.note.trim();
  if (choice === 'abuse') {
    const result = await submitChatReport({
      conversationId,
      category: input.abuseCategory,
      reason: note || REPORT_CATEGORIES.find((c) => c.value === input.abuseCategory)?.label || 'Reported',
      ...(messageId ? { messageId } : {}),
    });
    return result.ok ? { ok: true, thanks: ABUSE_THANKS } : result;
  }
  const result = await submitMistakeReport({ conversationId, category: MISTAKE_FOR[choice], note, messageId });
  return result.ok ? { ok: true, thanks: MISTAKE_THANKS } : result;
}
