import { describe, expect, it } from 'vitest';
import { requestChatHref } from './request-chat';

const conversations = [
  { id: 'assistant', kind: 'buyer_concierge', requestId: 'r1' },
  { id: 'vendor', kind: 'buyer_vendor', requestId: 'r1' },
  { id: 'other', kind: 'buyer_vendor', requestId: 'r2' },
];
const request = (status: 'searching' | 'booked') => ({ id: 'r1', status, chatId: 'chat_r1' });

describe('the Chat button on a request', () => {
  it('opens the AskAlert chat before booking and the vendor chat after', () => {
    expect(requestChatHref(request('searching'), conversations, true)).toBe('/app/chat/open/?id=assistant');
    expect(requestChatHref(request('booked'), conversations, true)).toBe('/app/chat/open/?id=vendor');
  });

  it('never links to a chat that does not exist', () => {
    expect(requestChatHref(request('booked'), [], true)).toBe('/app/chats/');
  });
});
