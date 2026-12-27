import type { Metadata } from 'next';
import { SecurityView } from '../../../../components/auth/security-view';

export const metadata: Metadata = {
  title: 'Security',
};

export default function SecurityPage() {
  return <SecurityView />;
}
