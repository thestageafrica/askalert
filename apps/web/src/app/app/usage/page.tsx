import type { Metadata } from 'next';
import { UsageView } from '../../../components/app/usage-view';

export const metadata: Metadata = {
  title: 'Buyer usage',
};

export default function UsagePage() {
  return <UsageView mode="buyer" />;
}
