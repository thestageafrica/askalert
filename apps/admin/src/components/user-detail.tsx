'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { useAdminStore } from '../lib/admin-store';
import { useOpsStore } from '../lib/ops-store';
import { canSuspendUsers } from '../lib/roles';
import { adminBrowserClient } from '../lib/supabase-browser';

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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function UserDetailPage({ userId }: { userId: string }) {
  const id = userId;
  const { users, setUserRoleStatus } = useOpsStore();
  const { role } = useAdminStore();
  const user = users.find((item) => item.userId === id);
  const [targetRole, setTargetRole] = useState('buyer');
  const [status, setStatus] = useState('suspended');
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [phoneInfo, setPhoneInfo] = useState<UserPhoneInfo | null>(null);
  const [releaseReason, setReleaseReason] = useState('');
  const [releaseNotice, setReleaseNotice] = useState<string | null>(null);
  const [releaseBusy, setReleaseBusy] = useState(false);
  const [quotaReason, setQuotaReason] = useState('');
  const [quotaNotice, setQuotaNotice] = useState<string | null>(null);
  const [quotaBusy, setQuotaBusy] = useState(false);

  const canSuspend = canSuspendUsers(role);
  const canRelease = role === 'super_admin' || role === 'operations';
  const canResetQuota =
    role === 'super_admin' || role === 'operations' || role === 'support';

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

  useEffect(() => {
    void loadPhone();
  }, [loadPhone]);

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

  if (!user && !UUID_RE.test(id)) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-card p-6">
        <p className="font-semibold">User not found.</p>
        <Button href="/users/" className="mt-4" variant="secondary">
          Back
        </Button>
      </div>
    );
  }

  const displayName = user?.displayName || user?.email || `User ${id.slice(0, 8)}…`;
  const email = user?.email ?? '';
  const phoneE164 = user?.phoneE164 ?? '';

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">{displayName}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {email ? `${email} · ` : ''}
          {phoneInfo?.active
            ? `Verified ••• ${phoneInfo.active.last4}`
            : phoneE164
              ? `••• ${phoneE164.slice(-4)}`
              : 'No phone'}
        </p>
        {!user ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Opened by link. Quota reset and phone tools still work for this id.
          </p>
        ) : null}
      </div>
      <section className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
        <h2 className="text-sm font-extrabold">Roles</h2>
        <p className="mt-2 text-sm text-foreground">
          {user ? user.roles.join(', ') || 'None' : '—'}
        </p>
        <p className="mt-3 text-xs text-muted-foreground">
          Joined{' '}
          {user?.createdAt ? new Date(user.createdAt).toLocaleString('en-NG') : '—'}
        </p>
      </section>

      <section className="space-y-3 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
        <h2 className="text-sm font-extrabold">Verified WhatsApp number</h2>
        {phoneInfo?.active ? (
          <div className="space-y-2 text-sm">
            <p className="font-semibold text-foreground">
              Number ending <span className="font-mono">{phoneInfo.active.last4}</span> ·{' '}
              {phoneInfo.active.method}
            </p>
            <p className="text-xs text-muted-foreground">
              Verified {new Date(phoneInfo.active.verified_at).toLocaleString('en-NG')}
            </p>
            {canRelease ? (
              <div className="mt-3 space-y-2 rounded-xl border border-border/60 bg-background/60 p-3">
                <p className="text-xs text-muted-foreground">
                  Release this number only after confirming identity (for lost SIMs or carrier
                  recycled numbers). Every release is audited.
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
                  className="min-h-11"
                  disabled={releaseBusy || releaseReason.trim().length < 5}
                  onClick={() => void releasePhone()}
                >
                  Release WhatsApp number
                </Button>
                {releaseNotice ? (
                  <p role="status" className="text-xs font-medium text-foreground">
                    {releaseNotice}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No active verified WhatsApp number.</p>
        )}

        {phoneInfo && phoneInfo.history.length > 0 ? (
          <div className="pt-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
              Verification history
            </h3>
            <ul className="mt-2 space-y-1.5 text-xs">
              {phoneInfo.history.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/50 px-3 py-2"
                >
                  <span className="font-semibold text-foreground">
                    ••• {item.last4} · {item.method}
                    {item.released_at ? ` · released (${item.release_reason ?? 'admin'})` : ' · active'}
                  </span>
                  <span className="text-muted-foreground">
                    {new Date(item.verified_at).toLocaleDateString('en-NG')}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      {canResetQuota ? (
        <section className="space-y-3 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
          <h2 className="text-sm font-extrabold">Buyer request quota</h2>
          <p className="text-xs text-muted-foreground">
            Clears this month&apos;s request usage and any WhatsApp free-ask counters for this
            buyer so they can submit again. Does not delete the account or past requests.
          </p>
          <Input
            label="Reason (required)"
            hint="At least 5 characters. Audited."
            value={quotaReason}
            onChange={(event) => setQuotaReason(event.target.value)}
            maxLength={300}
          />
          <Button
            variant="secondary"
            className="min-h-11"
            disabled={quotaBusy || quotaReason.trim().length < 5}
            onClick={() => {
              const client = adminBrowserClient();
              if (!client || !UUID_RE.test(id)) return;
              setQuotaBusy(true);
              setQuotaNotice(null);
              void adminRpc(client, 'admin_reset_buyer_request_usage', {
                p_user_id: id,
                p_reason: quotaReason.trim(),
              }).then(({ error }) => {
                setQuotaBusy(false);
                if (error) {
                  setQuotaNotice(
                    error.message.includes('reason_required')
                      ? 'Add a reason of at least 5 characters.'
                      : 'Could not reset quota. Check your role and try again.',
                  );
                  return;
                }
                setQuotaReason('');
                setQuotaNotice(
                  'This month’s request usage and WhatsApp free-ask counters were cleared.',
                );
              });
            }}
          >
            Reset monthly request usage
          </Button>
          {quotaNotice ? (
            <p role="status" className="text-xs font-medium text-foreground">
              {quotaNotice}
            </p>
          ) : null}
        </section>
      ) : null}

      {canSuspend && user ? (
        <section className="space-y-3 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
          <h2 className="text-sm font-extrabold">Suspend / unsuspend</h2>
          <Select
            label="Role"
            value={targetRole}
            options={['buyer', 'vendor', 'admin_support', 'admin_operations'].map((value) => ({
              value,
              label: value,
            }))}
            onChange={(event) => setTargetRole(event.target.value)}
          />
          <Select
            label="Status"
            value={status}
            options={['active', 'pending', 'suspended'].map((value) => ({
              value,
              label: value,
            }))}
            onChange={(event) => setStatus(event.target.value)}
          />
          <Input
            label="Reason (required)"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          {notice ? <p className="text-sm font-medium">{notice}</p> : null}
          <Button
            onClick={() => {
              void setUserRoleStatus({
                userId: user.userId,
                role: targetRole,
                status,
                reason,
              }).then((result) => {
                setNotice(result.ok ? 'Updated.' : result.error);
              });
            }}
          >
            Save status
          </Button>
        </section>
      ) : null}
      <Button href="/users/" variant="secondary">
        Back to users
      </Button>
    </div>
  );
}
