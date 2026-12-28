import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PlanRefundNote } from './plan-refund-note';

vi.stubGlobal('React', React);

describe('refund note on a receipt', () => {
  it('says how much, and whether it was sent yet', () => {
    const show = (sent: boolean) => renderToStaticMarkup(<PlanRefundNote refund={{ amount_minor: 537_500, sent, at: '2026-12-20T23:30:00Z' }} />);
    expect(show(false)).toMatch(/₦5,375.*on its way back.*21 Dec 2026.*This plan has ended/);
    expect(show(true)).toMatch(/₦5,375.*was sent back.*21 Dec 2026/);
  });
});
