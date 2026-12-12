import type { Metadata } from 'next';
import { PayoutAccountView } from '../../../../components/vendor/payout-account-view';

export const metadata: Metadata = {
  title: 'Payout account',
};

export default function VendorPayoutAccountPage() {
  return <PayoutAccountView />;
}
