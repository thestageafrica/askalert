import { describe, expect, it } from 'vitest';
import { categoryLabel, reportErrorText, reportListSchema, sortReports, type ChatReportRow } from './chat-reports';

const row = (over: Partial<ChatReportRow>): ChatReportRow => ({
  id: 'a',
  status: 'open',
  category: 'other',
  reason: 'x',
  created_at: '2026-12-01T10:00:00Z',
  reporter_role: 'buyer',
  reporter_name: null,
  reporter_user_id: null,
  reporter_business: null,
  reporter_joined_at: null,
  reporter_report_count: 1,
  resolution_note: null,
  resolved_at: null,
  conversation_id: 'c',
  conversation_kind: null,
  request_id: null,
  source: 'app',
  reported_role: null,
  reported_known: false,
  reported_has_account: false,
  reported_business: null,
  reported_name: null,
  chat_paused_until: null,
  warnings: 0,
  people_count: 0,
  request_ref: null,
  ...over,
});

describe('chat reports', () => {
  it('puts safety issues first, then the oldest waiting report, then closed ones', () => {
    const sorted = sortReports([
      row({ id: 'closed', status: 'resolved', created_at: '2026-12-09T10:00:00Z' }),
      row({ id: 'new-spam', category: 'spam', created_at: '2026-12-05T10:00:00Z' }),
      row({ id: 'old-spam', category: 'spam', created_at: '2026-12-02T10:00:00Z' }),
      row({ id: 'scam', category: 'scam', created_at: '2026-12-06T10:00:00Z' }),
    ]);
    expect(sorted.map((r) => r.id)).toEqual(['scam', 'old-spam', 'new-spam', 'closed']);
  });

  it('accepts a minimal row from the server', () => {
    const parsed = reportListSchema.safeParse([
      { id: '1', status: 'open', category: 'spam', reason: 'r', created_at: 'now', conversation_id: 'c' },
    ]);
    expect(parsed.success).toBe(true);
  });

  it('keeps no message text, email or phone in the list', () => {
    const [parsed] = reportListSchema.parse([
      { id: '1', status: 'open', category: 'spam', reason: 'r', created_at: 'now', conversation_id: 'c', reporter_email: 'x', reporter_phone: 'y', reported_message: 'z' },
    ]);
    expect(parsed).not.toHaveProperty('reporter_email');
    expect(parsed).not.toHaveProperty('reporter_phone');
    expect(parsed).not.toHaveProperty('reported_message');
  });

  it('gives plain words for labels and errors', () => {
    expect(categoryLabel('contact_sharing')).toBe('Pushing off AskAlert');
    expect(categoryLabel('unknown')).toBe('Something else');
    expect(reportErrorText('note_required')).toMatch(/note/i);
  });
});
