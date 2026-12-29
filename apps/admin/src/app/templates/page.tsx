'use client';

import { Gate } from '../../components/gate';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Button, Input, cn } from '@askalert/ui';
import type { WindowOverride } from '@askalert/channels';
import {
  formatKoboNgn,
  isVendorCopy,
  loadTemplateHealthSummary,
  loadVendorCopySwitches,
  loadWhatsAppProcessHealth,
  loadWhatsAppTemplates,
  renderTemplatePreview,
  sendTemplateTest,
  setTemplateStatus,
  setVendorCopyApproved,
  syncWhatsAppTemplatesNow,
  vendorCopyEffective,
  vendorCopyOriginalName,
  type AdminTemplateHealth,
  type AdminTemplateRow,
  type ProcessHealthSnapshot,
  type TemplateTestSendResult,
  type VendorCopySwitch,
} from '../../lib/whatsapp-templates-admin';
import { useAdminStore } from '../../lib/admin-store';
import { canManageSettings } from '../../lib/roles';

const STATUS_CLASS: Record<string, string> = {
  approved: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
  submitted: 'bg-amber-500/15 text-amber-900 dark:text-amber-300',
  draft: 'bg-surface-subtle text-muted-foreground',
  rejected: 'bg-red-500/15 text-red-700 dark:text-red-300',
  paused: 'bg-amber-500/15 text-amber-900 dark:text-amber-300',
  disabled: 'bg-red-500/10 text-red-700 dark:text-red-300',
};

const QUALITY_CLASS: Record<string, string> = {
  GREEN: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
  YELLOW: 'bg-amber-500/15 text-amber-900 dark:text-amber-300',
  RED: 'bg-red-500/15 text-red-700 dark:text-red-300',
  UNKNOWN: 'bg-surface-subtle text-muted-foreground',
};

