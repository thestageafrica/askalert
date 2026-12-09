import type { Metadata } from 'next';
import { InvoicesView } from '../../../components/app/invoices-view';

export const metadata: Metadata = {
  title: 'Invoices & receipts',
};

export default function VendorInvoicesPage() {
  return <InvoicesView mode="vendor" />;
}
