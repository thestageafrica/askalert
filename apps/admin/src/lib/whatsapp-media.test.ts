import { describe, expect, it } from 'vitest';
import { mediaByMessageId, mediaStatusLine, shouldRefreshSignedUrl, type DeskMediaItem } from './whatsapp-media';

const item = (patch: Partial<DeskMediaItem>): DeskMediaItem => ({
  id: 'm1',
  messageId: 'msg-1',
  kind: 'image',
  mimeType: 'image/jpeg',
  byteSize: 10,
  status: 'stored',
  failureCode: null,
  transcript: null,
  lowConfidence: false,
  safeLabel: 'Photo',
  storagePath: 'thread/message/original',
  thumbnailPath: 'thread/message/thumb',
  ...patch,
});

describe('desk media helpers', () => {
  it('groups files by message', () => {
    const grouped = mediaByMessageId([
      item({ id: 'a', messageId: 'one' }),
      item({ id: 'b', messageId: 'one', kind: 'audio' }),
      item({ id: 'c', messageId: 'two' }),
    ]);
    expect(grouped.one).toHaveLength(2);
    expect(grouped.two).toHaveLength(1);
  });

  it('explains expired and deleted files', () => {
    expect(mediaStatusLine(item({ status: 'expired', failureCode: 'expired' }))).toMatch(/no longer/i);
    expect(mediaStatusLine(item({ status: 'deleted' }))).toMatch(/retention/i);
    expect(mediaStatusLine(item({ status: 'stored' }))).toBeNull();
  });

  it('asks for a fresh signed url after five minutes', () => {
    expect(shouldRefreshSignedUrl(1_000, 1_000 + 299_000)).toBe(false);
    expect(shouldRefreshSignedUrl(1_000, 1_000 + 300_000)).toBe(true);
  });
});
