'use client';

import { countOf } from '@askalert/core';
import { Gate } from './gate';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';
import { formatNairaFromKobo } from '../lib/format-naira';
import {
  ACTION_TEXT,
  ENFORCE_CONFIRM_WORD,
  MODE_TEXT,
  MODERATOR_MODES,
  STATE_TEXT,
  enforceConfirmed,
  moderatorOverviewSchema,
  nairaToKobo,
  outageText,
  summariseShadow,
  type ModeratorMode,
  type ModeratorOverview,
} from '../lib/moderator-card';
import { ConfirmDialog, FILTER_FIELD_CLASS, LoadingRows, Notice, Panel, StatGrid, StatTile } from './admin-ui';

function whenText(iso: string | null) {
  if (!iso) return null;
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

/** The message checker's switch, outage state, daily cap and shadow results as counts. Shown to admin_super only. */
export function ModeratorCard() {
  const [data, setData] = useState<ModeratorOverview | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<ModeratorMode>('off');
  const [capText, setCapText] = useState('');
  const [confirmEnforce, setConfirmEnforce] = useState(false);
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    const res = await adminRpc(sb, 'admin_moderator_overview');
    if (res.error) { setNotice(res.error.message.includes('permission_denied') ? 'Only the super admin can open this card.' : 'Could not load the checker settings.'); return; }
    const parsed = moderatorOverviewSchema.safeParse(res.data);
    if (!parsed.success) { setNotice('Could not read the checker settings.'); return; }
    setData(parsed.data);
    setMode(parsed.data.mode);
    setCapText(parsed.data.cap.day_kobo !== undefined ? String(parsed.data.cap.day_kobo / 100) : '');
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function saveMode() {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    setBusy(true);
    const res = await adminRpc(sb, 'admin_set_moderator_mode', { p_mode: mode, p_reason: reason.trim() });
    setBusy(false);
    setConfirmEnforce(false);
    setTyped('');
    if (!res.error) setReason('');
    setNotice(res.error ? (res.error.message.includes('permission_denied') ? 'Only the super admin can change this.' : res.error.message.includes('reason_') ? 'Give a short reason with no names or contact details.' : 'Could not save the mode.') : 'Mode saved.');
    await load();
  }

  async function saveCap() {
    const kobo = nairaToKobo(capText);
    if (kobo === null) { setNotice('Type the daily cap in whole naira, for example 10000.'); return; }
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    setBusy(true);
    const res = await adminRpc(sb, 'admin_set_moderator_cap', { p_day_kobo: kobo, p_alert_pct: data?.cap.alert_pct ?? 80 });
    setBusy(false);
    setNotice(res.error ? (res.error.message.includes('permission_denied') ? 'Only the super admin can change this.' : 'Could not save the cap.') : 'Daily cap saved.');
    await load();
  }

  function onSaveMode() {
    if (mode === 'enforce' && data?.mode !== 'enforce') {
      setTyped('');
      setConfirmEnforce(true);
      return;
    }
    void saveMode();
  }

  if (!data) return notice ? <Notice tone="warning">{notice}</Notice> : <LoadingRows rows={3} label="Loading the checker settings" />;

  const outage = outageText(data);
  const shadow = summariseShadow(data.shadow);
  const capKobo = data.cap.day_kobo;

  return (
    <Panel
      id="moderator"
      title="Moderator"
      description="A model reads each message between a buyer and a vendor before the other side sees it. Only the super admin can change this."
    >
      <div className="space-y-5">
        {notice ? <Notice tone="info">{notice}</Notice> : null}
        {outage ? <Notice tone="danger">{outage}{whenText(data.since) ? ` Since ${whenText(data.since)}.` : ''}</Notice> : null}

        <StatGrid className="lg:grid-cols-3">
          <StatTile label="Mode" value={data.mode === 'off' ? 'Off' : data.mode === 'shadow' ? 'Test' : 'On'} hint={MODE_TEXT[data.mode]} />
          <StatTile label="Outage" value={outage ? 'Rules only' : 'None'} tone={outage ? 'danger' : 'neutral'} />
          <StatTile
            label="Spent today of the daily cap"
            value={`${formatNairaFromKobo(data.cap.spent_today_kobo)} of ${capKobo === undefined ? 'no cap' : formatNairaFromKobo(capKobo)}`}
            hint="The day resets at midnight UTC"
          />
        </StatGrid>

        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-sm font-semibold text-foreground">
            Mode
            <select className={`${FILTER_FIELD_CLASS} mt-1 block min-h-11`} value={mode} onChange={(e) => setMode(e.target.value as ModeratorMode)} disabled={busy}>
              {MODERATOR_MODES.map((m) => (
                <option key={m} value={m}>{MODE_TEXT[m]}</option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-semibold text-foreground">
            Reason for the change
            <input className={`${FILTER_FIELD_CLASS} mt-1 block min-h-11`} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} disabled={busy} />
          </label>
          <Gate rpc="admin_set_moderator_mode"><Button type="button" variant="primary" disabled={busy || mode === data.mode || reason.trim().length < 5} onClick={onSaveMode}>Save mode</Button></Gate>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-sm font-semibold text-foreground">
            Daily cap (₦, whole naira)
            <input
              className={`${FILTER_FIELD_CLASS} mt-1 block min-h-11`}
              inputMode="numeric"
              value={capText}
              onChange={(e) => setCapText(e.target.value)}
              disabled={busy}
            />
          </label>
          <Gate rpc="admin_set_moderator_cap"><Button type="button" variant="primary" disabled={busy || nairaToKobo(capText) === null || nairaToKobo(capText) === capKobo} onClick={() => void saveCap()}>
            Save cap
          </Button></Gate>
        </div>

        <div>
          <h3 className="text-sm font-semibold text-foreground">Test mode results</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Counts only, no message text. {shadow.total === 0 ? 'Nothing has been checked in test mode yet.' : `${countOf(shadow.total, 'message')}: ${shadow.checked} checked, ${shadow.wouldStop} the checker would have stopped, ${shadow.wouldReview} it would have sent to a person, ${shadow.waiting} waiting, ${shadow.failed} failed.`}
          </p>
          {data.shadow.length > 0 ? (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-muted-foreground">
                  <tr><th className="py-1 pr-4">Status</th><th className="py-1 pr-4">Checker said</th><th className="py-1 pr-4">From</th><th className="py-1 text-right">Messages</th></tr>
                </thead>
                <tbody>
                  {data.shadow.map((r) => (
                    <tr key={`${r.state}:${r.model_action}:${r.sender_role}`} className="border-t border-border">
                      <td className="py-1 pr-4">{STATE_TEXT[r.state] ?? r.state}</td>
                      <td className="py-1 pr-4">{ACTION_TEXT[r.model_action] ?? r.model_action}</td>
                      <td className="py-1 pr-4">{r.sender_role === 'vendor' ? 'Vendor' : 'Buyer'}</td>
                      <td className="py-1 text-right">{r.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>

        <p className="text-sm text-muted-foreground">
          The checker sends the message text, with contact details already hidden, to Anthropic. If it fails for 5 minutes, or reaches
          its daily cap, the chat switches to the rules only and admins are alerted.
        </p>
      </div>

      <ConfirmDialog
        open={confirmEnforce}
        title="Turn the checker on?"
        description={`From now on a message between a buyer and a vendor is delivered only after the checker allows it. Type ${ENFORCE_CONFIRM_WORD} to confirm.`}
        confirmLabel="Turn on"
        danger
        busy={busy || !enforceConfirmed(typed)}
        onConfirm={() => void saveMode()}
        onCancel={() => { setConfirmEnforce(false); setTyped(''); }}
      >
        <label className="mt-3 block text-sm font-semibold text-foreground">
          Type {ENFORCE_CONFIRM_WORD}
          <input className={`${FILTER_FIELD_CLASS} mt-1 block min-h-11`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </label>
      </ConfirmDialog>
    </Panel>
  );
}
