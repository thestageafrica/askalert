import { Button } from '@askalert/ui';
import { vendorChatHref } from '../../lib/app/static-nav';

export type SentKind = 'price' | 'price_updated' | 'visit';

const WORDS: Readonly<Record<SentKind, { title: string; next: string }>> = {
  price: { title: 'Your price is with the buyer', next: 'They may be comparing a few vendors. We tell you as soon as they choose, or ask something.' },
  price_updated: { title: 'Your new price is with the buyer', next: 'They see it as updated. We tell you as soon as they choose, or ask something.' },
  visit: { title: 'Your visit offer is with the buyer', next: 'We tell you as soon as they accept. You get the address once the visit is booked.' },
};

/** What a vendor sees right after sending: that it worked, and what happens next. */
export function QuoteSent({ kind, amount, chatId, onClose }: { kind: SentKind; amount: string; chatId?: string; onClose: () => void }) {
  const words = WORDS[kind];
  return (
    <section role="status" className="plans-rise mt-4 rounded-[1.5rem] border border-orange-500/40 bg-orange-500/10 p-4">
      <p className="text-lg font-extrabold text-foreground">{words.title}</p>
      <p className="mt-1 text-2xl font-extrabold tabular-nums text-foreground">{amount}</p>
      <p className="mt-2 text-sm text-foreground">{words.next}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {chatId ? <Button href={vendorChatHref(chatId)} className="min-h-11">Open chat</Button> : null}
        <Button type="button" variant="ghost" className="min-h-11" onClick={onClose}>Close</Button>
      </div>
    </section>
  );
}
