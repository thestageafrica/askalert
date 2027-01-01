'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { CHOICES, OLD_SETTINGS, inputValue, readSetting, settingAllowed, showSetting, usageProblem, usageSettingsSchema, type UsageSetting, type UsageSettings } from '../lib/usage-settings';
import { can } from '../lib/permissions';
import { useAdminStore } from '../lib/admin-store';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';
import { LoadingRows, Notice, Panel } from './admin-ui';

export const settingDay = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });
const UNIT_LABEL: Record<UsageSetting['unit'], string> = {
  naira: 'New amount in naira', count: 'New number', percent: 'New percent', mb: 'New size in megabytes', kb: 'New size in kilobytes',
  seconds: 'New time in seconds', minutes: 'New time in minutes', hours: 'New time in hours', days: 'New time in days', months: 'New time in months', choice: 'New choice',
};

export function UsageSettingRow({ setting: s, editable, ready, onSave, onUndo, onReset }: {
  setting: UsageSetting; editable: boolean; ready: boolean; onSave: (value: number) => void; onUndo: () => void; onReset: () => void;
}) {
  const [text, setText] = useState(inputValue(s.unit, s.value));
  const value = readSetting(s.unit, text);
  const start = s.default ?? null;
  const low = s.low ?? null;
  return (
    <div className="space-y-2 rounded-xl border border-border p-3">
      <p className="text-sm font-semibold">{s.label}: {showSetting(s.unit, s.value, s.key)}</p>
      {s.help ? <p className="text-sm text-muted-foreground">{s.help}</p> : null}
      <p className="text-xs text-muted-foreground">
        {start === null ? '' : `${low === null ? 'Default' : 'Normal'} ${showSetting(s.unit, start, s.key)}. `}{s.changed_at ? `Last changed by ${s.changed_by ?? 'staff'} on ${settingDay(s.changed_at)}` : 'Not changed yet'}
      </p>
      {editable ? (
        <div className="flex flex-wrap items-end gap-2">
          {s.unit === 'choice' ? (
            <label className="text-sm font-semibold">
              {UNIT_LABEL.choice}
              <select className="mt-1 block min-h-11 max-w-full rounded-xl border border-border bg-card px-3 font-normal" value={text} onChange={(e) => setText(e.target.value)}>
                {(CHOICES[s.key] ?? []).map((words, at) => <option key={words} value={at + 1}>{words}</option>)}
              </select>
            </label>
          ) : (
            <Input label={UNIT_LABEL[s.unit]} inputMode={s.unit === 'naira' ? 'decimal' : 'numeric'} value={text} onChange={(e) => setText(e.target.value)}
              hint={`Between ${showSetting(s.unit, s.min)} and ${showSetting(s.unit, s.max)}.`} />
          )}
          <Button type="button" variant="secondary" className="min-h-11" disabled={!ready || !settingAllowed(s, value)}
            onClick={() => value !== null && onSave(value)}>Save</Button>
          {s.previous !== null ? (
            <Button type="button" variant="ghost" className="min-h-11" disabled={!ready} onClick={onUndo}>Undo to {showSetting(s.unit, Number(s.previous), s.key)}</Button>
          ) : null}
          {start !== null && start !== s.value ? (
            <Button type="button" variant="ghost" className="min-h-11" disabled={!ready} onClick={onReset}>{low === null ? 'Reset to default' : 'Back to normal'}</Button>
          ) : null}
          {low !== null && low !== start && low !== s.value ? (
            <Button type="button" variant="ghost" className="min-h-11" disabled={!ready} onClick={() => onSave(low)}>Use low-load: {showSetting(s.unit, low, s.key)}</Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Reads the settings, and saves, undoes or resets one with a reason. The database checks the role and the limits again. */
export function useUsageSettings(onChanged?: () => void) {
  const { role } = useAdminStore();
  const [data, setData] = useState<UsageSettings | null>(null);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const res = await adminRpc(client, 'admin_get_usage_settings');
    const parsed = usageSettingsSchema.safeParse(res.data);
    if (res.error || !parsed.success) return setNotice('Could not read the settings.');
    setData(parsed.data);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const change = async (fn: string, args: Record<string, unknown>) => {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const res = await adminRpc(client, fn, { ...args, p_reason: reason.trim() });
    setNotice(res.error ? usageProblem(res.error.message) : 'Saved. New charges and checks use it from now.');
    if (!res.error) {
      setReason('');
      await load();
      onChanged?.();
    }
  };
  return { data, notice, reason, setReason, change, editable: can(role, 'admin_save_usage_setting') };
}

export function UsageSettingRows({ settings, desk }: { settings: readonly UsageSetting[]; desk: Pick<ReturnType<typeof useUsageSettings>, 'reason' | 'change' | 'editable'> }) {
  return (
    <div className="space-y-2">
      {settings.filter((s) => !OLD_SETTINGS.has(s.key)).map((s) => (
        <UsageSettingRow key={`${s.key}:${s.value}`} setting={s} editable={desk.editable} ready={desk.reason.trim().length >= 10}
          onSave={(value) => void desk.change('admin_save_usage_setting', { p_key: s.key, p_value: value })}
          onUndo={() => void desk.change('admin_undo_usage_setting', { p_key: s.key })}
          onReset={() => void desk.change('admin_reset_usage_setting', { p_key: s.key })} />
      ))}
    </div>
  );
}

export function SettingReason({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <Input label="Reason for the change" hint="At least 10 characters. Do not write a person's name or number. Then press Save." value={value} maxLength={300} onChange={(e) => onChange(e.target.value)} />;
}

/** The settings of one kind, on the page they are about. The same rows are under Usage costs and limits, with the history. */
export function SettingsGroup({ group, title = 'Limits', onChanged }: { group: string; title?: string; onChanged?: () => void }) {
  const desk = useUsageSettings(onChanged);
  return (
    <Panel title={title} description={desk.editable ? 'Only a super admin can change these. A change works at once.' : 'Only a super admin can change these. You can read them.'}>
      <div className="space-y-3">
        {desk.notice ? <Notice tone={desk.notice.startsWith('Saved') ? 'success' : 'warning'}>{desk.notice}</Notice> : null}
        {desk.editable ? <SettingReason value={desk.reason} onChange={desk.setReason} /> : null}
        {desk.data ? <UsageSettingRows settings={desk.data.settings.filter((s) => s.group === group)} desk={desk} /> : desk.notice ? null : <LoadingRows rows={2} label="Loading settings" />}
      </div>
    </Panel>
  );
}
