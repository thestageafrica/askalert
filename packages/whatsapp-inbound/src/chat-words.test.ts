import { describe, expect, it } from 'vitest';
import { mediaRefusedCopy } from './chat-media-copy';
import { chatWordReply, CHAT_PEOPLE_COPY, detectChatWord, detectCommandKeyword } from './keywords';

describe('BLOCK, UNBLOCK and REPORT', () => {
  it('reads the whole message only', () => {
    expect([' block ', 'UNBLOCK', 'Report.', 'BLOCK!'].map(detectChatWord)).toEqual(['block', 'unblock', 'report', 'block']);
    expect(['block the road', 'I will report later', 'blocked', '', undefined].map((t) => detectChatWord(t))).toEqual([null, null, null, null, null]);
  });

  it('leaves STOP alone', () => {
    expect(detectChatWord('STOP')).toBeNull();
    expect(detectCommandKeyword('BLOCK')).toBeNull();
  });

  it('confirms, and says how to undo', () => {
    expect(chatWordReply('block', 'blocked')).toMatch(/bookings, payments and refunds continue.*UNBLOCK/);
    expect(chatWordReply('report', 'pick')).toMatch(/reply REPORT\.$/);
    expect(chatWordReply('report', 'reported')).toMatch(/not told/);
  });

  it('tells a blocked sender only the neutral line, for text and for photos', () => {
    expect(CHAT_PEOPLE_COPY.chat_unavailable).toBe('This person is not available to chat.');
    expect(mediaRefusedCopy('image', 'chat_unavailable')).toBe('This person is not available to chat.');
  });
});
