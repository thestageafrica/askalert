'use client';

import { renderRich } from '@askalert/core';
import { Button, Input } from '@askalert/ui';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { WHO, lagosTime, type Person, type Who } from '../lib/audience';
import { contentUrl } from '../lib/content-media';
import { CATEGORY, MAIL_STATUS, askMail, homeSchema, mailReason, mailSchema, type MailHome, type SentMail } from '../lib/mail';
import { adminBrowserClient } from '../lib/supabase-browser';
import { EmptyState, ErrorState, LoadingRows, Notice, PageHeader, Panel, StatusBadge } from './admin-ui';
import { MailComposer, findPerson } from './mail-composer';

const badge = (status: string) => <StatusBadge tone={MAIL_STATUS[status]?.tone ?? 'neutral'}>{MAIL_STATUS[status]?.label ?? status}</StatusBadge>;

export function SentMailView({ mail, canStop, onBack, onStopped }: { mail: SentMail; canStop: boolean; onBack: () => void; onStopped: () => void }) {
  const [reason, setReason] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <Button variant="ghost" onClick={onBack}>← All emails</Button>
      <Panel title={mail.subject} actions={badge(mail.status)}>
        <p className="text-xs text-muted-foreground">{CATEGORY[mail.category]} · {lagosTime(mail.starts_at)}{mail.by ? ` · by ${mail.by}` : ''}</p>
        <div className="rich mt-3 break-words text-sm text-foreground" dangerouslySetInnerHTML={{ __html: renderRich(mail.body, { mode: 'web', siteUrl: 'https://www.askalert.com', imageUrl: contentUrl }) }} />
      </Panel>
      <Panel title="People">
        {mail.people.length === 0 ? <EmptyState title="Nobody in the list yet" description="" /> : (
          <ul className="divide-y divide-border/60">{mail.people.map((p) => (
            <li key={p.user_id} className="flex items-start justify-between gap-2 py-2 text-sm">
              <span className="min-w-0"><Link href={`/users/detail/?id=${p.user_id}`} className="break-words font-semibold text-foreground underline-offset-2 hover:underline">{p.name}</Link><span className="block break-words text-xs text-muted-foreground">{[p.code, p.email, mailReason(p.reason), p.at ? lagosTime(p.at) : null].filter(Boolean).join(' · ')}</span></span>
              {badge(p.status)}
            </li>
          ))}</ul>
        )}
        {mail.people.length >= 200 ? <p className="text-xs text-muted-foreground">The first 200, with problems on top.</p> : null}
      </Panel>
      {canStop && ['scheduled', 'sending'].includes(mail.status) ? (
        <Panel title="Stop this email" description="What has gone cannot be taken back.">
          <div className="space-y-2">
            <Input label="Why?" hint="At least 5 characters." value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} />
            {said ? <Notice tone="danger">{said}</Notice> : null}
            <Button variant="secondary" disabled={reason.trim().length < 5} onClick={async () => { const reply = await askMail(adminBrowserClient(), 'admin_mail_cancel', { p_id: mail.id, p_reason: reason.trim() }, z.unknown()); if ('problem' in reply) setSaid(reply.problem); else onStopped(); }}>Stop</Button>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}

function MailSettings({ data, onSaved }: { data: NonNullable<MailHome['settings']>; onSaved: () => void }) {
  const [cap, setCap] = useState(String(data.daily_cap));
  const [hour, setHour] = useState(String(data.staff_hour));
  const [address, setAddress] = useState(data.address);
  const [reason, setReason] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  return (
    <Panel title="Settings">
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Emails a day from this page" inputMode="numeric" value={cap} hint="Resend’s free plan sends 100 a day for everything: sign-in codes and receipts too." onChange={(event) => setCap(event.target.value)} />
          <Input label="Emails an hour for each staff member" inputMode="numeric" value={hour} onChange={(event) => setHour(event.target.value)} />
        </div>
        <Input label="Company address in the footer" value={address} maxLength={160} onChange={(event) => setAddress(event.target.value)} />
        <Input label="Why?" hint="At least 5 characters." value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} />
        {said ? <Notice tone="danger">{said}</Notice> : null}
        <Button variant="secondary" disabled={reason.trim().length < 5 || !/^\d{1,5}$/.test(cap) || !/^\d{1,3}$/.test(hour)} onClick={async () => { const reply = await askMail(adminBrowserClient(), 'admin_save_mail_settings', { p_daily_cap: Number(cap), p_staff_hour: Number(hour), p_address: address.trim(), p_reason: reason.trim() }, z.unknown()); setSaid('problem' in reply ? reply.problem : null); if ('data' in reply) { setReason(''); onSaved(); } }}>Save</Button>
      </div>
    </Panel>
  );
}

