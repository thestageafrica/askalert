import { describe, expect, it } from 'vitest';
import { MESSAGE_REFUSED_COPY, refusalCopy } from './conversation-remote';

describe('the copy for a refused chat message', () => {
  it('is neutral and passes copy-lint', () => {
    expect(refusalCopy('moderator_blocked')).toBe(MESSAGE_REFUSED_COPY);
    expect(MESSAGE_REFUSED_COPY).toBe("This message can't be sent. Please keep payments and contact details inside AskAlert.");
    expect(MESSAGE_REFUSED_COPY).not.toMatch(/escrow|\bhold\b|\bheld\b|protected funds|release funds|safekeeping|paystack|allowance/i);
  });
  it('is only for a refusal: other errors keep their own wording', () => {
    for (const code of ['rate_limited', 'plan_limit_reached', 'chat_closed', undefined, null, 42]) expect(refusalCopy(code)).toBeUndefined();
  });
});