export default function WhatsAppTemplatesPage() {
  const { role } = useAdminStore();
  const canSwitch = canManageSettings(role);
  const [switches, setSwitches] = useState<Record<string, VendorCopySwitch>>({});
  const [testButtonValue, setTestButtonValue] = useState('');
  const [rows, setRows] = useState<AdminTemplateRow[]>([]);
  const [healthSummary, setHealthSummary] = useState<AdminTemplateHealth | null>(null);
  const [processHealth, setProcessHealth] = useState<ProcessHealthSnapshot | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [unregistered, setUnregistered] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [filter, setFilter] = useState<'all' | 'needs_attention' | 'approved'>('all');

  // Test-send state
  const [testTemplateName, setTestTemplateName] = useState<string>('');
  const [testPhone, setTestPhone] = useState<string>('');
  const [testWindow, setTestWindow] = useState<WindowOverride>('outside_24h');
  const [testMarketingOptIn, setTestMarketingOptIn] = useState(false);
  const [testVars, setTestVars] = useState<Record<string, string>>({});
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState<TemplateTestSendResult | null>(null);

  const refresh = useCallback(async () => {
    const [templates, summary, health, copySwitches] = await Promise.all([
      loadWhatsAppTemplates(),
      loadTemplateHealthSummary(),
      loadWhatsAppProcessHealth(),
      loadVendorCopySwitches(),
    ]);
    setRows(templates);
    setSwitches(Object.fromEntries(copySwitches.map((item) => [item.name, item])));
    setHealthSummary(summary);
    setProcessHealth(health);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const counts = useMemo(() => {
    const approved = rows.filter((row) => row.status === 'approved').length;
    const submitted = rows.filter((row) => row.status === 'submitted').length;
    const draft = rows.filter((row) => row.status === 'draft').length;
    const rejected = rows.filter((row) => row.status === 'rejected').length;
    const disabled = rows.filter((row) =>
      ['disabled', 'paused'].includes(row.status),
    ).length;
    const totalSends = rows.reduce((sum, r) => sum + r.sendCount, 0);
    const totalFailures = rows.reduce((sum, r) => sum + r.failureCount, 0);
    return {
      approved: healthSummary?.approved ?? approved,
      rejected: healthSummary?.rejected ?? rejected,
      submitted,
      draft,
      pendingOrDraft: healthSummary?.pending_or_draft ?? submitted + draft,
      disabled: healthSummary?.disabled_or_paused ?? disabled,
      total: healthSummary?.total ?? rows.length,
      unused: healthSummary?.unused_templates ?? rows.filter((r) => r.sendCount === 0).map((r) => r.name),
      totalSends,
      totalFailures,
    };
  }, [rows, healthSummary]);

  const visible = useMemo(() => {
    if (filter === 'approved') return rows.filter((row) => row.status === 'approved');
    if (filter === 'needs_attention') {
      return rows.filter((row) =>
        ['submitted', 'draft', 'rejected', 'disabled', 'paused'].includes(row.status),
      );
    }
    return rows;
  }, [rows, filter]);

  const selectedTestTemplate = useMemo(
    () => rows.find((r) => r.name === testTemplateName) ?? null,
    [rows, testTemplateName],
  );

  const renderedPreview = useMemo(() => {
    if (!selectedTestTemplate) return '';
    return renderTemplatePreview(selectedTestTemplate.body, testVars);
  }, [selectedTestTemplate, testVars]);

  function openTestSend(row: AdminTemplateRow) {
    setTestTemplateName(row.name);
    const initial: Record<string, string> = {};
    for (const v of row.variableNames) {
      initial[v] = row.exampleValues[v] ?? '';
    }
    setTestVars(initial);
    setTestMarketingOptIn(false);
    setTestResult(null);
    // A booking-id-shaped value for the dynamic button (a made-up UUID, not a real booking).
    setTestButtonValue(row.hasDynamicButton ? crypto.randomUUID() : '');
  }

  async function onSyncNow() {
    setSyncing(true);
    setMessage(null);
    const result = await syncWhatsAppTemplatesNow();
    setSyncing(false);
    if (result.ok) setUnregistered(result.unregistered ?? []);
    setMessage(
      result.ok
        ? `Synced ${result.updated ?? 0} templates from Meta.${result.complete === false ? ' Meta has more pages than were read; run Sync now again.' : ''}`
        : `Sync failed: ${result.error ?? 'unknown_error'}`,
    );
    await refresh();
  }

  async function onDisable(row: AdminTemplateRow) {
    setBusy(true);
    const result = await setTemplateStatus(row.id, 'disabled');
    setBusy(false);
    setMessage(result.ok ? `Disabled ${row.name}` : result.error ?? 'Failed');
    await refresh();
  }

  async function onToggleVendorCopy(row: AdminTemplateRow, next: boolean) {
    setBusy(true);
    const result = await setVendorCopyApproved(row.name, next);
    setBusy(false);
    setMessage(result.ok ? `${row.name}: Use for vendors is now ${next ? 'on' : 'off'}.` : `Could not change the switch: ${result.error ?? 'failed'}`);
    await refresh();
  }

  async function onEnableDraft(row: AdminTemplateRow) {
    setBusy(true);
    const result = await setTemplateStatus(row.id, 'draft');
    setBusy(false);
    setMessage(result.ok ? `Set ${row.name} to draft` : result.error ?? 'Failed');
    await refresh();
  }

  async function onRunTestSend() {
    if (!selectedTestTemplate) return;
    setTestBusy(true);
    setTestResult(null);
    const result = await sendTemplateTest({
      templateName: selectedTestTemplate.name,
      toPhoneE164: testPhone.trim(),
      variables: testVars,
      windowOverride: testWindow,
      marketingOptIn: testMarketingOptIn,
      ...(selectedTestTemplate.hasDynamicButton ? { buttonValue: testButtonValue.trim() } : {}),
    });
    setTestBusy(false);
    setTestResult(result);
    if (result.ok) {
      await refresh();
    }
  }

  const qualityRating = processHealth?.phoneHealth.qualityRating ?? 'UNKNOWN';
  const messagingTier = processHealth?.phoneHealth.messagingLimitTier ?? 'UNKNOWN';

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header className="relative overflow-hidden rounded-[1.75rem] border border-border/60 bg-[radial-gradient(90%_120%_at_0%_0%,_color-mix(in_srgb,var(--orange-500)_18%,transparent),_transparent_55%),radial-gradient(70%_90%_at_100%_0%,_color-mix(in_srgb,var(--navy-700)_14%,transparent),_transparent_50%),var(--card)] p-6 sm:p-8">
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-orange-text">
              Channels · Prompt 54 &amp; 79
            </p>
            <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
              WA templates
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
              AskAlert registry for Utility and Marketing templates. Create them in WhatsApp
              Manager, sync approval status, and test-send inside or outside the 24-hour window.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              className="min-h-11 bg-orange-500 font-bold text-navy-950 hover:bg-orange-400"
              disabled={syncing}
              onClick={() => void onSyncNow()}
            >
              {syncing ? 'Syncing…' : 'Sync now'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="min-h-11"
              onClick={() => void refresh()}
            >
              Refresh
            </Button>
            <Link
              href="/rollout"
              className="inline-flex min-h-11 items-center rounded-2xl border border-border bg-card px-4 text-sm font-bold text-foreground transition hover:bg-surface-subtle"
            >
              Rollout status
            </Link>
          </div>
        </div>

        <div className="relative mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Total" value={String(counts.total)} />
          <Stat label="Approved" value={String(counts.approved)} />
          <Stat label="Rejected" value={String(counts.rejected)} />
          <Stat label="Pending / disabled" value={String(counts.pendingOrDraft + counts.disabled)} />
        </div>
      </header>

      {message ? (
        <p className="rounded-2xl border border-orange-500/25 bg-orange-500/10 px-4 py-3 text-sm font-medium text-navy-950 dark:text-surface">
          {message}
        </p>
      ) : null}

      {unregistered ? (
        <section aria-label="In Meta but not in the registry" className="rounded-[1.5rem] border border-border/70 bg-card p-5 sm:p-6">
          <h2 className="text-base font-extrabold text-foreground">In Meta but not in the registry</h2>
          <p className="text-xs text-muted-foreground">Names only, from the last Sync now. AskAlert cannot send these until a registry row exists.</p>
          {unregistered.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">None. Every template Meta returned has a registry row.</p>
          ) : (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {unregistered.map((name) => (
                <span key={name} className="rounded-xl border border-border/70 bg-surface-subtle px-2.5 py-1 text-xs font-medium text-foreground">{name}</span>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {/* Template health panel (Prompt 79) */}
      <section
        aria-label="Template health panel"
        className="rounded-[1.5rem] border border-border/70 bg-card p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-foreground">Template health</h2>
            <p className="text-xs text-muted-foreground">
              Meta phone quality, messaging limit tier, sends/failures, and unused templates.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'rounded-full px-3 py-1 text-xs font-extrabold uppercase tracking-wide',
                QUALITY_CLASS[qualityRating] ?? QUALITY_CLASS.UNKNOWN,
              )}
            >
              Quality: {qualityRating}
            </span>
            <span className="rounded-full bg-surface-subtle px-3 py-1 text-xs font-extrabold uppercase tracking-wide text-foreground">
              Tier: {messagingTier}
            </span>
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Sends (total)" value={String(counts.totalSends)} />
          <Stat label="Failures (total)" value={String(counts.totalFailures)} />
          <Stat label="Unused templates" value={String(counts.unused.length)} />
          <Stat
            label="Mode / allowlist"
            value={
              processHealth
                ? `${processHealth.rollout.replyMode} (${processHealth.rollout.allowlistCount})`
                : 'Unavailable'
            }
          />
        </div>

        {counts.unused.length > 0 ? (
          <div className="mt-4">
            <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
              Never used ({counts.unused.length})
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {counts.unused.map((name) => (
                <span
                  key={name}
                  className="rounded-xl border border-border/70 bg-surface-subtle px-2.5 py-1 text-xs font-medium text-muted-foreground"
                >
                  {name}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {/* Test-send panel (Prompt 79) */}
      {selectedTestTemplate ? (
        <section
          aria-label="Template test-send"
          className="rounded-[1.5rem] border border-orange-500/40 bg-card p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-orange-text">
                Test-send staging tool
              </p>
              <h2 className="mt-1 text-lg font-extrabold text-foreground">
                {selectedTestTemplate.name}
              </h2>
              <p className="text-xs text-muted-foreground">
                {selectedTestTemplate.category} · {selectedTestTemplate.audience} · status:{' '}
                {selectedTestTemplate.status}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              className="min-h-11"
              onClick={() => {
                setTestTemplateName('');
                setTestResult(null);
              }}
            >
              Close
            </Button>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <Input
                label="Allowlisted recipient phone (E.164)"
                placeholder="+2348012345678"
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
              />

              <div>
                <p className="text-xs font-bold text-foreground">
                  24-hour customer-care window override
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {(
                    [
                      ['inside_24h', 'Inside 24h window (free-form)'],
                      ['outside_24h', 'Outside 24h window (template)'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTestWindow(val)}
                      className={cn(
                        'min-h-11 rounded-2xl px-3.5 text-xs font-bold transition',
                        testWindow === val
                          ? 'bg-navy-950 text-orange-400'
                          : 'border border-border bg-surface-subtle text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {selectedTestTemplate.category === 'MARKETING' ? (
                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border border-border/70 px-3 text-xs font-semibold text-foreground">
                  <input
                    type="checkbox"
                    checked={testMarketingOptIn}
                    onChange={(e) => setTestMarketingOptIn(e.target.checked)}
                    className="size-4 accent-orange-500"
                  />
                  Simulate recipient marketing opt-in
                </label>
              ) : null}

              {selectedTestTemplate.variableNames.length > 0 ? (
                <div className="space-y-2">
                  <p className="text-xs font-bold text-foreground">Template variables</p>
                  {selectedTestTemplate.variableNames.map((varName) => (
                    <Input
                      key={varName}
                      label={`{{${varName}}}`}
                      value={testVars[varName] ?? ''}
                      onChange={(e) =>
                        setTestVars((prev) => ({ ...prev, [varName]: e.target.value }))
                      }
                    />
                  ))}
                </div>
              ) : null}

              {selectedTestTemplate.hasDynamicButton ? (
                <Input
                  label="Booking id for the button ({{1}})"
                  value={testButtonValue}
                  onChange={(e) => setTestButtonValue(e.target.value)}
                />
              ) : null}

              <Button
                type="button"
                className="min-h-11 w-full bg-orange-500 font-bold text-navy-950 hover:bg-orange-400"
                disabled={testBusy || testPhone.trim().length < 10}
                onClick={() => void onRunTestSend()}
              >
                {testBusy ? 'Sending test…' : 'Send test message'}
              </Button>
            </div>

            <div className="space-y-3">
              <div className="rounded-2xl border border-border/70 bg-surface-subtle p-4">
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                  Rendered preview
                </p>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                  {renderedPreview}
                </p>
              </div>

              {testResult ? (
                <div
                  className={cn(
                    'rounded-2xl border p-4 text-xs',
                    testResult.ok
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-foreground'
                      : 'border-red-500/30 bg-red-500/10 text-foreground',
                  )}
                >
                  <p className="font-extrabold uppercase tracking-wide">
                    {testResult.ok ? 'Send result: OK' : 'Send result: Blocked / Failed'}
                  </p>
                  <dl className="mt-2 grid grid-cols-2 gap-2">
                    <div>
                      <dt className="text-muted-foreground">Delivery status</dt>
                      <dd className="font-semibold">{testResult.deliveryStatus}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Mode</dt>
                      <dd className="font-semibold">{testResult.mode ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Recorded cost</dt>
                      <dd className="font-semibold">
                        {formatKoboNgn(testResult.estimatedCostMinor)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">WAMID</dt>
                      <dd className="truncate font-mono text-[11px]">
                        {testResult.providerWamid ?? '—'}
                      </dd>
                    </div>
                  </dl>
                  {testResult.error ? (
                    <p className="mt-2 font-semibold text-red-700 dark:text-red-300">
                      Error: {testResult.error}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </section>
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
                {isVendorCopy(row.name) ? (
                  <p className="mb-1 text-[10px] font-extrabold uppercase tracking-wide text-orange-text">
                    Vendor copy of {vendorCopyOriginalName(row.name)}
                  </p>
                ) : null}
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
              <p className="mt-3 rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300">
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
                  Sends / fail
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

            {isVendorCopy(row.name) ? (
              <Gate rpc="set_wa_vendor_template_approved"><VendorCopyControl
                row={row}
                state={switches[row.name]}
                canSwitch={canSwitch}
                busy={busy}
                onToggle={(next) => void onToggleVendorCopy(row, next)}
              /></Gate>
            ) : null}

            <div className="mt-4 grid grid-cols-2 gap-2">
              <Button
                type="button"
                className="min-h-11 bg-orange-500 font-bold text-navy-950 hover:bg-orange-400"
                onClick={() => openTestSend(row)}
              >
                Test send
              </Button>
              {isVendorCopy(row.name) ? (
                <p className="flex items-center text-[11px] leading-snug text-muted-foreground">
                  Use the switch above to stop this copy. Disable is not offered here: the next Sync now would undo it.
                </p>
              ) : row.status !== 'disabled' ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => void onDisable(row)}
                >
                  Disable
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11"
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

function VendorCopyControl({
  row,
  state,
  canSwitch,
  busy,
  onToggle,
}: {
  row: AdminTemplateRow;
  state: VendorCopySwitch | undefined;
  canSwitch: boolean;
  busy: boolean;
  onToggle: (next: boolean) => void;
}) {
  const enabled = state?.enabled === true;
  const effective = vendorCopyEffective(row.status, enabled);
  return (
    <div className="mt-4 space-y-2 rounded-2xl border border-border/70 bg-surface-subtle p-3">
      <label className="flex min-h-11 items-center justify-between gap-3 text-sm font-bold text-foreground">
        <span>Use for vendors</span>
        <input
          type="checkbox"
          role="switch"
          aria-label={`Use ${row.name} for vendors`}
          checked={enabled}
          disabled={!canSwitch || busy}
          onChange={(e) => onToggle(e.target.checked)}
          className="size-5 accent-orange-500"
        />
      </label>
      <p className="text-[11px] leading-snug text-muted-foreground">
        A vendor gets this copy only when Meta shows it approved AND this switch is on. Otherwise, more than 24 hours after they last wrote, they get the message in the app only.
        {canSwitch ? '' : ' Only a super admin can change the switch.'}
      </p>
      <p className={cn('text-xs font-extrabold', effective.used ? 'text-emerald-800 dark:text-emerald-300' : 'text-foreground')}>
        {effective.headline}
      </p>
      <p className="text-[11px] leading-snug text-muted-foreground">{effective.reason}</p>
      <p className="text-[11px] text-muted-foreground">
        {state?.changedAt ? `Last changed by ${state.changedBy ?? 'an admin'} on ${formatStamp(state.changedAt)}` : 'Never changed (off by default)'}
      </p>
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
