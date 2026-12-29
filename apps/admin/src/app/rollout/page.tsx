'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, cn } from '@askalert/ui';
import { WhatsAppWindowPanel } from '../../components/whatsapp-window-panel';
import {
  loadTemplateHealthSummary,
  loadWhatsAppProcessHealth,
  ROLLOUT_CHECKLIST,
  type AdminTemplateHealth,
  type ProcessHealthSnapshot,
} from '../../lib/whatsapp-templates-admin';

const STORAGE_KEY = 'askalert_wa_rollout_checklist_v1';

const MODE_BADGE: Record<string, string> = {
  live: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
  allowlist: 'bg-amber-500/15 text-amber-900 dark:text-amber-300',
  shadow: 'bg-surface-subtle text-muted-foreground',
  off: 'bg-red-500/15 text-red-700 dark:text-red-300',
};

export default function WhatsAppRolloutPage() {
  const [health, setHealth] = useState<ProcessHealthSnapshot | null>(null);
  const [templates, setTemplates] = useState<AdminTemplateHealth | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        setChecked(JSON.parse(saved) as Record<string, boolean>);
      }
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    const [h, t] = await Promise.all([
      loadWhatsAppProcessHealth(),
      loadTemplateHealthSummary(),
    ]);
    setHealth(h);
    setTemplates(t);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function toggleItem(id: string) {
    setChecked((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }

  const completedCount = ROLLOUT_CHECKLIST.filter((item) => checked[item.id]).length;
  const replyMode = health?.rollout.replyMode ?? 'shadow';

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="relative overflow-hidden rounded-[1.75rem] border border-border/60 bg-[radial-gradient(90%_120%_at_0%_0%,_color-mix(in_srgb,var(--orange-500)_18%,transparent),_transparent_55%),radial-gradient(70%_90%_at_100%_0%,_color-mix(in_srgb,var(--navy-700)_14%,transparent),_transparent_50%),var(--card)] p-6 sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-orange-text">
              Read-only · Prompt 79
            </p>
            <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
              WhatsApp rollout
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Move from shadow to allowlist to live only when the desk, templates, and phone
              quality are clean. Mode changes happen via Supabase secrets (see RUNBOOK_WHATSAPP.md).
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              className="min-h-11"
              disabled={loading}
              onClick={() => void refresh()}
            >
              {loading ? 'Refreshing…' : 'Refresh'}
            </Button>
            <Link
              href="/templates"
              className="inline-flex min-h-11 items-center rounded-2xl border border-border bg-card px-4 text-sm font-bold text-foreground transition hover:bg-surface-subtle"
            >
              WA templates
            </Link>
          </div>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-border/50 bg-card/70 px-3.5 py-3">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
              Current mode
            </p>
            <p className="mt-1.5">
              <span
                className={cn(
                  'rounded-full px-2.5 py-1 text-xs font-extrabold uppercase tracking-wide',
                  MODE_BADGE[replyMode] ?? MODE_BADGE.shadow,
                )}
              >
                {replyMode}
              </span>
            </p>
          </div>
          <Stat
            label="Live sending"
            value={health?.rollout.liveEnabled ? 'Enabled' : 'Off (shadow)'}
          />
          <Stat
            label="Allowlist size"
            value={String(health?.rollout.allowlistCount ?? 0)}
          />
          <Stat
            label="Approved templates"
            value={templates ? `${templates.approved} / ${templates.total}` : '—'}
          />
        </div>
      </header>

      {/* Health snapshot */}
      <section className="rounded-[1.5rem] border border-border/70 bg-card p-5 sm:p-6">
        <h2 className="text-base font-extrabold text-foreground">Live health</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Read from process-jobs health endpoint and Meta Graph API.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Stat
            label="Quality rating"
            value={health?.phoneHealth.qualityRating ?? 'UNKNOWN'}
          />
          <Stat
            label="Messaging limit tier"
            value={health?.phoneHealth.messagingLimitTier ?? 'UNKNOWN'}
          />
          <Stat
            label="Last webhook"
            value={
              health?.ops.lastWebhookAt
                ? new Date(health.ops.lastWebhookAt).toLocaleString('en-NG')
                : 'None yet'
            }
          />
          <Stat label="Outbox sent (24h)" value={String(health?.ops.outboxSent24h ?? 0)} />
          <Stat label="Outbox failed (24h)" value={String(health?.ops.outboxFailed24h ?? 0)} />
          <Stat label="Dead letters" value={String(health?.ops.deadLetterCount ?? 0)} />
        </div>

        {health?.error ? (
          <p className="mt-3 rounded-xl bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-900 dark:text-amber-300">
            Health note: {health.error}
          </p>
        ) : null}
      </section>

      {/* Pre-launch checklist from RUNBOOK_WHATSAPP.md */}
      <section className="rounded-[1.5rem] border border-border/70 bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-foreground">
              Pre-launch checklist (RUNBOOK_WHATSAPP.md)
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Track operator verification locally before switching WHATSAPP_REPLY_MODE to live.
            </p>
          </div>
          <span className="rounded-full bg-surface-subtle px-3 py-1 text-xs font-extrabold text-foreground">
            {completedCount} / {ROLLOUT_CHECKLIST.length} checked
          </span>
        </div>

        <ul className="mt-4 space-y-2">
          {ROLLOUT_CHECKLIST.map((item) => {
            const isChecked = Boolean(checked[item.id]);
            return (
              <li key={item.id}>
                <label
                  className={cn(
                    'flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border px-4 py-2.5 text-sm transition',
                    isChecked
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-foreground'
                      : 'border-border/60 bg-surface-subtle/50 text-foreground hover:bg-surface-subtle',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => toggleItem(item.id)}
                    className="size-4 shrink-0 accent-orange-500"
                  />
                  <span className={cn(isChecked && 'line-through opacity-75')}>
                    {item.label}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </section>

      <WhatsAppWindowPanel />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border/50 bg-card/70 px-3.5 py-3">
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 text-sm font-extrabold text-foreground">{value}</p>
    </div>
  );
}
