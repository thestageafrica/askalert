import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PROBLEM_CHOICES, problemChoices, submitProblem, type ProblemChoice } from './report-problem';

const rpc = vi.fn().mockResolvedValue({ error: null });
vi.mock('../auth/supabase-auth', () => ({ authClient: () => ({ rpc }) }));

const send = (choice: ProblemChoice, messageId: string | null = null) =>
  submitProblem({ choice, abuseCategory: 'scam', conversationId: 'c1', messageId, note: '' });

describe('report a problem', () => {
  beforeEach(() => rpc.mockClear());

  it('sends the abuse choice down the existing abuse report path', async () => {
    await expect(send('abuse', 'm1')).resolves.toEqual({ ok: true, thanks: 'Thanks. Our team will review this chat.' });
    expect(rpc).toHaveBeenCalledWith('conversation_report_abuse', {
      p_conversation_id: 'c1',
      p_reason: 'Scam or fake offer',
      p_message_id: 'm1',
      p_category: 'scam',
    });
  });

  it.each([
    ['wrong', 'wrong_information'],
    ['blocked', 'wrongly_blocked'],
    ['other', 'other'],
  ] as const)('sends "%s" to the mistake reports queue', async (choice, category) => {
    await send(choice);
    expect(rpc).toHaveBeenCalledWith('report_chat_mistake', {
      p_conversation_id: 'c1',
      p_category: category,
      p_message_id: null,
      p_note: null,
    });
  });

  it('offers wrongly hidden only for an own hidden message, and only abuse outside buyer and vendor chats', () => {
    expect(problemChoices(true, true)).toEqual([...PROBLEM_CHOICES]);
    expect(problemChoices(true).map((c) => c.value)).toEqual(['abuse', 'wrong', 'other']);
    expect(problemChoices(false).map((c) => c.value)).toEqual(['abuse']);
  });

  it('has one link in both chats and no old links', () => {
    for (const file of ['../../components/app/chat-view.tsx', '../../components/vendor/vendor-chat-view.tsx', '../../components/app/chat-bubble.tsx']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source).not.toMatch(/Report abuse|Report a mistake/);
      expect(source).toContain('REPORT_PROBLEM');
    }
  });
});
