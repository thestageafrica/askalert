'use client';

import { MockStoreProvider } from '../../../lib/app/mock-store';
import { VendorAccountView } from '../../../components/vendor/vendor-account-view';

export default function VendorAccountPage() {
  return (
    <MockStoreProvider storageKey="askalert.mock.vendor.v1">
      <VendorAccountView />
    </MockStoreProvider>
  );
}
