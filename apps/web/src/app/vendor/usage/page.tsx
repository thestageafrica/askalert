import type { Metadata } from 'next';
import { UsageView } from '../../../components/app/usage-view';

export const metadata: Metadata = {
  title: 'Vendor usage',
};

export default function VendorUsagePage() {
  return <UsageView mode="vendor" />;
}
