import { Suspense } from 'react';
import { AskVendorView } from '../../../components/app/ask-vendor-view';

export default function AskVendorPage() {
  return (
    <Suspense fallback={null}>
      <AskVendorView />
    </Suspense>
  );
}
