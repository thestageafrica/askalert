import { beforeEach, describe, expect, it, vi } from 'vitest';

const uploads: string[] = [];
const rpc = vi.fn();
let failing = '';
vi.mock('../auth/supabase-auth', () => ({
  authClient: () => ({
    rpc,
    storage: { from: () => ({ upload: async (path: string) => { uploads.push(path); return { error: path === failing ? { message: 'no' } : null }; } }) },
  }),
}));
const thumb = new Blob(['t']);
const prepared = { ok: true as const, blob: new Blob(['p']), mime: 'image/jpeg' as const, thumb: thumb as Blob | null };
vi.mock('./chat-media', () => ({ compressChatImage: async () => prepared }));

import { mediaStateLine, parseChatPhotos, sendChatPhoto } from './chat-photo';

describe('parseChatPhotos', () => {
  it('keeps well-formed photos and drops anything odd', () => {
    expect(
      parseChatPhotos([
        { id: 'a', status: 'clean', path: 'c/a.jpg', thumb: 'c/a_small.jpg' },
        { id: 'b', status: 'scanning', path: null },
        { id: 'c', status: 'weird', path: 'x' },
        { status: 'clean' },
        null,
      ]),
    ).toEqual([
      { id: 'a', kind: 'image', status: 'clean', path: 'c/a.jpg', thumb: 'c/a_small.jpg', seconds: null, mime: null, reason: null },
      { id: 'b', kind: 'image', status: 'scanning', path: null, thumb: null, seconds: null, mime: null, reason: null },
    ]);
  });

  it('returns nothing when the server sent no list', () => {
    expect(parseChatPhotos(undefined)).toEqual([]);
    expect(parseChatPhotos('x')).toEqual([]);
  });
});

describe('what the sender and the other side read', () => {
  const photo = { kind: 'image' as const, status: 'scanning' as const, reason: null, path: 'p' };
  it('never says delivered before it is', () => {
    for (const status of ['scanning', 'not_scanned', 'review'] as const) expect(mediaStateLine({ ...photo, status }, true)).toBe('Received. Your photo is being checked.');
    expect(mediaStateLine({ ...photo, status: 'clean' }, true)).toBe('Delivered');
  });
  it('gives the sender the reason, and the other side only the fact', () => {
    const refused = { ...photo, status: 'rejected' as const, reason: 'contact_details' };
    expect(mediaStateLine(refused, true)).toBe('Not accepted: it shows contact or payment details.');
    expect(mediaStateLine(refused, false)).toBe('This photo was not accepted.');
  });
});

describe('sendChatPhoto', () => {
  const slot = { photo_id: 'p', path: 'c/p.jpg', thumb_path: 'c/p_small.jpg' };
  const send = () => sendChatPhoto({ conversationId: 'c', file: {} as File });
  beforeEach(() => {
    uploads.length = 0;
    failing = '';
    prepared.thumb = thumb;
    rpc.mockReset().mockImplementation(async (fn: string) => ({ data: fn === 'chat_start_photo' ? slot : { ok: true }, error: null }));
  });

  it('stores the small picture next to the photo before sending', async () => {
    expect(await send()).toEqual({ ok: true });
    expect(uploads).toEqual(['c/p.jpg', 'c/p_small.jpg']);
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(['chat_start_photo', 'chat_submit_photo']);
  });
  it('still sends the photo when the small picture fails, was not made, or the server has no place for it', async () => {
    failing = 'c/p_small.jpg';
    expect(await send()).toEqual({ ok: true });
    prepared.thumb = null;
    expect(await send()).toEqual({ ok: true });
    prepared.thumb = thumb;
    rpc.mockImplementation(async (fn: string) => ({ data: fn === 'chat_start_photo' ? { photo_id: 'p', path: 'c/p.jpg' } : { ok: true }, error: null }));
    expect(await send()).toEqual({ ok: true });
    expect(uploads).toEqual(['c/p.jpg', 'c/p_small.jpg', 'c/p.jpg', 'c/p.jpg']);
  });
  it('does not send a photo that did not upload', async () => {
    failing = 'c/p.jpg';
    expect((await send()).ok).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
