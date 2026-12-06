import type { Metadata } from 'next';
import { CreditsView } from '../../../components/app/credits-view';

export const metadata: Metadata = {
  title: 'Credits',
};

export default function VendorCreditsPage() {
  return <CreditsView mode="vendor" />;
}
