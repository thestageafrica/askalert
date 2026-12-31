'use client';

import { USAGE_GROUPS, OLD_SETTINGS, showSetting } from '../lib/usage-settings';
import { LoadingRows, Notice, PageHeader, Panel } from './admin-ui';
import { PlugSwitches } from './plug-switches';
import { SectionTabs } from './section-tabs';
import { SettingReason, UsageSettingRows, settingDay, useUsageSettings } from './usage-settings-panel';

export function UsageCostsView() {
  const desk = useUsageSettings();
  const { data, notice, editable } = desk;
  const named = (key: string) => data?.settings.find((s) => s.key === key);
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Money" title="Usage costs and limits" description="What extra use costs, how much people can send, and how long things are kept. A change applies to later charges and checks only. Past charges, receipts and running plans stay as they are." />
      {notice ? <Notice tone={notice.startsWith('Saved') ? 'success' : 'warning'}>{notice}</Notice> : null}
      {editable ? <SettingReason value={desk.reason} onChange={desk.setReason} />
        : <Notice tone="warning">Only a super admin can change these. You can read them.</Notice>}
      {data === null ? <LoadingRows rows={6} label="Loading settings" /> : (
        <SectionTabs label="Kinds of setting" search="Find a setting" sections={[
          ...USAGE_GROUPS.map(([group, name]) => ({
            id: group, label: name, finds: data.settings.filter((s) => s.group === group && !OLD_SETTINGS.has(s.key)).map((s) => s.label), content: (
            <Panel title={name}>
              {group === 'plug' ? <PlugSwitches /> : null}
              <UsageSettingRows settings={data.settings.filter((s) => s.group === group)} desk={desk} />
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
                      <span className="block text-xs text-muted-foreground">{h.by ?? 'staff'}, {settingDay(h.at)}: {h.reason}</span>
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
