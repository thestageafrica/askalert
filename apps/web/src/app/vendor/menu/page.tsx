import type { Metadata } from 'next';
import { VendorMenuView } from '../../../components/vendor/vendor-menu-view';

export const metadata: Metadata = {
  title: 'Menu',
};

export default function VendorMenuPage() {
  return <VendorMenuView />;
}
