import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WINDOW_COPY } from '@askalert/core';
import { previewState } from '../../lib/app/window-preview';
import { WindowPreview } from './whatsapp-window';

describe('the preview of the WhatsApp card', () => {
  it('starts only from its own word in the address', () => {
    expect(['?window_preview=open', '?window_preview=ending', '?window_preview=closed'].map(previewState)).toEqual(['open', 'ending', 'closed']);
    for (const search of ['', '?window_preview=', '?window_preview=1', '?preview=open']) expect(previewState(search)).toBeNull();
  });
  it('shows each state with the real words, for both sides, and says it is a preview', () => {
    for (const side of ['buyer', 'vendor'] as const) {
      for (const state of ['open', 'ending', 'closed'] as const) {
        const html = renderToStaticMarkup(<WindowPreview side={side} start={state} />);
        expect(html).toContain(WINDOW_COPY.card[state].title);
        // One line, except in the moment that needs an answer.
        const line = state === 'ending' ? WINDOW_COPY.cardText[side].ending : state === 'open' ? WINDOW_COPY.strip[side] : WINDOW_COPY.line.button.closed;
        expect(html).toContain(line);
        expect(html).toContain('Nothing is saved or sent');
        expect(html).not.toContain('wa.me');
      }
    }
  });
});
