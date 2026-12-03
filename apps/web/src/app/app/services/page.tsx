import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ServicesView } from '../../../components/app/services-view';

export const metadata: Metadata = {
  title: 'All services',
  description: 'Browse every live service on AskAlert and start a request.',
};

export default function ServicesPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-3 p-4 lg:p-0" aria-busy="true" aria-label="Loading services">
          {[0, 1, 2].map((slot) => (
            <div key={slot} className="h-28 animate-pulse rounded-[1.4rem] bg-card-muted" />
          ))}
        </div>
      }
    >
      <ServicesView />
    </Suspense>
  );
}
