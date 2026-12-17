import { describe, expect, it } from 'vitest';
import { parseChatPhotos } from './chat-photo';

describe('parseChatPhotos', () => {
  it('keeps well-formed photos and drops anything odd', () => {
    expect(
      parseChatPhotos([
        { id: 'a', status: 'clean', path: 'c/a.jpg' },
        { id: 'b', status: 'scanning', path: null },
        { id: 'c', status: 'weird', path: 'x' },
        { status: 'clean' },
        null,
      ]),
    ).toEqual([
      { id: 'a', status: 'clean', path: 'c/a.jpg' },
      { id: 'b', status: 'scanning', path: null },
    ]);
  });

  it('returns nothing when the server sent no list', () => {
    expect(parseChatPhotos(undefined)).toEqual([]);
    expect(parseChatPhotos('x')).toEqual([]);
  });
});
