'use client';

import { useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { revealGuarantorPhone, type VendorDetail } from '@askalert/db';
import { identityCheckText, vendorReviewClient } from '../../lib/vendor-review';

/** ID number (last 4 only), face check result and guarantor. Hidden from read_only by the database. */
export function IdentitySection({ detail }: { detail: VendorDetail }) {
  const [reason, setReason] = useState('');
  const [phone, setPhone] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  return (
    <section className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <h2 className="text-sm font-extrabold">Identity</h2>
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
        <div className="flex justify-between gap-3 py-2">
          <dt className="text-muted-foreground">Check with Bytid</dt>
          <dd className="text-right font-semibold">{detail.identity_check_enabled ? 'On' : 'Off'}</dd>
        </div>
      </dl>
      <p className="mt-2 text-sm text-muted-foreground">
        The full ID number is never shown here. Compare the photos with the name on the profile.
      </p>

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
              <Button
                variant="secondary"
                disabled={busy || reason.trim().length < 5}
                onClick={() => void reveal()}
              >
                Show full number
              </Button>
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
