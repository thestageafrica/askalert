import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('React', React);
const { VoiceNoteView, canPlay } = await import('./voice-note');

const note = { id: 'v', kind: 'voice' as const, status: 'clean' as const, path: 'c/v.ogg', thumb: null, seconds: 65, mime: 'audio/ogg', reason: null };
const html = (props: Partial<React.ComponentProps<typeof VoiceNoteView>>) =>
  renderToStaticMarkup(<VoiceNoteView note={note} mine={false} url="https://x.test/v" playable {...props} />);

describe('voice note player', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows the length and a player', () => {
    expect(html({})).toContain('Voice note, 1:05');
    expect(html({})).toContain('<audio');
  });
  it('says so when the device cannot play it, and points to the words', () => {
    const out = html({ playable: false });
    expect(out).not.toContain('<audio');
    expect(out).toContain('cannot play on this device. Read what was said below.');
  });
  it('before payment there is nothing to play', () => {
    const out = html({ note: { ...note, path: null }, url: null });
    expect(out).not.toContain('<audio');
    expect(out).toContain('You can play it after payment.');
  });
  it('tells the sender it is being checked, and only later that it was delivered', () => {
    expect(html({ mine: true, note: { ...note, status: 'review' } })).toContain('Received. Your voice note is being checked.');
    expect(html({ mine: true })).toContain('Delivered');
  });
  it('asks the browser about Opus, which is what WhatsApp records', () => {
    const canPlayType = vi.fn(() => '');
    vi.stubGlobal('document', { createElement: () => ({ canPlayType }) });
    expect(canPlay('audio/ogg')).toBe(false);
    expect(canPlayType).toHaveBeenCalledWith('audio/ogg; codecs=opus');
  });
});