export function MailView({ data }: { data?: MailHome }) {
  const [home, setHome] = useState<MailHome | null | undefined>(data);
  const [writing, setWriting] = useState<Person[] | null>(null);
  const [open, setOpen] = useState<SentMail | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const load = useCallback(async () => {
    const reply = await askMail(adminBrowserClient(), 'admin_mail_home', {}, homeSchema);
    setHome('data' in reply ? reply.data : null);
  }, []);
  const show = useCallback(async (id: string) => {
    const reply = await askMail(adminBrowserClient(), 'admin_mail_open', { p_id: id }, mailSchema);
    if ('data' in reply) setOpen(reply.data); else setSaid(reply.problem);
  }, []);
  useEffect(() => {
    if (!data) void load();
    const q = new URLSearchParams(window.location.search);
    const [to, id] = [q.get('to'), q.get('id')];
    if (to) void findPerson(to).then(setWriting);
    else if (id) void show(id);
  }, [data, load, show]);
  if (home === undefined) return <LoadingRows rows={5} />;
  if (home === null) return <ErrorState message="Mail did not load." onRetry={() => void load()} />;
  if (open) return <SentMailView mail={open} canStop={home.can_write} onBack={() => setOpen(null)} onStopped={() => { setOpen(null); void load(); }} />;
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Growth" title="Mail" description="Write to one person, a few people, or an audience. Replies go to the support mailbox." actions={home.can_write && !writing ? <Button onClick={() => setWriting([])}>New email</Button> : undefined} />
      {!home.on ? <Notice tone="info">Admin mail is switched off, so nothing can be sent. A super admin can turn it on under Settings, Features.</Notice> : null}
      {home.settings ? <p className="text-sm text-muted-foreground">{home.sent_today} of {home.settings.daily_cap} sent today{home.queued > 0 ? ` · ${home.queued} waiting` : ''}.</p> : null}
      {writing ? <MailComposer home={home} startPeople={writing} onDone={() => { setWriting(null); void load(); }} /> : null}
      {said ? <Notice tone="danger">{said}</Notice> : null}
      <Panel title="Sent and scheduled">
        {home.rows.length === 0 ? <EmptyState title="No emails yet" description="" /> : (
          <ul className="space-y-2">{home.rows.map((row) => (
            <li key={row.id}><button type="button" onClick={() => void show(row.id)} className="flex min-h-11 w-full items-start justify-between gap-2 rounded-2xl border border-border/60 p-3 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
              <span className="min-w-0"><b className="block break-words text-foreground">{row.subject}</b><span className="block break-words text-xs text-muted-foreground">{[CATEGORY[row.category], WHO[row.who as Who] ?? row.who, lagosTime(row.starts_at), row.by ? `by ${row.by}` : null].filter(Boolean).join(' · ')}</span>
                <span className="block text-xs text-foreground">{Object.entries(row.counts).map(([status, count]) => `${MAIL_STATUS[status]?.label ?? status} ${count}`).join(' · ')}</span></span>
              {badge(row.status)}
            </button></li>
          ))}</ul>
        )}
      </Panel>
      {home.can_offer && home.templates.length > 0 ? (
        <Panel title="Templates"><ul className="divide-y divide-border/60">{home.templates.map((t) => (
          <li key={t.id} className="flex items-center justify-between gap-2 text-sm"><span className="min-w-0 break-words text-foreground">{t.name}<span className="block text-xs text-muted-foreground">{CATEGORY[t.category]}</span></span>
            <Button variant="ghost" onClick={async () => { const reply = await askMail(adminBrowserClient(), 'admin_mail_template', { p_id: t.id, p: null }, z.unknown()); setSaid('problem' in reply ? reply.problem : null); void load(); }}>Delete</Button></li>
        ))}</ul></Panel>
      ) : null}
      {home.super && home.settings ? <MailSettings data={home.settings} onSaved={() => void load()} /> : null}
    </div>
  );
}
