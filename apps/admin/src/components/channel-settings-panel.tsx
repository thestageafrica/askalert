'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { channelProblem, channelSettingsSchema, cleanLink, clickTable, settingName, type ChannelSettings } from '../lib/channel';
import { adminBrowserClient } from '../lib/supabase-browser';
import { LoadingRows, Notice, Panel, StatusBadge } from './admin-ui';

const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' });
const LOST = 'Followers of the old Channel do not move to the new one.';

function LinkRow({ label, hint, saved, editable, ready, onSave }: { label: string; hint: string; saved: string; editable: boolean; ready: boolean; onSave: (value: string) => void }) {
  const [text, setText] = useState(saved);
  const link = cleanLink(text);
  const changed = link !== saved;
  return (
    <div className="space-y-2 rounded-xl border border-border p-3">
      {editable
        ? <Input label={label} hint={hint} value={text} maxLength={500} inputMode="url" onChange={(e) => setText(e.target.value)} />
        : <p className="text-sm"><span className="font-semibold">{label}: </span><span className="break-all">{saved || 'Not set'}</span></p>}
      {editable && link !== text.trim() ? <p className="break-all text-sm text-muted-foreground">Saved as {link || 'empty'}</p> : null}
      {editable && changed && saved ? <p className="text-sm font-semibold text-foreground">{LOST}</p> : null}
      <div className="flex flex-wrap gap-2">
        {editable ? <Button type="button" variant="secondary" className="min-h-11" disabled={!ready || !changed} onClick={() => onSave(link)}>Save</Button> : null}
        {saved ? <Button variant="ghost" className="min-h-11" href={saved} target="_blank" rel="noopener noreferrer">Test link</Button> : null}
      </div>
    </div>
  );
}

function InviteText({ saved, editable, ready, onSave }: { saved: string; editable: boolean; ready: boolean; onSave: (value: string) => void }) {
  const [text, setText] = useState(saved);
  if (!editable) return <p className="whitespace-pre-line rounded-xl border border-border p-3 text-sm">{saved}</p>;
  return (
    <div className="space-y-2 rounded-xl border border-border p-3">
      <label className="block text-sm font-semibold">
        The one WhatsApp message, sent after a person&apos;s first request is saved
        <textarea className="mt-1 block min-h-28 w-full rounded-xl border border-border bg-card p-3 font-normal" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
      </label>
      <p className="text-xs text-muted-foreground">Say &quot;news and tips from AskAlert&quot;. Never say that request, booking or payment updates come through the Channel.</p>
      <Button type="button" variant="secondary" className="min-h-11" disabled={!ready || text.trim() === saved} onClick={() => onSave(text)}>Save</Button>
    </div>
  );
}

export function ChannelSettingsView({ data, reason, onReason, onSave, onSwitch }: {
  data: ChannelSettings; reason: string; onReason: (value: string) => void; onSave: (key: string, value: string) => void; onSwitch: () => void;
}) {
  const ready = reason.trim().length >= 10;
  const { bySource, days } = clickTable(data.clicks);
  return (
    <div className="space-y-4">
      <Panel title="Community and Channel" description="askalert.com/channel and askalert.com/community open these links, so a printed address keeps working when a link changes.">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3">
            <span className="text-sm font-semibold">Show the Channel to people</span>
            <StatusBadge status={data.enabled ? 'active' : 'off'}>{data.enabled ? 'On' : 'Off'}</StatusBadge>
            {data.can_edit ? (
              <Button type="button" variant="secondary" className="min-h-11" disabled={!ready || (!data.enabled && !data.channel_link)} onClick={onSwitch}>{data.enabled ? 'Turn off' : 'Turn on'}</Button>
            ) : null}
            {data.can_edit && !data.channel_link ? <span className="text-sm text-muted-foreground">Save the Channel link first.</span> : null}
          </div>
          {data.can_edit
            ? <Input label="Reason for the change" hint="At least 10 characters. Needed before Save or Turn on." value={reason} maxLength={300} onChange={(e) => onReason(e.target.value)} />
            : <Notice tone="warning">Only a super admin can change these. You can read them.</Notice>}
          <LinkRow key={`a${data.channel_link}`} label="Channel link" hint="Starts with https://whatsapp.com/channel/" saved={data.channel_link} editable={data.can_edit} ready={ready} onSave={(v) => onSave('channel_link', v)} />
          <LinkRow key={`b${data.community_link}`} label="Community link" hint="Starts with https://chat.whatsapp.com/" saved={data.community_link} editable={data.can_edit} ready={ready} onSave={(v) => onSave('community_link', v)} />
          <InviteText key={data.invite_text} saved={data.invite_text} editable={data.can_edit} ready={ready} onSave={(v) => onSave('invite_text', v)} />
        </div>
      </Panel>
      <Panel title="Link opens, last 30 days" description="How often the two addresses were opened from each place. It does not say who, and it does not count followers.">
        <ul className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {bySource.map((r) => <li key={r.source} className="flex justify-between gap-3"><span>{r.source}</span><span className="font-bold tabular-nums">{r.clicks}</span></li>)}
        </ul>
        {days.length ? (
          <details className="mt-3">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Each day</summary>
            <ul className="space-y-1 text-sm">{days.map((d) => <li key={d.day} className="flex max-w-xs justify-between gap-3"><span>{d.day}</span><span className="tabular-nums">{d.clicks}</span></li>)}</ul>
          </details>
        ) : null}
      </Panel>
      <Panel title="Change history">
        {data.history.length === 0 ? <p className="text-sm text-muted-foreground">No change yet.</p> : (
          <ul className="space-y-2 text-sm">
            {data.history.map((h) => (
              <li key={h.id} className="rounded-xl border border-border p-3">
                <p className="font-semibold">{settingName(h.setting)}</p>
                <p className="break-all">{h.old || 'Empty'} → {h.new || 'Empty'}</p>
                <p className="text-muted-foreground">{h.by}, {when(h.at)}. {h.reason}</p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

export function ChannelSettingsPanel() {
  const [data, setData] = useState<ChannelSettings | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setNotice({ ok: false, text: 'Sign in required.' });
    const res = await adminRpc(client, 'admin_channel_settings');
    const parsed = channelSettingsSchema.safeParse(res.data);
    if (res.error || !parsed.success) return setNotice({ ok: false, text: 'Could not read these settings.' });
    setData(parsed.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function change(fn: string, args: Record<string, unknown>, done: string) {
    const client = adminBrowserClient();
    if (!client) return;
    const res = await adminRpc(client, fn, { ...args, p_reason: reason.trim() });
    setNotice(res.error ? { ok: false, text: channelProblem(res.error.message, res.error.code) } : { ok: true, text: done });
    if (!res.error) {
      setReason('');
      await load();
    }
  }

  return (
    <div className="space-y-4">
      {notice ? <Notice tone={notice.ok ? 'success' : 'warning'}>{notice.text}</Notice> : null}
      {data === null ? (notice ? null : <LoadingRows rows={4} label="Loading Channel settings" />) : (
        <ChannelSettingsView data={data} reason={reason} onReason={setReason}
          onSave={(key, value) => void change('admin_save_channel_setting', { p_key: key, p_value: value }, 'Saved. Open Test link to see where people land.')}
          onSwitch={() => void change('admin_set_feature_switch', { p_key: 'channel_enabled', p_enabled: !data.enabled }, data.enabled ? 'Turned off. Nothing shows any more.' : 'Turned on.')} />
      )}
    </div>
  );
}
