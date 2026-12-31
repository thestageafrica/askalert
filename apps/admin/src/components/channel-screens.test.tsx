import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ChannelSettingsView } from './channel-settings-panel';
import type { ChannelSettings } from '../lib/channel';

vi.stubGlobal('React', React);

const data: ChannelSettings = {
  enabled: false, channel_link: '', community_link: 'https://chat.whatsapp.com/AbC', invite_text: 'News: askalert.com/channel?src=welcome', can_edit: true,
  history: [{ id: 1, setting: 'community_link', old: '', new: 'https://chat.whatsapp.com/AbC', reason: 'The new group', at: '2026-12-31T09:00:00Z', by: 'Ada' }],
  clicks: [{ day: '2026-12-31', source: 'flyer', clicks: 7 }],
};
const html = (over: Partial<ChannelSettings> = {}, reason = 'A good long reason') =>
  renderToStaticMarkup(<ChannelSettingsView data={{ ...data, ...over }} reason={reason} onReason={() => undefined} onSave={() => undefined} onSwitch={() => undefined} />);
const button = (page: string, name: string) => page.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*${name}(?:(?!</button>).)*</button>`))?.[0] ?? '';

describe('Community and Channel', () => {
  it('cannot be turned on without a link or a reason', () => {
    expect(button(html(), 'Turn on')).toContain('disabled');
    const link = 'https://whatsapp.com/channel/0029';
    expect(button(html({ channel_link: link }, 'short'), 'Turn on')).toContain('disabled');
    expect(button(html({ channel_link: link }), 'Turn on')).not.toContain('disabled=""');
  });

  it('has a test link in a new tab, the history with its reason, and the counts', () => {
    const page = html();
    expect(page).toMatch(/href="https:\/\/chat\.whatsapp\.com\/AbC"[^>]*target="_blank"/);
    expect(page).toContain('The new group');
    expect(page).toContain('Flyer or QR code');
  });

  it('gives other staff nothing to change', () => {
    const page = html({ can_edit: false });
    expect(page).not.toContain('Save');
    expect(page).not.toContain('Turn on');
    expect(page).not.toContain('<textarea');
  });
});
