import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { UNDELIVERED_WORDS, UndeliveredList } from './undelivered-whatsapp';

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
