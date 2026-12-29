import type { Metadata } from 'next';
import { BecomeVendorView } from '../../../components/app/become-vendor-view';

export const metadata: Metadata = {
  title: 'Become a vendor',
  description: 'Get matched requests from buyers in Lekki and Victoria Island. Free to join.',
};

export default function BecomeVendorPage() {
  return <BecomeVendorView />;
}
