'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { CHOICES, OLD_SETTINGS, USAGE_GROUPS, inputValue, readSetting, settingAllowed, showSetting, usageProblem, usageSettingsSchema, type UsageSetting, type UsageSettings } from '../lib/usage-settings';
import { can } from '../lib/permissions';
import { useAdminStore } from '../lib/admin-store';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';
import { LoadingRows, Notice, PageHeader, Panel } from './admin-ui';
import { PlugSwitches } from './plug-switches';
import { SectionTabs } from './section-tabs';

const when = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });
const UNIT_LABEL: Record<UsageSetting['unit'], string> = {
  naira: 'New amount in naira', count: 'New number', percent: 'New percent', mb: 'New size in megabytes', kb: 'New size in kilobytes',
  seconds: 'New time in seconds', minutes: 'New time in minutes', hours: 'New time in hours', days: 'New time in days', choice: 'New choice',
};

export function UsageSettingRow({ setting: s, editable, ready, onSave, onUndo }: {
  setting: UsageSetting; editable: boolean; ready: boolean; onSave: (value: number) => void; onUndo: () => void;
}) {
  const [text, setText] = useState(inputValue(s.unit, s.value));
  const value = readSetting(s.unit, text);
  return (
    <div className="space-y-2 rounded-xl border border-border p-3">
      <p className="text-sm font-semibold">{s.label}: {showSetting(s.unit, s.value, s.key)}</p>
      <p className="text-xs text-muted-foreground">
        {s.changed_at ? `Last changed by ${s.changed_by ?? 'staff'} on ${when(s.changed_at)}` : 'Not changed yet'}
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
        </div>
      ) : null}
    </div>
  );
}

export function UsageCostsView() {
  const { role } = useAdminStore();
  const [data, setData] = useState<UsageSettings | null>(null);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const editable = can(role, 'admin_save_usage_setting');
  const ready = reason.trim().length >= 10;

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const res = await adminRpc(client, 'admin_get_usage_settings');
    const parsed = usageSettingsSchema.safeParse(res.data);
    if (res.error || !parsed.success) return setNotice('Could not read the settings.');
    setData(parsed.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function change(fn: string, args: Record<string, unknown>) {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const res = await adminRpc(client, fn, { ...args, p_reason: reason.trim() });
    setNotice(res.error ? usageProblem(res.error.message) : 'Saved. New charges and checks use it from now.');
    if (!res.error) {
      setReason('');
      await load();
    }
  }

  const named = (key: string) => data?.settings.find((s) => s.key === key);
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Money" title="Usage costs and limits" description="What extra use costs, how much people can send, and how long things are kept. A change applies to later charges and checks only. Past charges, receipts and running plans stay as they are." />
      {notice ? <Notice tone={notice.startsWith('Saved') ? 'success' : 'warning'}>{notice}</Notice> : null}
      {editable ? <Input label="Reason for the change" hint="At least 10 characters. Do not write a person's name or number. Then press Save." value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        : <Notice tone="warning">Only a super admin can change these. You can read them.</Notice>}
      {data === null ? <LoadingRows rows={6} label="Loading settings" /> : (
        <SectionTabs label="Kinds of setting" search="Find a setting" sections={[
          ...USAGE_GROUPS.map(([group, name]) => ({
            id: group, label: name, finds: data.settings.filter((s) => s.group === group && !OLD_SETTINGS.has(s.key)).map((s) => s.label), content: (
            <Panel title={name}>
              {group === 'plug' ? <PlugSwitches /> : null}
              <div className="space-y-2">
                {data.settings.filter((s) => s.group === group && !OLD_SETTINGS.has(s.key)).map((s) => (
                  <UsageSettingRow key={`${s.key}:${s.value}`} setting={s} editable={editable} ready={ready}
                    onSave={(value) => void change('admin_save_usage_setting', { p_key: s.key, p_value: value })}
                    onUndo={() => void change('admin_undo_usage_setting', { p_key: s.key })} />
                ))}
              </div>
            </Panel>
          ) })),
          { id: 'history', label: 'Change history', content: (
          <Panel title="Change history">
            {data.history.length === 0 ? <p className="text-sm text-muted-foreground">No change yet.</p> : (
              <ul className="space-y-2">
                {data.history.map((h) => {
                  const s = named(h.key);
                  const show = (raw: string) => (s ? showSetting(s.unit, Number(raw), s.key) : raw);
                  return (
                    <li key={h.id} className="rounded-xl border border-border p-3 text-sm">
                      <span className="font-semibold">{s?.label ?? h.key}</span>: {h.old === null ? '' : `${show(h.old)} to `}{show(h.new)}
                      <span className="block text-xs text-muted-foreground">{h.by ?? 'staff'}, {when(h.at)}: {h.reason}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
          ) },
        ]} />
      )}
    </div>
  );
}
