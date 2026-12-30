'use client';

import { VendorFilter } from '../../components/vendor-review/vendor-records';
import { PaymentsConsole } from '../../components/payments/payments-console';

export default function PaymentsPage() {
  return <VendorFilter kind="payments"><PaymentsConsole /></VendorFilter>;
}
