'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { lagosTime } from '../lib/audience';
import { CATEGORY, MAIL_STATUS, askMail, historySchema, mailReason, type MailHistory } from '../lib/mail';
import { adminBrowserClient } from '../lib/supabase-browser';
import { Panel, StatusBadge } from './admin-ui';

/** Emails from staff to this person, on their page. */
export function MailPerson({ userId, data }: { userId: string; data?: MailHistory }) {
  const [view, setView] = useState<MailHistory | null>(data ?? null);
  useEffect(() => { if (!data) void askMail(adminBrowserClient(), 'admin_mail_history', { p_user: userId }, historySchema).then((r) => setView('data' in r ? r.data : null)); }, [data, userId]);
  if (!view || (!view.on && view.rows.length === 0)) return null;
  return (
    <Panel title="Emails from staff" actions={view.on && view.can_write ? <Link href={`/mail/?to=${userId}`} className="inline-flex min-h-11 items-center rounded-full bg-orange-500 px-4 text-sm font-bold text-navy-900">Email this person</Link> : undefined}>
      {view.rows.length === 0 ? <p className="text-sm text-muted-foreground">None yet.</p> : (
        <ul className="divide-y divide-border/60">{view.rows.map((row) => (
          <li key={row.id} className="flex items-start justify-between gap-2 py-2 text-sm"><Link href={`/mail/?id=${row.id}`} className="min-w-0 text-foreground"><b className="block break-words">{row.subject}</b><span className="block break-words text-xs text-muted-foreground">{[CATEGORY[row.category], lagosTime(row.at), row.by ? `by ${row.by}` : null, mailReason(row.reason)].filter(Boolean).join(' · ')}</span></Link>
            <StatusBadge tone={MAIL_STATUS[row.status]?.tone ?? 'neutral'}>{MAIL_STATUS[row.status]?.label ?? row.status}</StatusBadge></li>
        ))}</ul>
      )}
    </Panel>
  );
}
