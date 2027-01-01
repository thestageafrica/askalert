'use client';

import { useState } from 'react';
import { countOf } from '@askalert/core';
import { Button } from '@askalert/ui';
import { readAuditNoise, removeAuditNoise, type AuditNoise } from '../lib/audit-noise';
import { can } from '../lib/permissions';
import { useAdminStore } from '../lib/admin-store';
import { fileSizeText } from '../lib/vendor-review';
import { ConfirmDialog, LoadingRows, Notice, Panel } from './admin-ui';
import { SettingReason, UsageSettingRows, useUsageSettings } from './usage-settings-panel';

/** "1 row", "150,840 rows". */
const rowsOf = (n: number, word = 'row') => `${n.toLocaleString('en-NG')} ${word}${n === 1 ? '' : 's'}`;

export function NoiseNumbers({ noise }: { noise: AuditNoise }) {
  return (
    <ul className="space-y-1 text-sm">
      <li>{rowsOf(noise.waves, 'repeated row')} about a second group of vendors, over {countOf(noise.days, 'day')} old. The first row of each request stays ({noise.waves_kept.toLocaleString('en-NG')}).</li>
      <li>{rowsOf(noise.runs)} that only {noise.runs === 1 ? 'says' : 'say'} the watchdog ran, over {countOf(noise.days, 'day')} old.</li>
      <li>This frees about {fileSizeText(noise.frees)}. The whole audit log is {fileSizeText(noise.bytes)} and has {rowsOf(noise.rows)}.</li>
    </ul>
  );
}

/** Super admin: removes repeated rows that the system wrote about itself. The database picks the rows; this page cannot name any. */
function AuditNoisePanel() {
  const [noise, setNoise] = useState<AuditNoise | null>(null);
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [removed, setRemoved] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const total = noise ? noise.waves + noise.runs : 0;
  const count = async () => {
    setBusy(true);
    const res = await readAuditNoise();
    setBusy(false);
    setNoise(res.data);
    setNotice(res.error);
  };
  const remove = async () => {
    setBusy(true);
    setRemoved(0);
    const res = await removeAuditNoise(reason.trim(), setRemoved);
    setAsking(false);
    await count();
    setNotice(`${rowsOf(res.removed)} removed.${res.error ? ` ${res.error}` : ' This was written in the audit log.'}`);
  };
  return (
    <Panel title="Repeated rows in the audit log" description="Only rows the system wrote about its own checks. Nothing a person did is ever removed. The nightly clean-up removes the same rows by itself, so this is only for when you do not want to wait.">
      <div className="space-y-3">
        {notice ? <Notice>{notice}</Notice> : null}
        {noise ? <NoiseNumbers noise={noise} /> : null}
        {noise && total > 0 ? (
          <>
            <SettingReason value={reason} onChange={setReason} />
            <p className="text-sm text-muted-foreground">The freed space is used for new rows. The size that Supabase shows may not go down.</p>
          </>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" className="min-h-11" loading={busy && !asking} onClick={() => void count()}>{noise ? 'Count again' : 'Count the rows'}</Button>
          {noise && total > 0 ? <Button type="button" className="min-h-11" disabled={busy || reason.trim().length < 10} onClick={() => setAsking(true)}>Remove {rowsOf(total)}</Button> : null}
        </div>
      </div>
      <ConfirmDialog open={asking} busy={busy} danger title={`Remove ${rowsOf(total)}?`} confirmLabel="Yes, remove them" onConfirm={() => void remove()} onCancel={() => setAsking(false)}
        description={busy ? `${rowsOf(removed)} removed so far. Keep this page open.` : 'They go for good, 2,000 at a time. Keep this page open until it is done.'} />
    </Panel>
  );
}

/** What runs when nobody is using AskAlert, and how often. */
export function BackgroundLoad() {
  const { role } = useAdminStore();
  const desk = useUsageSettings();
  const rows = desk.data?.settings.filter((s) => s.group === 'load') ?? [];
  const changed = rows.filter((s) => s.default != null && s.value !== s.default).length;
  return (
    <div className="space-y-6">
      <Panel title="Background jobs and load" description={desk.editable ? 'Only a super admin can change these. Normal is what runs today. Low load asks less of a small database.' : 'Only a super admin can change these. You can read them.'}>
        <div className="space-y-3">
          {desk.notice ? <Notice tone={desk.notice.startsWith('Saved') ? 'success' : 'warning'}>{desk.notice}</Notice> : null}
          {desk.editable ? <SettingReason value={desk.reason} onChange={desk.setReason} /> : null}
          {desk.data ? <UsageSettingRows settings={rows} desk={desk} /> : desk.notice ? null : <LoadingRows rows={4} label="Loading settings" />}
          {desk.editable && changed > 0 ? (
            <Button type="button" variant="secondary" className="min-h-11" disabled={desk.reason.trim().length < 10} onClick={() => void desk.change('admin_reset_load_settings', {})}>Reset everything to normal</Button>
          ) : null}
        </div>
      </Panel>
      {can(role, 'admin_audit_noise_clean') ? <AuditNoisePanel /> : null}
    </div>
  );
}
