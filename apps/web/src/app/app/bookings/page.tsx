import type { Metadata } from 'next';
import { BookingsView } from '../../../components/app/bookings-view';

export const metadata: Metadata = {
  title: 'Bookings — AskAlert',
};

export default function BookingsPage() {
  return <BookingsView />;
}
