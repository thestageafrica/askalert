import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { inputValue, readSetting, settingAllowed, showSetting, usageProblem, type UsageSetting } from './usage-settings';
import { mayOpenPage } from './roles';
import { can } from './permissions';

vi.stubGlobal('React', React);
vi.mock('./admin-store', () => ({ useAdminStore: () => ({ role: 'super_admin' }) }));
const chat: UsageSetting = { key: 'extra_chat_message', group: 'chat', unit: 'naira', label: 'Extra chat message', value: 5, min: 0, max: 100000, previous: null, changed_by: null, changed_at: null };

describe('usage costs and limits', () => {
  it('shows and reads naira down to one kobo', () => {
    expect(showSetting('naira', 5)).toContain('0.05');
    expect(inputValue('naira', 5)).toBe('0.05');
    expect(readSetting('naira', '0.05')).toBe(5);
    expect(readSetting('naira', '1,000')).toBe(100000);
    expect(readSetting('naira', '2.5')).toBe(250);
    for (const bad of ['', '0.055', '-1', 'ten']) expect(readSetting('naira', bad)).toBeNull();
  });
  it('reads the other units as whole numbers', () => {
    expect(readSetting('days', '30')).toBe(30);
    expect(readSetting('mb', '1.5')).toBeNull();
    expect([showSetting('mb', 5), showSetting('percent', 80), showSetting('count', 8), showSetting('days', 1), showSetting('months', 12)]).toEqual(['5 MB', '80%', '8', '1 day', '12 months']);
  });
  it('allows a changed value inside the bounds only', () => {
    expect(settingAllowed(chat, 200)).toBe(true);
    for (const v of [null, 5, 100001, -1]) expect(settingAllowed(chat, v)).toBe(false);
  });
  it('shows the bounds and the undo to a super admin, and values only to everyone else', async () => {
    const { UsageSettingRow } = await import('../components/usage-settings-panel');
    const row = (editable: boolean, previous: string | null) =>
      renderToStaticMarkup(<UsageSettingRow setting={{ ...chat, previous }} editable={editable} ready onSave={() => {}} onUndo={() => {}} onReset={() => {}} />);
    expect(row(true, '700')).toMatch(/Between .*1,000/);
    expect(row(true, '700')).toMatch(/Undo to .*7/);
    expect(row(true, null)).not.toContain('Undo');
    expect(row(false, '700')).not.toMatch(/<button|<input/);
  });
  it('shows the help, the default, and Reset only when the value is not the default', async () => {
    const { UsageSettingRow } = await import('../components/usage-settings-panel');
    const row = (value: number, editable = true) => renderToStaticMarkup(<UsageSettingRow editable={editable} ready onSave={() => {}} onUndo={() => {}} onReset={() => {}}
      setting={{ ...chat, key: 'mail_daily_cap', group: 'mail', unit: 'count', label: 'Emails a day', value, default: 40, help: '0 stops all mail.' }} />);
    expect(row(30)).toContain('Reset to default');
    expect(row(30)).toContain('Default 40.');
    expect(row(30)).toContain('0 stops all mail.');
    expect(row(40)).not.toContain('Reset to default');
    expect(row(30, false)).not.toMatch(/<button|<input/);
    expect(usageProblem('over_provider_limit')).toContain('email provider');
  });
  it('shows a choice in words, in a list', async () => {
    const { UsageSettingRow } = await import('../components/usage-settings-panel');
    const photos: UsageSetting = { ...chat, key: 'photos_before_payment', group: 'media', unit: 'choice', label: 'Photos before payment', value: 1, min: 1, max: 2, previous: '2' };
    const html = renderToStaticMarkup(<UsageSettingRow setting={photos} editable ready onSave={() => {}} onUndo={() => {}} onReset={() => {}} />);
    expect(html).toContain('Photos before payment: Every photo goes to staff');
    expect(html).toContain('Undo to Only flagged photos go to staff, plus the random sample');
    expect(html).toContain('<select');
  });
  it('only a super admin changes a setting; finance can open the page', () => {
    expect(mayOpenPage('finance', '/usage-costs')).toBe(true);
    expect(can('super_admin', 'admin_save_usage_setting')).toBe(true);
    for (const role of ['finance', 'operations', 'support', 'read_only'] as const) expect(can(role, 'admin_save_usage_setting')).toBe(false);
    expect(usageProblem('wrong_order')).toContain('related setting');
  });
});
