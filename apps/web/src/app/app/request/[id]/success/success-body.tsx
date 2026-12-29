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
      <AppHeader title="You’re booked" subtitle="Your vendor has been told." />
      <div className="space-y-5 px-4 pt-5">
        <div role="status" className="plans-rise rounded-[1.5rem] border border-success/30 bg-success/10 p-5">
          <h2 className="text-2xl font-extrabold tracking-tight text-foreground">
            {quote ? `Booked with ${quote.vendorAlias}` : 'Booking confirmed'}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            What happens now:
          </p>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-foreground">
            <li>Agree the last details in the chat.</li>
            <li>The vendor does the job.</li>
            <li>You confirm it is done, then rate it.</li>
          </ol>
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
