import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BookVendor } from '../../../components/app/book-vendor';

export const metadata: Metadata = { title: 'Book a vendor' };

export default function BookPage() {
  return (
    <Suspense>
      <BookVendor />
    </Suspense>
  );
}
