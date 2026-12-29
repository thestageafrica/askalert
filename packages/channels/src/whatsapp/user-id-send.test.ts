import { describe, expect, it } from 'vitest';
import { sniffChatMedia } from './media/chat-media';
import { maskContactDetails } from '../mask-contact';

describe('usernames and user IDs are contact details', () => {
  it('masks a user ID, an @handle and a named username', () => {
    for (const text of ['write me on NG.13491208655302741918', 'I am @tunde.sample there', 'my whatsapp username is tunde.sample']) {
      expect(maskContactDetails(text).text).not.toMatch(/13491208655302741918|tunde\.sample/);
    }
  });
  it('leaves ordinary words and prices alone', () => {
    const text = 'I can come at 10.30am. It is N25,000 for 2 rooms.';
    expect(maskContactDetails(text).text).toBe(text);
  });
});

it('knows a recording made in a browser', () => {
  expect(sniffChatMedia(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]))).toEqual({ kind: 'voice', mimeType: 'audio/webm' });
});
