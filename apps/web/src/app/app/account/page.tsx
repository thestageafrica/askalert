import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BuyerAccountView } from '../../../components/app/account-view';

export const metadata: Metadata = {
  title: 'Account',
};

export default function AccountPage() {
  return <Suspense fallback={null}><BuyerAccountView /></Suspense>;
}
