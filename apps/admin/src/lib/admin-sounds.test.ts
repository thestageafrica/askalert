import { describe, expect, it } from 'vitest';
import {
  SOUND_MIN_GAP_MS,
  chatSoundEvents,
  decideSoundPlayback,
  isOwnRecentAction,
  tryClaimSoundEvent,
  type SoundLockStore,
} from './admin-sounds';

function memoryStore(seed: Record<string, string> = {}): SoundLockStore & { data: Record<string, string> } {
  const data = { ...seed };
  return {
    data,
    get(key) {
      return data[key] ?? null;
    },
    set(key, value) {
      data[key] = value;
    },
  };
}

const ready = {
  enabled: true,
  unlocked: true,
  playWhenHidden: true,
  hidden: false,
  now: 10_000,
  lastPlayedAt: 0,
  ownAction: false,
  alreadyClaimed: false,
};

describe('sound de-duplication', () => {
  it('lets the first tab claim an event and skips the second', () => {
    const shared = memoryStore();
    expect(tryClaimSoundEvent(shared, 'ntf:1', 1_000)).toBe(true);
    expect(tryClaimSoundEvent(shared, 'ntf:1', 1_100)).toBe(false);
    expect(tryClaimSoundEvent(shared, 'ntf:2', 1_200)).toBe(true);
  });

  it('skips a second play inside the minimum gap', () => {
    expect(decideSoundPlayback(ready)).toBe('play');
    expect(
      decideSoundPlayback({ ...ready, lastPlayedAt: ready.now - SOUND_MIN_GAP_MS + 1 }),
    ).toBe('skip');
  });

  it('skips the admin’s own action and a hidden tab when that preference is off', () => {
    expect(decideSoundPlayback({ ...ready, ownAction: true })).toBe('skip');
    expect(decideSoundPlayback({ ...ready, hidden: true, playWhenHidden: false })).toBe('skip');
    expect(decideSoundPlayback({ ...ready, hidden: true, playWhenHidden: true })).toBe('play');
    expect(isOwnRecentAction([{ entityId: 'thread-1', at: 1_000 }], 'thread-1', 5_000)).toBe(true);
  });

  it('plays a chat sound for another thread, not the one already on screen', () => {
    const previous = new Map<string, string | null>([
      ['open', '2026-12-07T10:00:00.000Z'],
      ['other', '2026-12-07T10:00:00.000Z'],
    ]);
    const events = chatSoundEvents({
      previous,
      threads: [
        { id: 'open', lastInboundAt: '2026-12-07T10:01:00.000Z' },
        { id: 'other', lastInboundAt: '2026-12-07T10:02:00.000Z' },
      ],
      now: Date.parse('2026-12-07T10:02:05.000Z'),
      hidden: false,
      focusedThreadId: 'open',
      focusedAtBottom: true,
    });
    expect(events).toEqual(['in:other:2026-12-07T10:02:00.000Z']);
  });

  it('plays for the focused thread when the tab is hidden', () => {
    const previous = new Map<string, string | null>([['open', '2026-12-07T10:00:00.000Z']]);
    const events = chatSoundEvents({
      previous,
      threads: [{ id: 'open', lastInboundAt: '2026-12-07T10:01:00.000Z' }],
      now: Date.parse('2026-12-07T10:01:05.000Z'),
      hidden: true,
      focusedThreadId: 'open',
      focusedAtBottom: true,
    });
    expect(events).toEqual(['in:open:2026-12-07T10:01:00.000Z']);
  });
});
