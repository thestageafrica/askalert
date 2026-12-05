import type { Metadata } from 'next';
import { PaymentReturnView } from '../../../../components/app/payment-return-view';

export const metadata: Metadata = {
  title: 'Payment return',
};

type Search = { payment?: string; booking?: string };

export default async function PaymentReturnPage({
  searchParams,
}: {
  searchParams: Promise<Search> | Search;
}) {
  const params = await Promise.resolve(searchParams);
  return (
    <PaymentReturnView
      paymentId={typeof params.payment === 'string' ? params.payment : null}
      bookingId={typeof params.booking === 'string' ? params.booking : null}
    />
  );
}
