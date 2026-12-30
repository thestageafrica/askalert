import { Suspense } from 'react';
import { SendAgain } from '../../../../components/request-flow/send-again';

export default function SendAgainPage() {
  return (
    <Suspense fallback={<div className="mt-6 h-40 rounded-2xl bg-card-muted motion-safe:animate-pulse" aria-busy="true" />}>
      <SendAgain />
    </Suspense>
  );
}
