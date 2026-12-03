'use client';

import { useMemo, useState } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import {
  REQUEST_INFO_ITEMS,
  VENDOR_MESSAGE_MAX,
  VENDOR_REASON_MIN,
  approveBlockers,
  describeApproveBlockers,
  messageHasPersonalData,
  openReviewChecks,
  reviewVendorProfile,
  selectableTiers,
  vendorActionAllowed,
  type AdminUiRole,
  type VendorDetail,
  type VendorReviewAction,
} from '@askalert/db';
import { vendorReviewClient } from '../../lib/vendor-review';
import { TextArea } from './text-area';

const TIER_TEXT: Record<string, string> = {
  phone: 'Phone checked',
  id: 'ID checked',
  business: 'Registered business',
};

const DONE_TEXT: Record<VendorReviewAction, string> = {
  approve: 'The vendor is approved.',
  request_info: 'The vendor has been asked for more information.',
  reject: 'The vendor is rejected.',
  suspend: 'The vendor is suspended. They get no new leads.',
  unsuspend: 'The vendor is approved again.',
};

/** The decision. The database checks the role and every rule again. This only guides the person. */
export function DecisionSection({
  detail,
  role,
  onChanged,
}: {
  detail: VendorDetail;
  role: AdminUiRole;
  onChanged: () => Promise<void>;
}) {
  const evidenceTier = detail.entity_type === 'business' ? 'business' : 'id';
  const [tier, setTier] = useState<string>(evidenceTier);
  const [items, setItems] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState<VendorReviewAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const blockers = useMemo(
    () =>
      approveBlockers({
        missingItems: detail.missing_items,
        documentBlockers: detail.document_blockers ?? [],
        openChecks: openReviewChecks(
          detail.required_checks,
          (detail.checks ?? []).map((check) => check.check_key),
        ),
      }),
    [detail],
  );
  const blockerLines = describeApproveBlockers(blockers);

  const messageProblem = messageHasPersonalData(message)
    ? 'Take phone numbers, ID numbers and emails out of the message.'
    : undefined;
  const reasonOk = reason.trim().length >= VENDOR_REASON_MIN;
  const messageOk = message.trim().length >= 5 && !messageProblem;

  async function act(action: VendorReviewAction) {
    const client = vendorReviewClient();
    if (!client) {
      return;
    }
    setBusy(true);
    setNotice(null);
    const result = await reviewVendorProfile(client, {
      vendorProfileId: detail.id,
      action,
      reason,
      message,
      tier: action === 'approve' ? tier : null,
      items: action === 'request_info' ? items : [],
    });
    setBusy(false);
    setConfirming(null);
    if (!result.ok) {
      setNotice({ tone: 'error', text: result.error });
      return;
    }
    setNotice({ tone: 'ok', text: DONE_TEXT[action] });
    setItems([]);
    setMessage('');
    setReason('');
    await onChanged();
  }

  function confirmable(action: VendorReviewAction, label: string, confirmLabel: string, enabled: boolean) {
    const allowed = vendorActionAllowed(role, action);
    if (confirming === action) {
      return (
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || !enabled || !allowed} onClick={() => void act(action)}>
            {confirmLabel}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
            Cancel
          </Button>
        </div>
      );
    }
    return (
      <Button
        variant="secondary"
        disabled={busy || !enabled || !allowed}
        onClick={() => setConfirming(action)}
      >
        {label}
      </Button>
    );
  }

  const canApprove = vendorActionAllowed(role, 'approve');
  const canAsk = vendorActionAllowed(role, 'request_info');
  const status = detail.status;

  return (
    <section className="space-y-5 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <h2 className="text-sm font-extrabold">Decision</h2>

      {detail.review_reason && (status === 'needs_info' || status === 'rejected' || status === 'suspended') ? (
        <div className="rounded-xl bg-card-muted p-3 text-sm">
          <p className="font-semibold">
            {status === 'needs_info'
              ? 'What the vendor was asked'
              : status === 'rejected'
                ? 'Why this vendor was rejected'
                : 'Note on the suspension'}
          </p>
          <p className="mt-1 text-muted-foreground">{detail.review_reason}</p>
          {status === 'needs_info' && detail.review_items.length > 0 ? (
            <ul className="mt-2 list-disc pl-5 text-muted-foreground">
              {detail.review_items.map((code) => (
                <li key={code}>
                  {REQUEST_INFO_ITEMS.find((item) => item.code === code)?.label ?? code}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {!canApprove ? (
        <p className="text-sm text-muted-foreground">
          {canAsk
            ? 'Your role can ask the vendor for more information. It cannot approve, reject or suspend.'
            : 'Your role cannot take decisions.'}
        </p>
      ) : null}

      {status === 'pending_review' ? (
        <>
          {detail.can_see_sensitive ? (
            <div className="rounded-xl border border-border p-3 text-sm">
              {blockerLines.length === 0 ? (
                <p className="font-semibold">Everything is in. This vendor is ready to approve.</p>
              ) : (
                <>
                  <p className="font-semibold">Before you can approve</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
                    {blockerLines.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          ) : null}

          <div className="space-y-3">
            <Select
              label="Trust tier to give"
              hint="Follows what was checked. The top tier waits until there are completed jobs."
              value={tier}
              options={selectableTiers(detail.entity_type).map((value) => ({
                value,
                label: TIER_TEXT[value] ?? value,
              }))}
              onChange={(event) => setTier(event.target.value)}
            />
            {confirmable('approve', 'Approve', 'Yes, approve this vendor', blockers.length === 0)}
          </div>

          <div className="space-y-3 border-t border-border/60 pt-4">
            <p className="text-sm font-bold">Ask for more information</p>
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">What should the vendor fix?</legend>
              {REQUEST_INFO_ITEMS.map((item) => (
                <label key={item.code} className="flex min-h-11 items-center gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="size-5"
                    checked={items.includes(item.code)}
                    disabled={!canAsk || busy}
                    onChange={(event) =>
                      setItems((current) =>
                        event.target.checked
                          ? [...current, item.code]
                          : current.filter((code) => code !== item.code),
                      )
                    }
                  />
                  {item.label}
                </label>
              ))}
            </fieldset>
            <TextArea
              label="Message to the vendor"
              hint="The vendor will read this. Do not put phone numbers, ID numbers or emails here."
              error={messageProblem}
              value={message}
              maxLength={VENDOR_MESSAGE_MAX}
              disabled={!canAsk || busy}
              onChange={(event) => setMessage(event.target.value)}
            />
            <Button
              variant="secondary"
              disabled={!canAsk || busy || items.length === 0 || !messageOk}
              onClick={() => void act('request_info')}
            >
              Ask for more information
            </Button>
          </div>

          <div className="space-y-3 border-t border-border/60 pt-4">
            <p className="text-sm font-bold">Reject</p>
            <Input
              label="Reason (kept in our records, not sent)"
              value={reason}
              maxLength={500}
              disabled={!canApprove || busy}
              onChange={(event) => setReason(event.target.value)}
            />
            <TextArea
              label="Message to the vendor"
              error={messageProblem}
              value={message}
              maxLength={VENDOR_MESSAGE_MAX}
              disabled={!canApprove || busy}
              onChange={(event) => setMessage(event.target.value)}
            />
            {confirmable('reject', 'Reject', 'Yes, reject this vendor', reasonOk && messageOk)}
          </div>
        </>
      ) : null}

      {status === 'needs_info' ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            We are waiting for the vendor. It comes back to the queue when they send it in again.
          </p>
          <Input
            label="Reason to reject instead (kept in our records, not sent)"
            value={reason}
            maxLength={500}
            disabled={!canApprove || busy}
            onChange={(event) => setReason(event.target.value)}
          />
          <TextArea
            label="Message to the vendor"
            error={messageProblem}
            value={message}
            maxLength={VENDOR_MESSAGE_MAX}
            disabled={!canApprove || busy}
            onChange={(event) => setMessage(event.target.value)}
          />
          {confirmable('reject', 'Reject', 'Yes, reject this vendor', reasonOk && messageOk)}
        </div>
      ) : null}

      {status === 'approved' ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Suspending stops new leads at once. Jobs already agreed are not changed.
          </p>
          <Input
            label="Reason for the suspension (kept in our records)"
            value={reason}
            maxLength={500}
            disabled={!canApprove || busy}
            onChange={(event) => setReason(event.target.value)}
          />
          <TextArea
            label="Note for the vendor (optional)"
            error={messageProblem}
            value={message}
            maxLength={VENDOR_MESSAGE_MAX}
            disabled={!canApprove || busy}
            onChange={(event) => setMessage(event.target.value)}
          />
          {confirmable('suspend', 'Suspend', 'Yes, suspend this vendor', reasonOk && !messageProblem)}
        </div>
      ) : null}

      {status === 'suspended' ? (
        <div className="space-y-3">
          <Input
            label="Reason to lift the suspension (kept in our records)"
            value={reason}
            maxLength={500}
            disabled={!canApprove || busy}
            onChange={(event) => setReason(event.target.value)}
          />
          {confirmable('unsuspend', 'Lift the suspension', 'Yes, lift the suspension', reasonOk)}
        </div>
      ) : null}

      {status === 'rejected' ? (
        <p className="text-sm text-muted-foreground">
          This vendor was rejected. They can fix their profile and send it in again.
        </p>
      ) : null}

      {notice ? (
        <p
          role={notice.tone === 'error' ? 'alert' : 'status'}
          className={notice.tone === 'error' ? 'text-sm font-medium text-danger' : 'text-sm font-medium text-foreground'}
        >
          {notice.text}
        </p>
      ) : null}
    </section>
  );
}
