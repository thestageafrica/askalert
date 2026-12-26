'use client';

import { Gate } from '../gate';
import { useState } from 'react';
import { Button, Input } from '@askalert/ui';
import {
  resolveVendorIdentityCheck,
  revealGuarantorPhone,
  type AdminUiRole,
  type ResolveIdentityAction,
  type VendorDetail,
} from '@askalert/db';
import { identityCheckText, vendorReviewClient } from '../../lib/vendor-review';

type IdentitySectionProps = {
  detail: VendorDetail;
  role?: AdminUiRole;
  onChanged?: () => void;
};

/** ID number (last 4 only), face check result, sandbox warning, attempt history, and guarantor. */
export function IdentitySection({ detail, role, onChanged }: IdentitySectionProps) {
  const [reason, setReason] = useState('');
  const [phone, setPhone] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [resolveReason, setResolveReason] = useState('');
  const [resolveNotice, setResolveNotice] = useState<string | null>(null);
  const [resolveBusy, setResolveBusy] = useState(false);

  if (!detail.can_see_sensitive) {
    return (
      <section className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
        <h2 className="text-sm font-extrabold">Identity</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Your role sees the profile only. It does not see the identity check, the guarantor or any
          files.
        </p>
      </section>
    );
  }

  const idKind = detail.id_number_kind ? detail.id_number_kind.toUpperCase() : null;
  const guarantor = detail.guarantor;
  const isSandbox = detail.identity_check_env === 'sandbox';
  const canResolve = role === 'super_admin' || role === 'operations';
  const history = detail.identity_checks ?? [];

  async function reveal() {
    const client = vendorReviewClient();
    if (!client) {
      return;
    }
    setBusy(true);
    setNotice(null);
    const result = await revealGuarantorPhone(client, detail.id, reason.trim());
    setBusy(false);
    if (result.ok) {
      setPhone(result.value);
      setReason('');
    } else {
      setNotice(result.error);
    }
  }

  async function resolve(action: ResolveIdentityAction) {
    const client = vendorReviewClient();
    if (!client) return;
    setResolveBusy(true);
    setResolveNotice(null);
    const result = await resolveVendorIdentityCheck(client, {
      vendorProfileId: detail.id,
      action,
      reason: resolveReason.trim(),
    });
    setResolveBusy(false);
    if (result.ok) {
      setResolveReason('');
      setResolveNotice(
        action === 'reset_retry'
          ? 'Reset. The vendor can now run a fresh face check.'
          : 'Marked as manually verified.',
      );
      onChanged?.();
    } else {
      setResolveNotice(result.error);
    }
  }

  return (
    <section className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <h2 className="text-sm font-extrabold">Identity</h2>

      {isSandbox ? (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-danger"
        >
          <p className="font-extrabold">SANDBOX result — not a real verification</p>
          <p className="mt-1 text-xs leading-relaxed">
            This face check ran against BytID&apos;s sandbox environment. Approval is blocked until
            the vendor completes a live face check or you mark it manually verified after reviewing
            their ID and photo.
          </p>
        </div>
      ) : null}

      {detail.identity_kill_switch ? (
        <div className="mt-3 rounded-xl border border-border bg-muted/40 p-3 text-xs text-foreground">
          <span className="font-bold">Kill switch is active:</span> automated BytID checks are
          paused and vendors are being routed to manual review.
        </div>
      ) : null}

      <dl className="mt-3 space-y-2 text-sm">
        <div className="flex justify-between gap-3 border-b border-border/50 py-2">
          <dt className="text-muted-foreground">ID number</dt>
          <dd className="text-right font-semibold">
            {idKind && detail.id_last4 ? `${idKind} ending ${detail.id_last4}` : 'Not given'}
          </dd>
        </div>
        <div className="flex justify-between gap-3 border-b border-border/50 py-2">
          <dt className="text-muted-foreground">Face check</dt>
          <dd className="text-right font-semibold">
            {identityCheckText(detail.identity_check_status ?? 'self_declared')}
          </dd>
        </div>
        <div className="flex justify-between gap-3 border-b border-border/50 py-2">
          <dt className="text-muted-foreground">Environment</dt>
          <dd className="text-right font-semibold">
            {detail.identity_check_env === 'sandbox'
              ? 'Sandbox (test)'
              : detail.identity_check_env === 'production'
                ? 'Production (live)'
                : 'None yet'}
          </dd>
        </div>
        <div className="flex justify-between gap-3 py-2">
          <dt className="text-muted-foreground">Check with Bytid</dt>
          <dd className="text-right font-semibold">{detail.identity_check_enabled ? 'On' : 'Off'}</dd>
        </div>
      </dl>
      <p className="mt-2 text-sm text-muted-foreground">
        The full ID number is never shown here. Compare the photos with the name on the profile.
      </p>

      {history.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
            Recent face check runs
          </h3>
          <ul className="mt-2 space-y-2 text-xs">
            {history.map((run) => (
              <li
                key={run.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/60 px-3 py-2"
              >
                <span className="font-semibold text-foreground">
                  {run.environment === 'sandbox' ? 'SANDBOX' : 'LIVE'} · {run.status}
                  {run.verdict ? ` (${run.verdict})` : ''}
                  {run.error_code ? ` · ${run.error_code}` : ''}
                </span>
                <span className="text-muted-foreground">
                  {new Date(run.created_at).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {canResolve ? (
        <div className="mt-5 space-y-2 rounded-xl border border-border/60 bg-background/50 p-3">
          <h3 className="text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
            Admin recovery
          </h3>
          <p className="text-xs text-muted-foreground">
            Use this when a vendor is stuck on a failed, sandbox, or unavailable face check. Every
            action is audited.
          </p>
          <Input
            label="Reason (required)"
            hint="At least 5 characters. Recorded in the audit log."
            value={resolveReason}
            onChange={(event) => setResolveReason(event.target.value)}
            maxLength={300}
          />
          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              variant="secondary"
              className="min-h-11"
              disabled={resolveBusy || resolveReason.trim().length < 5}
              onClick={() => void resolve('reset_retry')}
            >
              Allow vendor to retry
            </Button>
            <Button
              variant="secondary"
              className="min-h-11"
              disabled={resolveBusy || resolveReason.trim().length < 5}
              onClick={() => void resolve('mark_manual_verified')}
            >
              Mark manually verified
            </Button>
          </div>
          {resolveNotice ? (
            <p role="status" className="text-xs font-medium text-foreground">
              {resolveNotice}
            </p>
          ) : null}
        </div>
      ) : null}

      <h3 className="mt-5 text-sm font-extrabold">Guarantor</h3>
      {guarantor && (guarantor.name || guarantor.phone_last4) ? (
        <div className="mt-2 space-y-3 text-sm">
          <p>
            {guarantor.name || 'No name'}
            {guarantor.relationship ? `, ${guarantor.relationship}` : ''}. Phone ending{' '}
            {guarantor.phone_last4 ?? 'unknown'}.
          </p>
          {phone ? (
            <p className="font-semibold">
              Full number: <span className="font-mono">{phone}</span>
            </p>
          ) : guarantor.phone_last4 ? (
            <div className="space-y-2">
              <Input
                label="Why do you need the full number?"
                hint="Needed to call the guarantor. We record who looked and why."
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={200}
              />
              <Gate rpc="admin_reveal_guarantor_phone"><Button
                variant="secondary"
                disabled={busy || reason.trim().length < 5}
                onClick={() => void reveal()}
              >
                Show full number
              </Button></Gate>
            </div>
          ) : null}
          {notice ? (
            <p role="alert" className="text-sm text-danger">
              {notice}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">No guarantor on this profile.</p>
      )}
    </section>
  );
}
