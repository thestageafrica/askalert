import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('React', React);
vi.mock('../gate', () => ({ Gate: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const { ReportedPerson } = await import('./chat-reports-desk');
const { pauseDays, reportErrorText, reportRowSchema } = await import('../../lib/chat-reports');

const row = reportRowSchema.parse({ id: 'r1', status: 'open', category: 'other', reason: 'x', created_at: '2026-12-20T10:00:00Z', conversation_id: 'c1', reported_known: true, reported_has_account: true, reported_role: 'vendor', reported_business: 'Ada Cleaning', people_count: 3, warnings: 1 });
const show = (over: Partial<typeof row> = {}, mayAct = true) => renderToStaticMarkup(<ReportedPerson row={{ ...row, ...over }} mayAct={mayAct} onChanged={() => undefined} />);

describe('the person a chat report is about', () => {
  it('shows who, how many people, and Warn and Pause chat', () => {
    const html = show();
    for (const words of ['Ada Cleaning', 'Blocked or reported by 3 people', '1 warning so far', '>Warn<', '>Pause chat<', 'the person does not see it']) expect(html).toContain(words);
  });
  it('offers Lift while paused, no Warn without an account, and nothing to a role that only reads', () => {
    expect(show({ chat_paused_until: '2026-12-31T10:00:00Z' })).toMatch(/Chat paused until.*Lift the pause/s);
    expect(show({ reported_has_account: false })).not.toContain('>Warn<');
    expect(show({}, false)).not.toMatch(/<button|<input/);
  });
  it('checks the days, and says a refusal in words', () => {
    expect([pauseDays(''), pauseDays('3'), pauseDays('0'), pauseDays('91'), pauseDays('x')]).toEqual([{ ok: true, days: null }, { ok: true, days: 3 }, { ok: false }, { ok: false }, { ok: false }]);
    expect(reportErrorText('no_account')).toContain('pause their chat instead');
  });
});
