import type { Metadata } from 'next';
import { Suspense } from 'react';
import { VendorJoin } from '../../components/public/vendor-join';

export const metadata: Metadata = { title: 'Get jobs in Lagos with AskAlert', robots: { index: false, follow: false } };

export default function JoinPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background" />}>
      <VendorJoin />
    </Suspense>
  );
}
