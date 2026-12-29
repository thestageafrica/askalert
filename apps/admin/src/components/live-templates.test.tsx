import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { LiveTemplateRow } from '../lib/live-templates';

vi.stubGlobal('React', React);
const { LiveTemplate, UnknownLiveTemplates } = await import('./live-templates');
const { UNUSED_LIVE } = await import('../lib/wording/live-templates');

const row: LiveTemplateRow = { live_status: 'approved', live_category: 'UTILITY', live_body: 'Request {{1}} is saved.', live_buttons: null, variable_style: 'numbered', our_body: 'Request {{1}} is saved.', do_not_use: null, category_differs: false, differs: [] };
const show = (change: Partial<LiveTemplateRow>) => renderToStaticMarkup(<LiveTemplate row={{ ...row, ...change }} />);

describe('live templates', () => {
  it('shows the live status, category and text, and says when nothing differs', () => {
    for (const text of ['In Meta: approved, utility', 'Same as our text', 'Request {{1}} is saved.', 'not known until Sync now']) expect(show({})).toContain(text);
  });
  it('flags another text, another category, and a template that is not live', () => {
    expect(show({ differs: ['text', 'buttons'], live_buttons: [] })).toContain('Differs from our text: text, buttons');
    expect(show({ category_differs: true, live_category: 'MARKETING', do_not_use: 'category changed by Meta, do not use' })).toMatch(/Category is marketing in Meta\. Sending is stopped.*do not use/);
    expect(show({ live_status: null, live_category: null, live_body: null })).toContain('Not live in Meta');
  });
  it('lists the live ones the code does not know', () => {
    const out = renderToStaticMarkup(<UnknownLiveTemplates data={{ synced_at: null, templates: {}, unknown: [{ name: 'hello_world', language: 'en_US', category: 'UTILITY', status: 'approved', body: 'Welcome' }] }} />);
    for (const text of ['hello_world', UNUSED_LIVE.title, 'Press Sync now']) expect(out).toContain(text);
  });
});
