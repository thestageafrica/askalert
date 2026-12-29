import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SupportCase } from '../../lib/app/support-remote';

vi.setConfig({ testTimeout: 30_000 });
beforeAll(() => vi.stubGlobal('React', React));

const NOW = Date.parse('2026-12-15T12:00:00Z');
const make = (patch: Partial<SupportCase> = {}): SupportCase => ({
  kind: 'ticket', id: 'abcdef12-0000-0000-0000-000000000000', status: 'open', subject: 'About my plan', message: 'How does it renew?', opened_by: 'buyer',
  payout_frozen: false, resolution_note: null, created_at: '2026-12-14T09:00:00Z', job_title: null, job_ref: null, messages: [], photos: [], ...patch,
});
const staffReply = { id: 'm1', role: 'admin' as const, mine: false, body: 'Each month.', created_at: '2026-12-15T10:00:00Z', avatar_url: null };
const noop = async () => undefined;

describe('support screens', () => {
  it('marks what is new and what waits for you', async () => {
    const { CaseList } = await import('./case-list');
    const html = renderToStaticMarkup(
      <CaseList items={[make({ unread: true, messages: [staffReply] })]} tab="open" onTab={noop} query="" onQuery={noop} selectedId={null} onSelect={noop} now={NOW} />,
    );
    expect(html).toContain('New');
    expect(html).toContain('Waiting for you');
  });
  it('a finished message can be opened again and rated, and has no reply box', async () => {
    const { CaseDetail } = await import('./case-detail');
    const html = renderToStaticMarkup(
      <CaseDetail mode="buyer" now={NOW} onBack={noop} onChanged={noop} item={make({ status: 'resolved', messages: [staffReply], can_rate: true, reopen_until: '2026-12-20T00:00:00Z' })} />,
    );
    expect(html).toContain('Open it again');
    expect(html).toContain('How did we do?');
    expect(html).not.toContain('Write a reply');
  });
  it('a joined message points to the other one', async () => {
    const { CaseDetail } = await import('./case-detail');
    const html = renderToStaticMarkup(<CaseDetail mode="buyer" now={NOW} onBack={noop} onChanged={noop} item={make({ status: 'closed', joined_ref: 'SP-123456', reopen_until: null })} />);
    expect(html).toContain('SP-123456');
    expect(html).not.toContain('Open it again');
  });
  it('Help lists open messages with a link that carries only the case', async () => {
    const { MessageRows } = await import('../app/help-view');
    const html = renderToStaticMarkup(<MessageRows items={[make({ unread: true, messages: [staffReply] })]} mode="vendor" now={NOW} />);
    expect(html).toMatch(/href="\/vendor\/disputes\/?\?case=abcdef12-0000-0000-0000-000000000000"/);
    expect(html).toContain('New reply');
  });
});
