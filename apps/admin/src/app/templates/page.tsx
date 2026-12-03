'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import {
  loadWhatsAppTemplates,
  setTemplateStatus,
  type AdminTemplateRow,
} from '../../lib/whatsapp-templates-admin';

const STATUS_CLASS: Record<string, string> = {
  approved: 'bg-emerald-500/15 text-emerald-800',
  submitted: 'bg-amber-500/15 text-amber-900',
  draft: 'bg-surface-subtle text-muted-foreground',
  rejected: 'bg-red-500/15 text-red-700',
  paused: 'bg-amber-500/15 text-amber-900',
  disabled: 'bg-red-500/10 text-red-700',
};

export default function WhatsAppTemplatesPage() {
  const [rows, setRows] = useState<AdminTemplateRow[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<'all' | 'needs_attention' | 'approved'>('all');

  const refresh = useCallback(async () => {
    setRows(await loadWhatsAppTemplates());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const counts = useMemo(() => {
    const approved = rows.filter((row) => row.status === 'approved').length;
    const submitted = rows.filter((row) => row.status === 'submitted').length;
    const draft = rows.filter((row) => row.status === 'draft').length;
    const blocked = rows.filter((row) =>
      ['rejected', 'disabled', 'paused'].includes(row.status),
    ).length;
    return { approved, submitted, draft, blocked, total: rows.length };
  }, [rows]);

  const visible = useMemo(() => {
    if (filter === 'approved') return rows.filter((row) => row.status === 'approved');
    if (filter === 'needs_attention') {
      return rows.filter((row) =>
        ['submitted', 'draft', 'rejected', 'disabled', 'paused'].includes(row.status),
      );
    }
    return rows;
  }, [rows, filter]);

  async function onDisable(row: AdminTemplateRow) {
    setBusy(true);
    const result = await setTemplateStatus(row.id, 'disabled');
    setBusy(false);
    setMessage(result.ok ? `Disabled ${row.name}` : result.error ?? 'Failed');
    await refresh();
  }

  async function onEnableDraft(row: AdminTemplateRow) {
    setBusy(true);
    const result = await setTemplateStatus(row.id, 'draft');
    setBusy(false);
    setMessage(result.ok ? `Set ${row.name} to draft` : result.error ?? 'Failed');
    await refresh();
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header className="relative overflow-hidden rounded-[1.75rem] border border-border/60 bg-[radial-gradient(90%_120%_at_0%_0%,_color-mix(in_srgb,var(--orange-500)_18%,transparent),_transparent_55%),radial-gradient(70%_90%_at_100%_0%,_color-mix(in_srgb,var(--navy-700)_14%,transparent),_transparent_50%),var(--card)] p-6 sm:p-8">
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-orange-text">
              Channels · Prompt 54
            </p>
            <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
              WA templates
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
              AskAlert registry for Utility templates. Create them in WhatsApp Manager, wait
              for Meta approval, then sync. Steps live in{' '}
              <span className="font-semibold text-foreground">WHATSAPP_TEMPLATES.md</span>.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            className="min-h-11"
            onClick={() => void refresh()}
          >
            Refresh
          </Button>
        </div>

        <div className="relative mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Total" value={String(counts.total)} />
          <Stat label="Approved" value={String(counts.approved)} />
          <Stat label="In review" value={String(counts.submitted)} />
          <Stat label="Draft / blocked" value={String(counts.draft + counts.blocked)} />
        </div>
      </header>

      {message ? (
        <p className="rounded-2xl border border-orange-500/25 bg-orange-500/10 px-4 py-3 text-sm font-medium text-navy-950 dark:text-surface">
          {message}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {(
          [
            ['all', 'All'],
            ['needs_attention', 'Needs attention'],
            ['approved', 'Approved'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={cn(
              'min-h-11 rounded-2xl px-4 text-sm font-bold transition',
              filter === id
                ? 'bg-navy-950 text-orange-400'
                : 'bg-card text-muted-foreground hover:bg-surface-subtle hover:text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {visible.map((row) => (
          <article
            key={row.id}
            className="flex flex-col rounded-[1.5rem] border border-border/70 bg-card p-5 shadow-[0_12px_32px_color-mix(in_srgb,var(--navy-950)_5%,transparent)]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-base font-extrabold text-foreground">{row.name}</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {row.languageCode} · {row.audience} · {row.category}
                </p>
              </div>
              <span
                className={cn(
                  'shrink-0 rounded-full px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide',
                  STATUS_CLASS[row.status] ?? STATUS_CLASS.draft,
                )}
              >
                {row.status}
              </span>
            </div>

            <p className="mt-4 line-clamp-4 flex-1 text-sm leading-relaxed text-muted-foreground">
              {row.body}
            </p>

            {row.rejectionReason ? (
              <p className="mt-3 rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-700">
                {row.rejectionReason}
              </p>
            ) : null}

            <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-border/60 pt-4 text-center">
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  Event
                </dt>
                <dd className="mt-1 truncate text-xs font-semibold text-foreground">
                  {row.notificationEvent ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  Sends
                </dt>
                <dd className="mt-1 text-xs font-semibold text-foreground">
                  {row.sendCount}/{row.failureCount}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  Lint
                </dt>
                <dd className="mt-1 text-xs font-semibold text-foreground">
                  {row.lintOk ? 'OK' : 'Warn'}
                </dd>
              </div>
            </dl>

            <p className="mt-3 text-[11px] text-muted-foreground">
              Synced {row.lastSyncedAt ? formatStamp(row.lastSyncedAt) : 'never'}
            </p>

            <div className="mt-4">
              {row.status !== 'disabled' ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11 w-full"
                  disabled={busy}
                  onClick={() => void onDisable(row)}
                >
                  Disable
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11 w-full"
                  disabled={busy}
                  onClick={() => void onEnableDraft(row)}
                >
                  Move to draft
                </Button>
              )}
            </div>
          </article>
        ))}
      </div>

      {visible.length === 0 ? (
        <p className="rounded-[1.5rem] border border-dashed border-border px-6 py-12 text-center text-sm text-muted-foreground">
          No templates in this filter. Apply migration `20260341000001` if the list is empty.
        </p>
      ) : null}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border/50 bg-card/70 px-3.5 py-3 backdrop-blur-sm">
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 text-sm font-extrabold text-foreground">{value}</p>
    </div>
  );
}

function formatStamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 19);
  return date.toLocaleString('en-NG', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
