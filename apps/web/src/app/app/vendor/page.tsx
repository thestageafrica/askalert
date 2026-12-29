'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { VendorCardSkeleton } from '../../../components/vendor-card/vendor-card';
import { VendorPageView } from '../../../components/vendor-card/vendor-page-view';

function Body() {
  return <VendorPageView vendorId={useSearchParams().get('id') ?? ''} />;
}

export default function VendorPage() {
  return (
    <Suspense fallback={<div className="p-4"><VendorCardSkeleton /></div>}>
      <Body />
    </Suspense>
  );
}
