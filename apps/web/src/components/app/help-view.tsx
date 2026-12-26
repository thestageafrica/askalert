'use client';

import { Button } from '@askalert/ui';
import { useMode } from '../../lib/auth/mode-provider';

const FAQ_ITEMS = [
  {
    q: 'How long do quotes take?',
    a: 'Most Lekki requests receive first quotes within 1 to 2 hours during business hours.',
  },
  {
    q: 'How does an inspection visit work?',
    a: 'You pay the inspection visit fee on AskAlert first, receive a 4-digit check-in code for the vendor, and then approve or decline their itemised quote. If you approve, the visit fee is credited toward the job total.',
  },
  {
    q: 'Are my phone number and address private?',
    a: 'Yes. AskAlert masks contact details in chat until payment. Once a booking is paid, phone numbers can be shared; emails, handles and links stay hidden.',
  },
];

export function HelpView() {
  const { mode } = useMode();

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Support</p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Help and support</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Plain answers below. For anything else, send it to our Lagos operations desk.
        </p>
      </div>

      <section aria-labelledby="faq-heading" className="space-y-3">
        <h2 id="faq-heading" className="text-base font-extrabold text-foreground">
          Common questions
        </h2>
        {FAQ_ITEMS.map((item) => (
          <details
            key={item.q}
            className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm"
          >
            <summary className="cursor-pointer text-sm font-bold text-foreground">
              {item.q}
            </summary>
            <p className="mt-2 text-sm text-muted-foreground">{item.a}</p>
          </details>
        ))}
      </section>

      <Button className="min-h-11" href={mode === 'vendor' ? '/vendor/disputes/?new=1' : '/app/disputes/?new=1'}>
        Open Dispute/Support
      </Button>
    </div>
  );
}
