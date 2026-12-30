'use client';

import { RecordCode, RecordPeople } from '../record-code';
import { PaymentsList } from '../payments/payment-links';

import { useCallback, useEffect, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import {
  canViewVendorFiles,
  daysWaiting,
  getVendorDetail,
  listVendorFiles,
  vendorStatusLabel,
  type VendorDetail,
  type VendorFileRow,
} from '@askalert/db';
import { useAdminAuth } from '../../lib/admin-auth';
import { useAdminStore } from '../../lib/admin-store';
import { daysWaitingText, statusChipClass, vendorReviewClient } from '../../lib/vendor-review';
import { OnThisPage } from '../on-this-page';
import { ChecklistSection } from './checklist-section';
import { DecisionSection } from './decision-section';
import { FilesSection } from './files-section';
import { IdentitySection } from './identity-section';
import { Gate } from '../gate';
import { ListingCheck } from './listing-check';
import { ProfileSection } from './profile-section';
import { WorkPhotosSection } from './work-photos-section';

/** One vendor, start to finish: profile, identity, files, checklist, decision. */
export function VendorReviewPage({ vendorId }: { vendorId: string }) {
  const { role } = useAdminStore();
  const { user } = useAdminAuth();
  const [detail, setDetail] = useState<VendorDetail | null>(null);
  const [files, setFiles] = useState<VendorFileRow[] | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [configured, setConfigured] = useState(true);

  const filesAllowed = canViewVendorFiles(role);

  const load = useCallback(async () => {
    const client = vendorReviewClient();
    if (!client) {
      setConfigured(false);
      return;
    }
    const result = await getVendorDetail(client, vendorId);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setDetail(result.value);
    if (filesAllowed) {
      const list = await listVendorFiles(client, vendorId);
      setFiles(list.ok ? list.value : []);
      setFilesError(list.ok ? null : list.error);
    }
  }, [vendorId, filesAllowed]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!configured) {
    return (
      <p className="rounded-2xl border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
        This build is not connected to Supabase, so there is no real vendor to show.
      </p>
    );
  }

  if (error) {
    return (
      <div className="space-y-4">
        <p role="alert" className="rounded-2xl border border-danger/40 bg-card p-4 text-sm text-danger">
          {error}
        </p>
        <Button href="/vendors/" variant="secondary">
          Back to the queue
        </Button>
      </div>
    );
  }

  if (!detail) {
    return <div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />;
  }

  const waiting =
    detail.status === 'pending_review'
      ? daysWaitingText(daysWaiting(detail.submitted_at, new Date()))
      : null;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor review</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight">
          {detail.business_name || detail.display_name} <RecordCode id={vendorId} /> <RecordPeople id={vendorId} />
        </h1>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span
            className={cn(
              'rounded-full px-2.5 py-1 text-xs font-bold',
              statusChipClass(detail.status),
            )}
          >
            {vendorStatusLabel(detail.status)}
          </span>
          {waiting ? <span>{waiting}</span> : null}
        </p>
      </div>

      <OnThisPage>
      <PaymentsList kind="vendor" id={vendorId} />
      <ProfileSection detail={detail} />
      <Gate rpc="admin_save_found_place"><ListingCheck vendorId={detail.id} /></Gate>
      <IdentitySection detail={detail} role={role} onChanged={load} />
      {filesAllowed ? <FilesSection files={files} error={filesError} /> : null}
      <WorkPhotosSection vendorId={vendorId} />
      <ChecklistSection detail={detail} role={role} userId={user?.id ?? null} onChanged={load} />
      <DecisionSection detail={detail} role={role} onChanged={load} />
      </OnThisPage>

      <Button href="/vendors/" variant="secondary">
        Back to the queue
      </Button>
    </div>
  );
}
