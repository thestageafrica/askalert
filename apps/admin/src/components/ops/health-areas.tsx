'use client';

import { Gate } from '../gate';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { adminRpc } from '../../lib/admin-rpc';
import {
  STATE_TONES,
  STATE_WORDS,
  THRESHOLD_FIELDS,
  detailText,
  plainName,
  thresholdProblem,
  type HealthOverview,
  type HealthRow,
} from '../../lib/health';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { ErrorState, FILTER_FIELD_CLASS, LoadingRows, Notice, Panel, StatusBadge } from '../admin-ui';

const when = (value: string | null) => (value ? new Date(value).toLocaleString('en-NG') : 'None yet');

function AreaRow({ row }: { row: HealthRow }) {
  return (
    <li className="rounded-2xl border border-border/70 bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-extrabold">{row.label}</h3>
        <StatusBadge tone={STATE_TONES[row.state]}>{STATE_WORDS[row.state]}</StatusBadge>
      </div>
      <p className="mt-1 text-sm">{row.summary}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Problems: {row.problems}. Last good: {when(row.last_good_at)}.
        {row.red_since ? ` Red since ${when(row.red_since)}.` : ''}
      </p>
      {row.details.length > 0 ? (
        <details className="mt-2 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Details</summary>
          <ul className="space-y-1">
            {row.details.map((detail, i) => (
              <li key={`${detail.name}:${i}`} className="flex flex-wrap justify-between gap-3">
                <span className="text-muted-foreground">{plainName(detail.name)}</span>
                <span>
                  {detailText(detail)}
                  {detail.last_good_at ? ` (last good ${when(detail.last_good_at)})` : ''}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </li>
  );
}

function Thresholds({ settings, onSaved }: { settings: Record<string, number>; onSaved: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(THRESHOLD_FIELDS.map((f) => [f.key, String(settings[f.key] ?? '')])),
  );
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const problem = thresholdProblem(values, reason);
    if (problem) {
      setMessage({ tone: 'danger', text: problem });
      return;
    }
    const client = adminBrowserClient();
    if (!client) return;
    setBusy(true);
    const { error } = await adminRpc(client, 'admin_set_health_settings', {
      p_settings: Object.fromEntries(THRESHOLD_FIELDS.map((f) => [f.key, Number(values[f.key])])),
      p_reason: reason.trim(),
    });
    setBusy(false);
    setMessage(error ? { tone: 'danger', text: 'Not saved. Try again.' } : { tone: 'success', text: 'Saved.' });
    if (!error) {
      setReason('');
      onSaved();
    }
  };

  return (
    <Panel title="Limits" description="Only a super admin can change these. Every change is recorded with its reason.">
      <div className="grid gap-3 sm:grid-cols-2">
        {THRESHOLD_FIELDS.map((field) => (
          <label key={field.key} className="text-sm font-semibold">
            {field.label}
            <input
              type="number"
              inputMode="numeric"
              min={field.min}
              max={field.max}
              className={`${FILTER_FIELD_CLASS} mt-1 min-h-11 w-full`}
              value={values[field.key] ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, [field.key]: e.target.value }))}
            />
          </label>
        ))}
        <label className="text-sm font-semibold sm:col-span-2">
          Reason
          <input className={`${FILTER_FIELD_CLASS} mt-1 min-h-11 w-full`} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      </div>
      {message ? (
        <Notice tone={message.tone} className="mt-3">
          {message.text}
        </Notice>
      ) : null}
      <Gate rpc="admin_set_health_settings"><Button type="button" className="mt-3 min-h-11" loading={busy} onClick={() => void save()}>
        Save limits
      </Button></Gate>
    </Panel>
  );
}

export function HealthAreas() {
  const [overview, setOverview] = useState<HealthOverview | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return;
    const { data, error } = await adminRpc<HealthOverview>(client, 'admin_health_overview');
    setFailed(Boolean(error));
    if (!error && data) setOverview(data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (failed) return <ErrorState message="Health could not be read." onRetry={() => void load()} />;
  if (!overview) return <LoadingRows label="Checking health" />;

  const red = overview.rows.filter((r) => r.state === 'red').length;
  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Is AskAlert working?</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {red === 0 ? 'Nothing is red.' : `${red} ${red === 1 ? 'area needs' : 'areas need'} attention.`} Checked {when(overview.checked_at)}.
          </p>
        </div>
        <Button type="button" variant="secondary" className="min-h-11" onClick={() => void load()}>
          Check again
        </Button>
      </header>
      <ul className="grid gap-3 lg:grid-cols-2">
        {overview.rows.map((row) => (
          <AreaRow key={row.area} row={row} />
        ))}
      </ul>
      {overview.can_edit ? <Thresholds settings={overview.settings} onSaved={() => void load()} /> : null}
    </div>
  );
}
