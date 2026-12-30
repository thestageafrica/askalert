import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { partCode } from './health-part';
import { UNDELIVERED_WORDS, UndeliveredList, UndeliveredRows } from './undelivered-whatsapp';

vi.stubGlobal('React', React);

describe('undelivered WhatsApp messages', () => {
  it('shows a count and plain words for each reason, and what waits for the morning', () => {
    const html = renderToStaticMarkup(<UndeliveredList data={{ waiting: 3, reasons: [{ reason: 'no_template', count: 1200 }, { reason: 'new_code', count: 2 }] }} />);
    expect(html).toContain('no approved template exists');
    expect(html).toContain('1,200');
    expect(html).toContain('Another reason');
    expect(html).not.toContain('new_code');
    expect(html).toContain('Waiting for the morning: 3');
  });
  it('has words for every reason, without a code in them', () => {
    for (const words of Object.values(UNDELIVERED_WORDS)) expect(words).not.toMatch(/_/);
  });
});

describe('the messages behind a count', () => {
  const row = { id: '12345678-aaaa', at: '2026-12-30T17:38:03Z', code: 'unknown_provider_error_131000', why: 'WhatsApp refused it with a code we do not know (131000)', template: null, tries: 1, thread_id: 't1' };
  it('shows the stored reason, the code staff can quote and a link to the chat', () => {
    const html = renderToStaticMarkup(<UndeliveredRows reason="send_failed" rows={[row, { ...row, id: 'b', why: null, code: null, template: 'askalert_x', tries: 3, thread_id: null }]} />);
    expect(html).toContain('(131000)');
    expect(html).toMatch(/\/whatsapp\/?\?thread=t1/);
    expect(html).toContain('WhatsApp refused it or did not answer');
    expect(html).toContain('Template askalert_x');
    expect(html.match(/Open the chat/g)).toHaveLength(1);
  });
  it('says so when there are none, and gives a short code for a part that failed', () => {
    expect(renderToStaticMarkup(<UndeliveredRows reason="opted_out" rows={[]} />)).toContain('None in the last 7 days');
    expect([partCode({ code: '57014' }), partCode({ message: 'Failed to fetch' }), partCode(null)]).toEqual(['57014', 'NET', 'UNKNOWN']);
  });
});
