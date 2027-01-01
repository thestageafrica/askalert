import type { Metadata } from 'next';
import { Suspense } from 'react';
import { VendorProfileView } from '../../../components/vendor/profile/vendor-profile-view';

export const metadata: Metadata = {
  title: 'Your profile',
};

export default function VendorProfilePage() {
  return <Suspense fallback={null}><VendorProfileView /></Suspense>;
}
