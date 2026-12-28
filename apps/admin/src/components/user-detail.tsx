'use client';

import { RecordCode } from './record-code';
import { Gate } from './gate';
import { PaymentsList } from './payments/payment-links';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { useAdminStore } from '../lib/admin-store';
import { useOpsStore } from '../lib/ops-store';
import { canSuspendUsers } from '../lib/roles';
import { adminBrowserClient } from '../lib/supabase-browser';
import { statusLabel } from '../lib/status-tone';
import { WalletLedgerList } from './wallet-ledger';
import { ConfirmDialog, DetailLayout, EmptyState, KeyFacts, Notice, PageHeader, Panel, StatusBadge, Timeline } from './admin-ui';

type PhoneHistoryItem = {
  id: string;
  last4: string;
  method: string;
  verified_at: string;
  last_confirmed_at: string;
  released_at: string | null;
  release_reason: string | null;
};

type UserPhoneInfo = {
  active: {
    id: string;
    last4: string;
    method: string;
    verified_at: string;
    last_confirmed_at: string;
  } | null;
  history: PhoneHistoryItem[];
};

type PlanState = {
  userId: string;
  mode: string;
  planId: string;
  planSlug: string;
  planName: string;
  status: string;
  startsAt: string;
  endsAt: string;
  limits: Record<string, unknown>;
  usage: Record<string, number>;
  walletBalanceMinor: number;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const BUYER_METERS: Array<{ key: string; label: string }> = [
  { key: 'request', label: 'Requests' },
  { key: 'relay_message', label: 'Relayed messages' },
  { key: 'assist_suggestion', label: 'Assist suggestions' },
  { key: 'autopilot', label: 'Autopilot sessions' },
  { key: 'whatsapp_free_asks', label: 'WhatsApp free asks' },
  { key: 'ai_call', label: 'AI calls' },
  { key: 'stt', label: 'Speech-to-text minutes' },
];

const VENDOR_METERS: Array<{ key: string; label: string }> = [
  { key: 'lead_alert', label: 'Lead alerts' },
  { key: 'chat_message', label: 'Chat messages' },
  { key: 'assist_suggestion', label: 'Assist suggestions' },
  { key: 'autopilot', label: 'Autopilot sessions' },
  { key: 'ai_call', label: 'AI calls' },
  { key: 'stt', label: 'Speech-to-text minutes' },
];

const USAGE_METER_KEYS: Record<string, keyof PlanState['usage']> = {
  request: 'requests',
  relay_message: 'relayedMessages',
  assist_suggestion: 'aiSuggestions',
  autopilot: 'autopilot',
  whatsapp_free_asks: 'whatsappFreeAsks',
  lead_alert: 'leadAlerts',
  chat_message: 'chatMessages',
  ai_call: 'aiCalls',
  stt: 'sttMinutes',
};

function formatMinor(minor: number): string {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(minor / 100);
}

function PlanCard({ plan, label }: { plan: PlanState; label: string }) {
  const ends = new Date(plan.endsAt);
  const daysLeft = Math.max(0, Math.ceil((ends.getTime() - Date.now()) / 86400_000));
  const isFree = plan.planSlug.endsWith('_free');

  return (
    <div className="flex flex-wrap items-start justify-between gap-2 text-sm">
      <div>
        <p className="font-extrabold text-foreground">
          {label} · <span className="font-semibold text-muted-foreground">{plan.planName}</span>
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {plan.status === 'active' && !isFree
            ? `Expires ${ends.toLocaleDateString('en-NG')} (${daysLeft}d)`
            : plan.status === 'active'
              ? 'No expiry (free)'
              : plan.status}
          {' · '}
          Wallet: {formatMinor(plan.walletBalanceMinor)}
        </p>
      </div>
      <StatusBadge status={plan.status} />
    </div>
  );
}

function UsageMeters({
  plan,
  meters,
}: {
  plan: PlanState;
  meters: Array<{ key: string; label: string }>;
}) {
  const limits = plan.limits as Record<string, number | boolean>;
  const rows = meters.map((m) => {
    const usageKey = USAGE_METER_KEYS[m.key];
    const used = usageKey ? (plan.usage[usageKey] ?? 0) : 0;
    const limitKey =
      m.key === 'request'
        ? 'requestsPerMonth'
        : m.key === 'relay_message'
          ? 'relayedMessages'
          : m.key === 'assist_suggestion'
            ? 'aiSuggestions'
            : m.key === 'lead_alert'
              ? 'leadAlertsPerMonth'
              : m.key === 'chat_message'
                ? 'chatMessages'
                : null;
    const limit = limitKey != null ? (limits[limitKey] as number | undefined) : undefined;
    return { key: m.key, label: m.label, used, limit };
  });

  return (
    <ul className="mt-3 space-y-2.5 text-xs">
      {rows.map((row) => {
        const pct = row.limit ? Math.min(100, Math.round((row.used / row.limit) * 100)) : null;
        return (
          <li key={row.key}>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">{row.label}</span>
              <span className="font-semibold tabular-nums text-foreground">
                {row.used}
                {row.limit != null ? ` / ${row.limit}` : ''}
              </span>
            </div>
            {pct !== null ? (
              <div
                role="progressbar"
                aria-label={row.label}
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                className="mt-1 h-1.5 overflow-hidden rounded-full bg-card-muted"
              >
                <div className={pct >= 100 ? 'h-full bg-danger' : 'h-full bg-orange-500'} style={{ width: `${pct}%` }} />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

// vendor_state: 'none' | 'draft' | 'pending_review' | 'active' | 'rejected' | 'suspended'
type VendorState = 'none' | 'draft' | 'pending_review' | 'active' | 'rejected' | 'suspended';

const VENDOR_STATE_LABEL: Record<VendorState, string> = {
  none: 'No vendor profile',
  draft: 'Draft — application not submitted',
  pending_review: 'Pending review',
  active: 'Active vendor',
  rejected: 'Application rejected',
  suspended: 'Account suspended',
};

export function UserDetailPage({ userId }: { userId: string }) {
  const id = userId;
  const { users, setUserRoleStatus } = useOpsStore();
  const { role } = useAdminStore();
  const user = users.find((item) => item.userId === id);

  const [vendorState, setVendorState] = useState<VendorState | null>(
    (user?.vendorState ?? null) as VendorState | null,
  );
  const hasActiveVendor = vendorState === 'active';
  const hasVendorProfile = vendorState !== null && vendorState !== 'none';

  const [targetRole, setTargetRole] = useState('buyer');
  const [roleStatus, setRoleStatus] = useState('suspended');
  const [roleReason, setRoleReason] = useState('');
  const [roleNotice, setRoleNotice] = useState<string | null>(null);

  const [phoneInfo, setPhoneInfo] = useState<UserPhoneInfo | null>(null);
  const [releaseReason, setReleaseReason] = useState('');
  const [releaseNotice, setReleaseNotice] = useState<string | null>(null);
  const [releaseBusy, setReleaseBusy] = useState(false);

  const [buyerPlan, setBuyerPlan] = useState<PlanState | null>(null);
  const [vendorPlan, setVendorPlan] = useState<PlanState | null>(null);
  const [planLoadError, setPlanLoadError] = useState<string | null>(null);

  // Plan grant/revoke — only offer vendor mode if the vendor profile is active.
  const availableModes = hasActiveVendor ? (['buyer', 'vendor'] as const) : (['buyer'] as const);
  const [planMode, setPlanMode] = useState<'buyer' | 'vendor'>('buyer');
  const [grantSlug, setGrantSlug] = useState('buyer_starter');
  const [grantDays, setGrantDays] = useState('30');
  const [grantReason, setGrantReason] = useState('');
  const [planNotice, setPlanNotice] = useState<string | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [planNotifId, setPlanNotifId] = useState<string | null>(null);

  // Usage reset
  const [resetMode, setResetMode] = useState<'buyer' | 'vendor'>('buyer');
  const [resetMeters, setResetMeters] = useState<string[]>([]);
  const [resetReason, setResetReason] = useState('');
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotifId, setResetNotifId] = useState<string | null>(null);
  const [skipNotify, setSkipNotify] = useState(false);

  // Credits
  const [creditMode, setCreditMode] = useState<'buyer' | 'vendor'>('buyer');
  const [creditAction, setCreditAction] = useState<'grant' | 'revoke'>('grant');
  const [creditAmount, setCreditAmount] = useState('');
  const [creditReason, setCreditReason] = useState('');
  const [creditNotice, setCreditNotice] = useState<string | null>(null);
  const [creditBusy, setCreditBusy] = useState(false);
  const [creditNotifId, setCreditNotifId] = useState<string | null>(null);

  const [confirm, setConfirm] = useState<{ title: string; description: string; label: string; danger?: boolean; run: () => Promise<void> } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const canSuspend = canSuspendUsers(role);
  const canRelease = role === 'super_admin' || role === 'operations';
  const canManagePlans = role === 'super_admin' || role === 'operations';
  const canResetUsage = role === 'super_admin' || role === 'operations' || role === 'support';

  // Sync grant slug when planMode changes.
  useEffect(() => {
    setGrantSlug(planMode === 'buyer' ? 'buyer_starter' : 'vendor_pro');
  }, [planMode]);

  // Sync all meters default for the reset mode.
  useEffect(() => {
    setResetMeters((planMode === 'buyer' ? BUYER_METERS : VENDOR_METERS).map((m) => m.key));
  }, [planMode]);
  useEffect(() => {
    setResetMeters((resetMode === 'buyer' ? BUYER_METERS : VENDOR_METERS).map((m) => m.key));
  }, [resetMode]);

  // Clamp mode selectors to buyer-only when vendor is not active.
  useEffect(() => {
    if (!hasActiveVendor) {
      setPlanMode('buyer');
      setResetMode('buyer');
      setCreditMode('buyer');
    }
  }, [hasActiveVendor]);

  const loadPhone = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client || !UUID_RE.test(id)) return;
    const { data, error } = await adminRpc<UserPhoneInfo>(client, 'admin_get_user_phone', {
      p_user_id: id,
    });
    if (!error && data && typeof data === 'object') {
      setPhoneInfo(data);
    }
  }, [id]);

  const loadVendorState = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client || !UUID_RE.test(id)) return;
    const { data, error } = await adminRpc<string>(client, 'admin_get_vendor_state', {
      p_user_id: id,
    });
    if (!error && typeof data === 'string') {
      setVendorState(data as VendorState);
    }
  }, [id]);

  const loadPlans = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client || !UUID_RE.test(id)) return;
    setPlanLoadError(null);
    const [buyerRes, vendorRes] = await Promise.all([
      adminRpc<PlanState>(client, 'get_plan_state_for_user', {
        p_user_id: id,
        p_mode: 'buyer',
      }),
      adminRpc<PlanState>(client, 'get_plan_state_for_user', {
        p_user_id: id,
        p_mode: 'vendor',
      }),
    ]);
    if (buyerRes.error) {
      setPlanLoadError(buyerRes.error.message);
    } else if (buyerRes.data) {
      setBuyerPlan(buyerRes.data as unknown as PlanState);
    }
    if (vendorRes.error) {
      if (!buyerRes.error) setPlanLoadError(vendorRes.error.message);
    } else if (vendorRes.data) {
      setVendorPlan(vendorRes.data as unknown as PlanState);
    }
  }, [id]);

  useEffect(() => {
    void loadPhone();
    void loadVendorState();
    void loadPlans();
  }, [loadPhone, loadVendorState, loadPlans]);

  async function releasePhone() {
    const client = adminBrowserClient();
    if (!client || !UUID_RE.test(id)) return;
    setReleaseBusy(true);
    setReleaseNotice(null);
    const { error } = await adminRpc(client, 'admin_release_verified_phone', {
      p_user_id: id,
      p_reason: releaseReason.trim(),
    });
    setReleaseBusy(false);
    if (error) {
      setReleaseNotice(
        error.message.includes('reason_required')
          ? 'Add a reason of at least 5 characters.'
          : error.message.includes('no_active_verified_phone')
            ? 'No active verified number on this account.'
            : 'Could not release number. Check your role and try again.',
      );
      return;
    }
    setReleaseReason('');
    setReleaseNotice('Released. This number can now be verified by another account.');
    await loadPhone();
  }

  async function grantPlan() {
    const client = adminBrowserClient();
    if (!client || !UUID_RE.test(id)) return;
    setPlanBusy(true);
    setPlanNotice(null);
    const days = parseInt(grantDays, 10);
    const { data: grantData, error } = await adminRpc<{ notification_id?: string }>(client, 'admin_grant_plan', {
      p_user_id: id,
      p_mode: planMode,
      p_plan_slug: grantSlug,
      p_days: isNaN(days) ? 30 : days,
      p_reason: grantReason.trim(),
    });
    setPlanBusy(false);
    if (error) {
      setPlanNotice(
        error.message.includes('plan_not_found')
          ? 'Plan not found. Check the slug.'
          : error.message.includes('days_invalid')
            ? 'Days must be between 1 and 3650.'
            : error.message.includes('reason_required')
              ? 'Add a reason of at least 5 characters.'
              : error.message.includes('forbidden')
                ? 'Your role cannot do this.'
                : `Error: ${error.message}`,
      );
      return;
    }
    setGrantReason('');
    setPlanNotifId(grantData?.notification_id ?? null);
    setPlanNotice(`${planMode} plan granted (${grantSlug}, ${grantDays}d). Reloading plan state…`);
    await loadPlans();
  }

  async function revokePlan() {
    const client = adminBrowserClient();
    if (!client || !UUID_RE.test(id)) return;
    setPlanBusy(true);
    setPlanNotice(null);
    const { data: revokeData, error } = await adminRpc<{ notification_id?: string }>(client, 'admin_revoke_plan', {
      p_user_id: id,
      p_mode: planMode,
      p_reason: grantReason.trim(),
    });
    setPlanBusy(false);
    if (error) {
      setPlanNotice(
        error.message.includes('reason_required')
          ? 'Add a reason of at least 5 characters.'
          : error.message.includes('forbidden')
            ? 'Your role cannot do this.'
            : `Error: ${error.message}`,
      );
      return;
    }
    setGrantReason('');
    setPlanNotifId(revokeData?.notification_id ?? null);
    setPlanNotice(`${planMode} plan revoked (downgraded to free). Reloading…`);
    await loadPlans();
  }

  async function resetUsage() {
    const client = adminBrowserClient();
    if (!client || !UUID_RE.test(id)) return;
    setResetBusy(true);
    setResetNotice(null);
    const { data, error } = await adminRpc<{ deleted?: number; whatsapp_free_reset?: number; notification_id?: string }>(client, 'admin_reset_usage', {
      p_user_id: id,
      p_mode: resetMode,
      p_meters: resetMeters.length > 0 ? resetMeters : null,
      p_reason: resetReason.trim(),
    });
    setResetBusy(false);
    if (error) {
      setResetNotice(
        error.message.includes('reason_required')
          ? 'Add a reason of at least 5 characters.'
          : `Error: ${error.message}`,
      );
      return;
    }
    setResetReason('');
    setResetNotifId(data?.notification_id ?? null);
    setResetNotice(
      `Reset done: ${data?.deleted ?? 0} usage event(s) deleted` +
        (data?.whatsapp_free_reset ? `, WhatsApp free-ask counter cleared` : '') +
        '.',
    );
    await loadPlans();
  }

  async function applyCredits() {
    const client = adminBrowserClient();
    if (!client || !UUID_RE.test(id)) return;
    const amount = parseInt(creditAmount, 10);
    if (isNaN(amount) || amount < 1) {
      setCreditNotice('Enter a whole number of credits (minimum 1).');
      return;
    }
    setCreditBusy(true);
    setCreditNotice(null);
    const fn = creditAction === 'grant' ? 'admin_grant_credits' : 'admin_revoke_credits';
    const { data, error } = await adminRpc<{ balance_after?: number; ok?: boolean; notification_id?: string }>(client, fn, {
      p_user_id: id,
      p_mode: creditMode,
      p_amount_credits: amount,
      p_reason: creditReason.trim(),
    });
    setCreditBusy(false);
    if (error) {
      setCreditNotice(
        error.message.includes('insufficient_credits')
          ? 'Not enough credits to revoke that amount.'
          : error.message.includes('reason_required')
            ? 'Add a reason of at least 5 characters.'
            : `Error: ${error.message}`,
      );
      return;
    }
    setCreditAmount('');
    setCreditReason('');
    setCreditNotifId(data?.notification_id ?? null);
    setCreditNotice(
      `Credits ${creditAction === 'grant' ? 'granted' : 'revoked'}. New balance: ${data?.balance_after ?? '?'}.`,
    );
    await loadPlans();
  }

  if (!user && !UUID_RE.test(id)) {
    return (
      <div className="space-y-4">
        <EmptyState title="User not found" description="Pick someone from the Users list." />
        <Button href="/users/" variant="secondary">
          Back to users
        </Button>
      </div>
    );
  }

  const displayName = user?.displayName || user?.email || `User ${id.slice(0, 8)}…`;
  const email = user?.email ?? '';
  const phoneE164 = user?.phoneE164 ?? '';
  const currentMeters = resetMode === 'buyer' ? BUYER_METERS : VENDOR_METERS;

  const initials = (displayName.match(/[A-Za-z0-9]/g) ?? ['?']).slice(0, 2).join('').toUpperCase();

  const planNoticeView = (text: string | null, notifId: string | null, suppressed = false) =>
    text ? (
      <Notice tone="info">
        <span>{text}</span>{' '}
        {notifId && !suppressed ? (
          <a href={`/audit/?highlight=${notifId}`} className="font-semibold text-orange-text underline underline-offset-2">
            User notified ↗
          </a>
        ) : suppressed ? (
          <span className="text-muted-foreground">(notification suppressed)</span>
        ) : null}
      </Notice>
    ) : null;

  const header = (
    <PageHeader
      hero
      back={{ href: '/users/', label: 'Back to users' }}
      eyebrow="User"
      title={displayName}
      description={
        <>
          {email ? `${email} · ` : ''}
          {phoneInfo?.active
            ? `Verified ••• ${phoneInfo.active.last4}`
            : phoneE164
              ? `••• ${phoneE164.slice(-4)}`
              : 'No phone'}
        </>
      }
      badges={
        <>
          <span aria-hidden className="grid size-7 place-items-center rounded-full bg-orange-500 text-[11px] font-extrabold text-navy-900">
            {initials}
          </span>
          {user && user.roles.length > 0 ? (
            user.roles.map((r) => (
              <StatusBadge key={r} tone="info" className="!bg-surface/15 !text-surface">
                {statusLabel(r.replace('admin_', ''))}
              </StatusBadge>
            ))
          ) : (
            <StatusBadge tone="neutral">{user ? 'No roles' : 'Opened by link'}</StatusBadge>
          )}
          {vendorState && vendorState !== 'none' ? <StatusBadge status={vendorState}>{VENDOR_STATE_LABEL[vendorState] ?? vendorState}</StatusBadge> : null}
        </>
      }
    >
      <KeyFacts
        onDark
        columns={3}
        items={[
          { label: 'Joined', value: user?.createdAt ? new Date(user.createdAt).toLocaleDateString('en-NG') : '—' },
          { label: 'Buyer wallet', value: buyerPlan ? formatMinor(buyerPlan.walletBalanceMinor) : '—' },
          { label: 'Vendor wallet', value: vendorPlan && hasVendorProfile ? formatMinor(vendorPlan.walletBalanceMinor) : '—' },
        ]}
      />
      {!user ? <p className="text-xs text-surface/70">Opened by link. Plan and usage tools still work for this id.</p> : null}
    </PageHeader>
  );

  const main = (
    <>
      <Panel
        id="plan"
        title="Plan & usage"
        actions={
          <Button type="button" variant="secondary" onClick={() => void loadPlans()}>
            Refresh
          </Button>
        }
      >
        {planLoadError ? (
          <Notice tone="danger">{planLoadError}</Notice>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {buyerPlan ? (
              <div className="rounded-xl border border-border/60 bg-card-muted/30 p-3">
                <PlanCard plan={buyerPlan} label="Buyer" />
                <UsageMeters plan={buyerPlan} meters={BUYER_METERS} />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Buyer plan not loaded.</p>
            )}
            {vendorState === null ? null : vendorState === 'none' ? (
              <p className="text-sm text-muted-foreground">No vendor profile.</p>
            ) : (vendorState === 'active' || vendorState === 'suspended') && vendorPlan ? (
              <div className="rounded-xl border border-border/60 bg-card-muted/30 p-3">
                {vendorState === 'suspended' ? (
                  <div className="mb-2">
                    <StatusBadge status="suspended">Account suspended</StatusBadge>
                  </div>
                ) : null}
                <PlanCard plan={vendorPlan} label="Vendor" />
                <UsageMeters plan={vendorPlan} meters={VENDOR_METERS} />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Vendor status: <span className="font-semibold">{VENDOR_STATE_LABEL[vendorState] ?? vendorState}</span>
              </p>
            )}
          </div>
        )}
      </Panel>

      <Panel id="whatsapp" title="Verified WhatsApp number">
        {phoneInfo?.active ? (
          <div className="space-y-3 text-sm">
            <p className="font-semibold">
              Number ending <span className="font-mono">{phoneInfo.active.last4}</span> · {phoneInfo.active.method}
            </p>
            <p className="text-xs text-muted-foreground">Verified {new Date(phoneInfo.active.verified_at).toLocaleString('en-NG')}</p>
            {canRelease ? (
              <div className="space-y-2 rounded-xl border border-border/60 bg-card-muted/40 p-3">
                <p className="text-xs text-muted-foreground">
                  Release this number only after confirming identity (for lost SIMs or carrier recycled numbers). Every release is audited.
                </p>
                <Input
                  label="Release reason (required)"
                  hint="At least 5 characters."
                  value={releaseReason}
                  onChange={(event) => setReleaseReason(event.target.value)}
                  maxLength={300}
                />
                <Button
                  variant="secondary"
                  disabled={releaseBusy || releaseReason.trim().length < 5}
                  onClick={() =>
                    setConfirm({
                      title: 'Release this WhatsApp number?',
                      description: 'Another account will be able to verify it. This is audited.',
                      label: 'Release number',
                      danger: true,
                      run: releasePhone,
                    })
                  }
                >
                  Release WhatsApp number
                </Button>
                {releaseNotice ? <Notice tone="info">{releaseNotice}</Notice> : null}
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No active verified WhatsApp number.</p>
        )}
        {phoneInfo && phoneInfo.history.length > 0 ? (
          <div className="mt-4">
            <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wide text-muted-foreground">Verification history</h3>
            <Timeline
              items={phoneInfo.history.map((item) => ({
                key: item.id,
                title: `••• ${item.last4} · ${item.method}`,
                meta: new Date(item.verified_at).toLocaleDateString('en-NG'),
                detail: item.released_at ? `Released (${item.release_reason ?? 'admin'})` : 'Active',
                tone: item.released_at ? 'neutral' : 'success',
              }))}
            />
          </div>
        ) : null}
      </Panel>
    </>
  );

  const aside = (
    <>
      {canManagePlans ? (
        <Panel id="grant" title="Grant or revoke plan" description="Grant sets an expiry and cancels the current paid plan. Revoke returns to free immediately. Every action is audited.">
          <div className="space-y-3">
            <Select
              label="Mode"
              value={planMode}
              options={availableModes.map((m) => ({ value: m, label: m === 'buyer' ? 'Buyer' : 'Vendor' }))}
              onChange={(event) => setPlanMode(event.target.value as 'buyer' | 'vendor')}
            />
            <Select
              label="Plan"
              value={grantSlug}
              options={planMode === 'buyer' ? [{ value: 'buyer_starter', label: 'Buyer Starter' }] : [{ value: 'vendor_pro', label: 'Vendor Pro' }]}
              onChange={(event) => setGrantSlug(event.target.value)}
            />
            <Input label="Days (for grant)" hint="1 to 3650." type="number" min={1} max={3650} value={grantDays} onChange={(event) => setGrantDays(event.target.value)} />
            <Input label="Reason (required)" hint="At least 5 characters. Audited." value={grantReason} onChange={(event) => setGrantReason(event.target.value)} maxLength={500} />
            {planNoticeView(planNotice, planNotifId)}
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={planBusy || grantReason.trim().length < 5 || parseInt(grantDays, 10) < 1}
                onClick={() =>
                  setConfirm({
                    title: 'Grant this plan?',
                    description: `${planMode === 'buyer' ? 'Buyer' : 'Vendor'} plan for ${grantDays} days. The current paid plan is cancelled.`,
                    label: 'Grant plan',
                    run: grantPlan,
                  })
                }
              >
                Grant plan
              </Button>
              <Button
                variant="secondary"
                disabled={planBusy || grantReason.trim().length < 5}
                onClick={() =>
                  setConfirm({
                    title: 'Revoke to the free plan?',
                    description: 'The paid plan ends immediately.',
                    label: 'Revoke plan',
                    danger: true,
                    run: revokePlan,
                  })
                }
              >
                Revoke to free
              </Button>
            </div>
          </div>
        </Panel>
      ) : null}

      {canResetUsage ? (
        <Panel id="reset" title="Reset usage" description="Deletes this month's usage events for the selected meters. Every reset is audited.">
          <div className="space-y-3">
            <Select
              label="Mode"
              value={resetMode}
              options={availableModes.map((m) => ({ value: m, label: m === 'buyer' ? 'Buyer' : 'Vendor' }))}
              onChange={(event) => setResetMode(event.target.value as 'buyer' | 'vendor')}
            />
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-semibold text-muted-foreground">Meters</legend>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 xl:grid-cols-1">
                {currentMeters.map((m) => (
                  <label key={m.key} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-border/60 px-3 py-2 text-xs">
                    <input
                      type="checkbox"
                      checked={resetMeters.includes(m.key)}
                      onChange={(event) => setResetMeters((prev) => (event.target.checked ? [...prev, m.key] : prev.filter((k) => k !== m.key)))}
                      className="size-4 accent-orange-500"
                    />
                    {m.label}
                  </label>
                ))}
              </div>
              <div className="flex gap-2 pt-1 text-xs">
                <button type="button" className="min-h-11 px-2 font-semibold underline" onClick={() => setResetMeters(currentMeters.map((m) => m.key))}>
                  All
                </button>
                <button type="button" className="min-h-11 px-2 font-semibold underline" onClick={() => setResetMeters([])}>
                  None
                </button>
              </div>
            </fieldset>
            <Input label="Reason (required)" hint="At least 5 characters. Audited." value={resetReason} onChange={(event) => setResetReason(event.target.value)} maxLength={500} />
            {role === 'super_admin' ? (
              <label className="flex min-h-11 items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={skipNotify} onChange={(e) => setSkipNotify(e.target.checked)} className="size-4 accent-orange-500" />
                Do not notify user (admin_super only, will be logged)
              </label>
            ) : null}
            {planNoticeView(resetNotice, resetNotifId, Boolean(resetNotice) && skipNotify)}
            <Button
              variant="secondary"
              disabled={resetBusy || resetReason.trim().length < 5 || resetMeters.length === 0}
              onClick={() =>
                setConfirm({
                  title: 'Reset the selected meters?',
                  description: `${resetMeters.length} meter(s) for this month are cleared. This cannot be undone.`,
                  label: 'Reset usage',
                  danger: true,
                  run: resetUsage,
                })
              }
            >
              Reset selected meters
            </Button>
          </div>
        </Panel>
      ) : null}

      {canManagePlans ? (
        <Panel id="credits" title="Credits" description="Grant adds credits to the wallet via a ledger entry. Revoke removes them. Never edit balances directly. Every action is audited.">
          <div className="space-y-3">
            <Select
              label="Mode"
              value={creditMode}
              options={availableModes.map((m) => ({ value: m, label: m === 'buyer' ? 'Buyer' : 'Vendor' }))}
              onChange={(event) => setCreditMode(event.target.value as 'buyer' | 'vendor')}
            />
            <Select
              label="Action"
              value={creditAction}
              options={[
                { value: 'grant', label: 'Grant' },
                { value: 'revoke', label: 'Revoke' },
              ]}
              onChange={(event) => setCreditAction(event.target.value as 'grant' | 'revoke')}
            />
            <Input label="Credits" hint="Whole number." type="number" min={1} value={creditAmount} onChange={(event) => setCreditAmount(event.target.value)} />
            <Input label="Reason (required)" hint="At least 5 characters. Audited." value={creditReason} onChange={(event) => setCreditReason(event.target.value)} maxLength={500} />
            {planNoticeView(creditNotice, creditNotifId)}
            {user ? <WalletLedgerList userId={id} mode={creditMode} /> : null}
            <Gate rpc="admin_grant_credits"><Button
              disabled={creditBusy || creditReason.trim().length < 5 || !creditAmount || parseInt(creditAmount, 10) < 1}
              onClick={() =>
                setConfirm({
                  title: creditAction === 'grant' ? 'Grant these credits?' : 'Revoke these credits?',
                  description: `${creditAmount} credits ${creditAction === 'grant' ? 'added to' : 'removed from'} the ${creditMode} wallet.`,
                  label: creditAction === 'grant' ? 'Grant credits' : 'Revoke credits',
                  danger: creditAction === 'revoke',
                  run: applyCredits,
                })
              }
            >
              {creditAction === 'grant' ? 'Grant credits' : 'Revoke credits'}
            </Button></Gate>
          </div>
        </Panel>
      ) : null}

      {canSuspend && user ? (
        <Panel id="suspend" title="Suspend or unsuspend" tone="danger">
          <div className="space-y-3">
            <Select
              label="Role"
              value={targetRole}
              options={['buyer', 'vendor'].map((value) => ({ value, label: value }))}
              onChange={(event) => setTargetRole(event.target.value)}
            />
            <Select
              label="Status"
              value={roleStatus}
              options={['active', 'pending', 'suspended'].map((value) => ({ value, label: value }))}
              onChange={(event) => setRoleStatus(event.target.value)}
            />
            <Input label="Reason (required)" value={roleReason} onChange={(event) => setRoleReason(event.target.value)} />
            {roleNotice ? <Notice tone="info">{roleNotice}</Notice> : null}
            <Button
              disabled={!roleReason.trim()}
              onClick={() =>
                setConfirm({
                  title: `Set ${targetRole} to ${roleStatus}?`,
                  description: 'The reason is kept on the audit record.',
                  label: 'Save status',
                  danger: roleStatus === 'suspended',
                  run: async () => {
                    const result = await setUserRoleStatus({ userId: user.userId, role: targetRole, status: roleStatus, reason: roleReason });
                    setRoleNotice(result.ok ? 'Updated.' : result.error);
                  },
                })
              }
            >
              Save status
            </Button>
          </div>
        </Panel>
      ) : null}
    </>
  );

  return (
    <>
      <DetailLayout header={header} main={main} aside={aside} />
      <p className="text-sm">Buyer ID <RecordCode id={userId} /></p>
      <PaymentsList kind="user" id={userId} />
      <ConfirmDialog
        open={confirm !== null}
        busy={confirmBusy}
        danger={confirm?.danger}
        title={confirm?.title ?? ''}
        description={confirm?.description}
        confirmLabel={confirm?.label ?? 'Confirm'}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          if (!confirm) return;
          setConfirmBusy(true);
          await confirm.run();
          setConfirmBusy(false);
          setConfirm(null);
        }}
      />
    </>
  );
}
