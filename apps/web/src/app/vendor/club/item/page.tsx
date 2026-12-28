import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Skeleton } from '@askalert/ui';
import { ClubItemView } from '../../../../components/club/item-view';

export const metadata: Metadata = {
  title: 'Ivy Club shipment',
};

export default function ClubItemPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-3xl" />}>
      <ClubItemView side="export" />
    </Suspense>
  );
}
