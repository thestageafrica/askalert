import { describe, expect, it } from 'vitest';
import { channelHref, channelSource, parseLinks } from './channel';

const channel = 'https://whatsapp.com/channel/0029Va_-x';
const community = 'https://chat.whatsapp.com/AbC';

describe('the Channel links', () => {
  it('gives the links only while the switch is on', () => {
    expect(parseLinks({ on: true, channel, community })).toEqual({ on: true, channel, community });
    expect(parseLinks({ on: false, channel, community }).channel).toBeNull();
    expect(parseLinks(null).on).toBe(false);
  });

  it.each(['https://evil.test/channel/x', 'javascript:alert(1)', 'https://whatsapp.com.evil.test/channel/x', 'http://whatsapp.com/channel/x'])('never opens %s', (bad) => {
    expect(parseLinks({ on: true, channel: bad, community: null }).channel).toBeNull();
  });

  it('counts an unknown place as other, and links to our own address', () => {
    expect(channelSource('flyer')).toBe('flyer');
    expect(channelSource('<script>')).toBe('other');
    expect(channelSource(null)).toBe('other');
    expect(channelHref('home')).toBe('/channel/?src=home');
  });
});
