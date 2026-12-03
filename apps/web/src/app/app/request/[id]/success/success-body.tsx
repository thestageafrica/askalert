'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Button } from '@askalert/ui';
import { AppHeader } from '../../../../../components/app/app-header';
import { useMockStore } from '../../../../../lib/app/mock-store';

export function SuccessBody({
  requestId,
  quoteId,
}: {
  requestId?: string | null;
  quoteId?: string | null;
} = {}) {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const { getRequest } = useMockStore();
  const id = requestId ?? params.id ?? 'req_shortlet_01';
  const selectedQuoteId = quoteId ?? search.get('quote');
  const request = getRequest(id);
  const quote =
    request?.quotes.find((item) => item.id === selectedQuoteId) ?? request?.quotes[0];

  return (
    <div>
      <AppHeader title="You’re booked" subtitle="Payment recorded for this demo." />
      <div className="space-y-5 px-4 pt-5">
        <div className="rounded-[1.5rem] border border-success/30 bg-success/10 p-5">
          <p className="text-sm font-semibold text-success">Success</p>
          <h2 className="mt-2 text-2xl font-extrabold tracking-tight text-foreground">
            {quote ? `Booked with ${quote.vendorAlias}` : 'Booking confirmed'}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            The later-release share you chose will go to the vendor after you confirm the job.
          </p>
        </div>
        <div className="flex flex-col gap-3">
          {request ? (
            <Button href={`/app/chat/open/?id=${encodeURIComponent(request.chatId)}`}>
              Open chat
            </Button>
          ) : null}
          <Button href="/app" variant="secondary">
            Back home
          </Button>
          <Link href="/app/requests" className="text-center text-sm font-semibold text-orange-text">
            See all requests
          </Link>
        </div>
      </div>
    </div>
  );
}
