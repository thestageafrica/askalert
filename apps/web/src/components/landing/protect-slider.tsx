import { Card, Section } from '@askalert/ui';

/** No amounts here: an example with the vendor's share in it would show the commission rate to a buyer. */
const STEPS = [
  { title: 'You see the full price first', text: 'The invoice shows the job, any fee and VAT before you pay.' },
  { title: 'You pay AskAlert once', text: 'Card, bank transfer or USSD, through Flutterwave.' },
  { title: 'The vendor does the work', text: 'You confirm it in the app when the job is done.' },
  { title: 'AskAlert pays the vendor', text: 'If something goes wrong, open a dispute and a person looks at it.' },
];

export function ProtectSlider() {
  return (
    <Section
      id="protect"
      eyebrow="Payments"
      title="Pay once. Vendors get paid fairly."
      description="You pay AskAlert through Flutterwave. AskAlert pays the vendor. AskAlert is not a bank."
      className="scroll-mt-24"
    >
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[0.95fr_1.05fr] lg:items-stretch">
        <div className="space-y-4">
          <Card className="bg-navy-950 text-surface dark:bg-navy-900">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-400">
              Paid on AskAlert
            </p>
            <h3 className="mt-3 text-2xl font-extrabold tracking-tight">
              Clear money on every booking.
            </h3>
            <p className="mt-3 text-sm leading-relaxed text-surface/75">
              You pay the full job total in one payment to AskAlert, and AskAlert pays the vendor
              their share. Bookings only advance after server verification.
            </p>
            <ul className="mt-5 space-y-3 text-sm text-surface/80">
              {[
                'One checkout — no surprise fees in the browser',
                'A receipt for every payment, kept in your account',
                'Your contact stays private until payment',
              ].map((item) => (
                <li key={item} className="flex gap-2">
                  <span className="mt-1 size-1.5 shrink-0 rounded-full bg-orange-500" aria-hidden />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <Card className="flex flex-col p-6 sm:p-8">
          <p className="text-sm font-bold text-foreground">How it works</p>
          <ol className="mt-5 space-y-5">
            {STEPS.map((step, i) => (
              <li key={step.title} className="flex gap-4">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-orange-500 text-sm font-extrabold text-navy-950" aria-hidden>{i + 1}</span>
                <div>
                  <p className="font-bold text-foreground">{step.title}</p>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{step.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </Section>
  );
}
