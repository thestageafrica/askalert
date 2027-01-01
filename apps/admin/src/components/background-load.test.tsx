import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { removeAuditNoise } from '../lib/audit-noise';
import { pollSeconds, setPollSeconds, whileVisible } from '../lib/while-visible';
import type { UsageSetting } from '../lib/usage-settings';

vi.stubGlobal('React', React);
vi.mock('../lib/admin-store', () => ({ useAdminStore: () => ({ role: 'super_admin' }) }));
const { NoiseNumbers } = await import('./background-load');
const { UsageSettingRow } = await import('./usage-settings-panel');
const poll: UsageSetting = { key: 'admin_poll_seconds', group: 'load', unit: 'seconds', label: 'Admin looks for new notices every', value: 45, min: 30, max: 600, default: 45, low: 120, previous: null, changed_by: null, changed_at: null };
const row = (change: Partial<UsageSetting>) => renderToStaticMarkup(<UsageSettingRow setting={{ ...poll, ...change }} editable ready onSave={() => {}} onUndo={() => {}} onReset={() => {}} />);
/** A tab that can be hidden and shown. */
const tab = Object.assign(new EventTarget(), { visibilityState: 'visible' });
const show = (state: 'visible' | 'hidden') => {
  tab.visibilityState = state;
  tab.dispatchEvent(new Event('visibilitychange'));
};

describe('background jobs and load', () => {
  afterEach(() => { vi.useRealTimers(); setPollSeconds(45); });

  it('asks nothing while the tab is hidden, and at once when it is shown again', () => {
    vi.useFakeTimers();
    vi.stubGlobal('document', tab);
    vi.stubGlobal('window', globalThis);
    show('visible');
    const look = vi.fn();
    const stop = whileVisible(look, 1000);
    vi.advanceTimersByTime(3000);
    expect(look).toHaveBeenCalledTimes(3);
    show('hidden');
    vi.advanceTimersByTime(60_000);
    expect(look).toHaveBeenCalledTimes(3);
    show('visible');
    expect(look).toHaveBeenCalledTimes(4);
    stop();
    show('visible');
    vi.advanceTimersByTime(5000);
    expect(look).toHaveBeenCalledTimes(4);
    vi.stubGlobal('document', undefined);
    vi.stubGlobal('window', undefined);
  });
  it('takes the time from the setting, and 45 seconds when the server does not say', () => {
    setPollSeconds(120);
    expect(pollSeconds()).toBe(120);
    for (const odd of [undefined, 1, '60', 9999]) { setPollSeconds(odd); expect(pollSeconds()).toBe(45); }
  });
  it('offers the low-load value and the way back', () => {
    expect(row({})).toContain('Use low-load: 120 seconds');
    expect(row({})).not.toContain('Back to normal');
    expect(row({ value: 120 })).toContain('Back to normal');
    expect(row({ value: 120 })).not.toContain('Use low-load');
    expect(row({ low: 45 })).not.toContain('Use low-load');
  });
  it('says what would go and what stays', () => {
    const words = renderToStaticMarkup(<NoiseNumbers noise={{ waves: 1200, waves_kept: 17, runs: 1, days: 7, rows: 2000, bytes: 5_000_000, frees: 3_000_000 }} />);
    expect(words).toMatch(/1,200 repeated rows .*stays \(17\)/);
    expect(words).toContain('1 row that only says');
  });
  it('removes batch after batch in one run, and stops at a problem', async () => {
    const calls: (string | null)[] = [];
    const answers = [2000, 2000, 30];
    const done = await removeAuditNoise('A long enough reason', () => undefined, async (run) => {
      calls.push(run);
      const waves = answers[calls.length - 1] ?? 0;
      return { waves, runs: 0, busy: false, run: 'r1', done: waves < 2000 };
    });
    expect(done).toEqual({ removed: 4030, error: null });
    expect(calls).toEqual([null, 'r1', 'r1']);
    expect(await removeAuditNoise('A long enough reason', () => undefined, async () => 'No.')).toEqual({ removed: 0, error: 'No.' });
  });
});
