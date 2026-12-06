'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { VendorChatView } from '../../../../components/vendor/vendor-chat-view';

function VendorChatOpenBody() {
  const params = useSearchParams();
  const conversationId = params.get('id') ?? '';
  return <VendorChatView conversationId={conversationId} />;
}

export default function VendorChatOpenPage() {
  return (
    <Suspense
      fallback={
        <div className="p-4" aria-busy="true">
          <div className="h-40 animate-pulse rounded-2xl bg-card-muted" />
        </div>
      }
    >
      <VendorChatOpenBody />
    </Suspense>
  );
}
