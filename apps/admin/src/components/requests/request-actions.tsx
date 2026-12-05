'use client';

import { useEffect, useState } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import {
  BUYER_MESSAGE_MAX,
  NOT_LIVE_TEXT,
  REQUEST_REASON_MAX,
  inspectionStateLabel,
  listVendorQueue,
  requestActionAllowed,
  runRequestAction,
  type RequestAction,
  type RequestActionInput,
  type RequestDetail,
} from '@askalert/db';
import { useAdminStore } from '../../lib/admin-store';
import { requestAdminClient } from '../../lib/request-admin';
import { vendorReviewClient } from '../../lib/vendor-review';

type VendorChoice = { id: string; name: string };

type Props = {
  detail: RequestDetail;
  /** Called after an action worked, so the screen shows the new state. */
  onDone: () => void;
};

const OPEN_MISSION = new Set(['DRAFT', 'CLARIFYING', 'SEARCHING', 'OUTREACH', 'COLLECTING', 'RANKING', 'AWAITING_USER']);

/** The eight things an admin can do to a request. Each one is checked again in the database. */
export function RequestActions({ detail, onDone }: Props) {
  const { role } = useAdminStore();
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [confirming, setConfirming] = useState<RequestAction | null>(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [count, setCount] = useState(1);
  const [vendors, setVendors] = useState<VendorChoice[]>([]);
  const [vendorId, setVendorId] = useState('');
  const [bookingId, setBookingId] = useState('');

  const canAct = (action: RequestAction) => requestActionAllowed(role, action);
  const anyAllowed = (['nudge', 'message_buyer', 'cancel'] as const).some(canAct);
  const open =
    detail.request_status !== 'cancelled' &&
    detail.request_status !== 'closed' &&
    (detail.mission === null || OPEN_MISSION.has(detail.mission.status));
  const moveable = detail.inspections.filter((visit) => visit.can_reassign);

  const mayPickVendors = requestActionAllowed(role, 'add_vendor');

  useEffect(() => {
    if (!mayPickVendors) {
      return;
    }
    const client = vendorReviewClient();
    if (!client) {
      return;
    }
    let cancelled = false;
    void listVendorQueue(client, { status: 'approved', entityType: null, category: null, area: null }).then((result) => {
      if (cancelled || !result.ok) {
        return;
      }
      setVendors(result.value.map((row) => ({ id: row.id, name: row.business_name || row.display_name })));
    });
    return () => {
      cancelled = true;
    };
  }, [mayPickVendors]);

  const run = async (input: RequestActionInput) => {
    const client = requestAdminClient();
    if (!client) {
      setNotice({ tone: 'error', text: 'This build is not connected to Supabase.' });
      return;
    }
    setBusy(input.action);
    setNotice(null);
    const result = await runRequestAction(client, input);
    setBusy(null);
    setConfirming(null);
    if (!result.ok) {
      setNotice({ tone: 'error', text: result.error });
      return;
    }
    setNotice({ tone: 'ok', text: result.value });
    if (input.action === 'message_buyer') {
      setMessage('');
    } else {
      setReason('');
    }
    onDone();
  };

  const vendorOptions = [
    { value: '', label: 'Choose a vendor' },
    ...vendors.map((vendor) => ({ value: vendor.id, label: vendor.name })),
  ];

  if (!anyAllowed) {
    return (
      <section className="rounded-2xl border border-border bg-card p-4" aria-labelledby="actions-title">
        <h2 id="actions-title" className="text-base font-extrabold">
          Actions
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Your role can view this request. It cannot act on it.
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-4 rounded-2xl border border-border bg-card p-4" aria-labelledby="actions-title">
      <h2 id="actions-title" className="text-base font-extrabold">
        Actions
      </h2>

      {notice ? (
        <p
          role={notice.tone === 'error' ? 'alert' : 'status'}
          className={
            notice.tone === 'error'
              ? 'rounded-xl border border-danger/40 p-3 text-sm text-danger'
              : 'rounded-xl border border-success/40 bg-success/10 p-3 text-sm text-foreground'
          }
        >
          {notice.text}
        </p>
      ) : null}

      {!open ? (
        <p className="rounded-xl bg-card-muted p-3 text-sm text-muted-foreground">
          This request is finished. Only messages to the buyer are possible.
        </p>
      ) : null}

      {canAct('message_buyer') ? (
        <div className="space-y-2">
          <h3 className="text-sm font-bold">Update the buyer</h3>
          {detail.can_message_in_app ? (
            <>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">Message (no phone numbers or emails)</span>
                <textarea
                  className="min-h-24 w-full rounded-xl border border-border bg-surface p-3 text-base text-navy-900 dark:bg-navy-900 dark:text-surface"
                  value={message}
                  maxLength={BUYER_MESSAGE_MAX}
                  onChange={(event) => setMessage(event.target.value)}
                />
              </label>
              <Button
                type="button"
                loading={busy === 'message_buyer'}
                onClick={() => void run({ action: 'message_buyer', requestId: detail.id, message })}
              >
                Update the buyer
              </Button>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              This buyer is on WhatsApp. Messages go through the desk, so nothing is sent from here.{' '}
              <a
                className="font-semibold text-orange-text underline"
                href={detail.desk_thread_id ? `/whatsapp/?thread=${encodeURIComponent(detail.desk_thread_id)}` : '/whatsapp/'}
              >
                Open the WhatsApp desk
              </a>
            </p>
          )}
        </div>
      ) : null}

      {canAct('nudge') && open ? (
        <div className="space-y-3 border-t border-border pt-4">
          <h3 className="text-sm font-bold">Vendors</h3>
          {!detail.leads_live ? (
            <p className="rounded-xl bg-card-muted p-3 text-sm text-muted-foreground">
              {NOT_LIVE_TEXT} These buttons save a note in the request history. Nothing is sent to vendors.
            </p>
          ) : null}
          <Input
            label="Reason (needed to add a vendor)"
            value={reason}
            maxLength={REQUEST_REASON_MAX}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="flex flex-wrap items-end gap-2">
            <Button
              type="button"
              variant="secondary"
              loading={busy === 'nudge'}
              onClick={() => void run({ action: 'nudge', requestId: detail.id, reason })}
            >
              Nudge vendors
            </Button>
            <div className="w-24">
              <Input
                label="By how many"
                type="number"
                min={1}
                max={10}
                value={count}
                onChange={(event) => {
                  const next = Number.parseInt(event.target.value, 10);
                  setCount(Number.isFinite(next) ? Math.min(10, Math.max(1, next)) : 1);
                }}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              loading={busy === 'widen'}
              onClick={() => void run({ action: 'widen', requestId: detail.id, count, reason })}
            >
              Widen search
            </Button>
            <Button
              type="button"
              variant="secondary"
              loading={busy === 'narrow'}
              onClick={() => void run({ action: 'narrow', requestId: detail.id, count, reason })}
            >
              Narrow search
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            The search can reach up to {detail.vendor_cap} vendors on this buyer&apos;s plan.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-56 flex-1">
              <Select
                label="Add a vendor by hand"
                value={vendorId}
                options={vendorOptions}
                onChange={(event) => setVendorId(event.target.value)}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              disabled={vendorId === ''}
              loading={busy === 'add_vendor'}
              onClick={() => void run({ action: 'add_vendor', requestId: detail.id, vendorProfileId: vendorId, reason })}
            >
              Add vendor
            </Button>
          </div>
        </div>
      ) : null}

      {canAct('reassign_inspection') && moveable.length > 0 ? (
        <div className="space-y-3 border-t border-border pt-4">
          <h3 className="text-sm font-bold">Move a site visit to another vendor</h3>
          <Select
            label="Visit"
            value={bookingId}
            options={[
              { value: '', label: 'Choose a visit' },
              ...moveable.map((visit) => ({
                value: visit.id,
                label: `${visit.service_slug} · ${visit.vendor_name ?? 'No vendor'} · ${inspectionStateLabel(visit.state)}`,
              })),
            ]}
            onChange={(event) => setBookingId(event.target.value)}
          />
          <Select
            label="New vendor (must be approved and ID-verified)"
            value={vendorId}
            options={vendorOptions}
            onChange={(event) => setVendorId(event.target.value)}
          />
          <Input
            label="Reason"
            value={reason}
            maxLength={REQUEST_REASON_MAX}
            onChange={(event) => setReason(event.target.value)}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={bookingId === '' || vendorId === ''}
            loading={busy === 'reassign_inspection'}
            onClick={() =>
              void run({ action: 'reassign_inspection', bookingId, vendorProfileId: vendorId, reason })
            }
          >
            Move the visit
          </Button>
        </div>
      ) : null}

      {canAct('cancel') && open ? (
        <div className="space-y-3 border-t border-border pt-4">
          <h3 className="text-sm font-bold">Stop this request</h3>
          <Input
            label="Reason (kept inside the team)"
            value={reason}
            maxLength={REQUEST_REASON_MAX}
            onChange={(event) => setReason(event.target.value)}
          />
          {confirming === 'cancel' || confirming === 'close_unmet' ? (
            <div className="space-y-2 rounded-xl border border-danger/40 p-3">
              <p className="text-sm">
                {confirming === 'cancel'
                  ? 'Cancel this request? The buyer and the vendors who were asked will be told.'
                  : 'Close this request as unmet demand? It is saved so we can add vendors for it.'}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  loading={busy === confirming}
                  onClick={() => void run({ action: confirming, requestId: detail.id, reason })}
                >
                  {confirming === 'cancel' ? 'Yes, cancel it' : 'Yes, close it'}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setConfirming(null)}>
                  Not now
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" onClick={() => setConfirming('cancel')}>
                Cancel request
              </Button>
              <Button type="button" variant="secondary" onClick={() => setConfirming('close_unmet')}>
                Close as unmet demand
              </Button>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
