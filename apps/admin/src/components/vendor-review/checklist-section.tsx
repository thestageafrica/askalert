'use client';

import { useState } from 'react';
import { Input } from '@askalert/ui';
import {
  canTickReviewChecks,
  reviewCheckLabel,
  reviewCheckNeeds,
  setVendorCheck,
  type AdminUiRole,
  type VendorDetail,
  type VendorReviewCheckRow,
} from '@askalert/db';
import { formatWhen, labelForSlug, vendorReviewClient } from '../../lib/vendor-review';

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function serviceName(ref: string): string {
  return ref
    .split('/')
    .map(labelForSlug)
    .join(' · ');
}

function recordedText(check: VendorReviewCheckRow, me: string | null): string {
  const who = check.recorded_by && check.recorded_by === me ? 'you' : 'another admin';
  const detail =
    typeof check.data.call_date === 'string'
      ? ` Called on ${check.data.call_date}.`
      : typeof check.data.licence_number === 'string'
        ? ` Licence number ${check.data.licence_number}.`
        : '';
  return `Ticked by ${who} on ${formatWhen(check.recorded_at)}.${detail}`;
}

/**
 * What the reviewer has checked by hand. Each tick records who and when.
 * Approve stays blocked until every required item is ticked.
 */
export function ChecklistSection({
  detail,
  role,
  userId,
  onChanged,
}: {
  detail: VendorDetail;
  role: AdminUiRole;
  userId: string | null;
  onChanged: () => Promise<void>;
}) {
  const [callDate, setCallDate] = useState(today());
  const [licenceNumber, setLicenceNumber] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!detail.can_see_sensitive) {
    return null;
  }

  const ticked = new Map((detail.checks ?? []).map((check) => [check.check_key, check]));
  const editable = canTickReviewChecks(role) && detail.status === 'pending_review';

  async function toggle(key: string, next: boolean) {
    const client = vendorReviewClient();
    if (!client) {
      return;
    }
    const needs = reviewCheckNeeds(key);
    setNotice(null);
    setBusyKey(key);
    const result = await setVendorCheck(client, {
      vendorProfileId: detail.id,
      key,
      done: next,
      callDate: needs === 'call_date' ? callDate : undefined,
      licenceNumber: needs === 'licence_number' ? (licenceNumber[key] ?? '').trim() : undefined,
    });
    setBusyKey(null);
    if (!result.ok) {
      setNotice(result.error);
      return;
    }
    await onChanged();
  }

  return (
    <section className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <h2 className="text-sm font-extrabold">Review checklist</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {editable
          ? 'Open the files, then tick each item you have checked yourself. Every tick is recorded.'
          : 'This is what was checked. Only super admin and operations can tick items, while the vendor is waiting for review.'}
      </p>

      <ul className="mt-3 space-y-4">
        {detail.required_checks.map((key) => {
          const done = ticked.get(key);
          const needs = reviewCheckNeeds(key);
          const inputId = `check-${key}`;
          return (
            <li key={key} className="space-y-2">
              <label className="flex min-h-11 items-start gap-3 text-sm" htmlFor={inputId}>
                <input
                  id={inputId}
                  type="checkbox"
                  className="mt-0.5 size-5"
                  checked={Boolean(done)}
                  disabled={!editable || busyKey === key}
                  onChange={(event) => void toggle(key, event.target.checked)}
                />
                <span>
                  <span className="block font-semibold">{reviewCheckLabel(key, serviceName)}</span>
                  {done ? (
                    <span className="block text-muted-foreground">{recordedText(done, userId)}</span>
                  ) : null}
                </span>
              </label>
              {editable && !done && needs === 'call_date' ? (
                <div className="pl-8">
                  <Input
                    label="Date you called the guarantor"
                    type="date"
                    max={today()}
                    value={callDate}
                    onChange={(event) => setCallDate(event.target.value)}
                  />
                </div>
              ) : null}
              {editable && !done && needs === 'licence_number' ? (
                <div className="pl-8">
                  <Input
                    label="Licence number"
                    value={licenceNumber[key] ?? ''}
                    maxLength={60}
                    onChange={(event) =>
                      setLicenceNumber((current) => ({ ...current, [key]: event.target.value }))
                    }
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {notice ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
