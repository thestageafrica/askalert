import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PrizeDraws } from '../../components/public/prize-draws';

export const metadata: Metadata = { title: 'Results and terms', robots: { index: false } };

export default function PrizeDrawPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background" />}>
      <PrizeDraws />
    </Suspense>
  );
}
