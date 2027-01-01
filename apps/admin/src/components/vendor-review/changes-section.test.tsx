import { createElement } from 'react';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/admin-store', () => ({ useAdminStore: () => ({ role: 'operations' }) }));
vi.stubGlobal('React', React);
const { ChangeRow } = await import('./changes-section');

const change = { id: 'c', field: 'rc_or_bn_number' as const, old: 'RC100', new: '', at: '2027-01-01T09:00:00Z', last_at: '2027-01-01T09:01:00Z', reviewed_at: null, reviewed_by: null };
const html = (c: Parameters<typeof ChangeRow>[0]['change']) => renderToStaticMarkup(createElement(ChangeRow, { change: c, busy: false, onReviewed: () => undefined }));

describe('a change after approval', () => {
  it('shows the field, the old and the new value, and a Reviewed button', () => {
    for (const text of ['RC or BN number', 'RC100', 'Removed', '>Reviewed<']) expect(html(change)).toContain(text);
  });
  it('shows who reviewed it, and no button after that', () => {
    const done = html({ ...change, reviewed_at: '2027-01-01T10:00:00Z', reviewed_by: 'Ada' });
    expect(done).toContain('Reviewed by Ada');
    expect(done).not.toContain('<button');
  });
});
