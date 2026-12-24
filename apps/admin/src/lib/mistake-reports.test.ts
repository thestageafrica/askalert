import { describe, expect, it } from 'vitest';
import { mistakeLabel, mistakeReportsSchema } from './mistake-reports';

describe('mistake reports', () => {
  it('labels categories and falls back for unknown ones', () => {
    expect(mistakeLabel('wrong_amount')).toBe('Wrong amount');
    expect(mistakeLabel('new_thing')).toBe('Something else');
  });

  it('drops fields about who reported', () => {
    const [row] = mistakeReportsSchema.parse([
      {
        id: 'r', conversation_id: 'c', message_id: null, category: 'other', reporter_role: 'buyer', note: null, status: 'open',
        created_at: '2026-12-24T10:00:00Z', handled_at: null, handled_by_name: null, resolution_note: null, request_ref: null,
        reporter_user_id: 'x',
      },
    ]);
    expect(row).not.toHaveProperty('reporter_user_id');
  });
});
