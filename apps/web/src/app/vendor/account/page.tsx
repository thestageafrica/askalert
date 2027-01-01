import type { Metadata } from 'next';
import { Suspense } from 'react';
import { VendorAccountView } from '../../../components/vendor/vendor-account-view';

export const metadata: Metadata = {
  title: 'Account',
};

export default function VendorAccountPage() {
  return <Suspense fallback={null}><VendorAccountView /></Suspense>;
}
