import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { RequestCostReport } from '../components/request-cost-view';
import { costAverages, costReportSchema } from './cost-reports';

vi.mock('./admin-store', () => ({ useAdminStore: () => ({ role: 'super_admin' }) }));
vi.stubGlobal('React', React);

const report = costReportSchema.parse({
  extra_request_minor: 50000, whatsapp_counted_from: '2026-12-20', unlinked_ai_calls: 7, unlinked_whatsapp: 3,
  rows: [
    { period: '2026-12-21', requests: 1, ai_calls: 10, ai_per_request: 10, ai_cost_minor_per_request: 900, whatsapp_requests: 1, whatsapp_sent: 6, whatsapp_per_request: 6 },
    { period: '2026-12-10', requests: 3, ai_calls: 6, ai_per_request: 2, ai_cost_minor_per_request: 100, whatsapp_requests: 0, whatsapp_sent: null, whatsapp_per_request: null },
  ],
});

describe('cost per request', () => {
  it('averages by request, and WhatsApp only over requests it was counted for', () => {
    expect(costAverages(report.rows)).toEqual({ requests: 4, ai: 4, aiCostMinor: 300, whatsapp: 6 });
    expect(costAverages([])).toEqual({ requests: 0, ai: null, aiCostMinor: null, whatsapp: null });
  });
  it('shows the price next to the cost, and says what was not counted', () => {
    const html = renderToStaticMarkup(createElement(RequestCostReport, { report, period: 'day' }));
    for (const text of ['₦500', '₦3', '20 Dec 2026', 'Not counted', '7 AI calls', '3 WhatsApp messages']) expect(html).toContain(text);
  });
});
