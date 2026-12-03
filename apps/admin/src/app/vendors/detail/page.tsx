'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button } from '@askalert/ui';
import { VendorReviewPage } from '../../../components/vendor-review/vendor-review-page';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function VendorDetailInner() {
  const search = useSearchParams();
  const id = search.get('id')?.trim() ?? '';

  if (!UUID.test(id)) {
    return (
      <div className="space-y-4">
        <p className="rounded-2xl border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
          This link has no vendor in it. Pick one from the queue.
        </p>
        <Button href="/vendors/" variant="secondary">
          Back to the queue
        </Button>
      </div>
    );
  }
  return <VendorReviewPage vendorId={id} />;
}

export default function VendorDetailPage() {
  return (
    <Suspense
      fallback={
        <div
          className="h-40 animate-pulse rounded-2xl border border-border bg-card-muted"
          aria-busy="true"
          aria-label="Loading vendor"
        />
      }
    >
      <VendorDetailInner />
    </Suspense>
  );
}
