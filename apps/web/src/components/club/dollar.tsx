'use client';

import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { clubCall, clubDay, clubRead, dollarQuoteSchema, dollars, type DollarQuote } from '../../lib/app/club';
import { money } from '../../lib/app/usage';

/** The charge in dollars with the naira it stands for, the rate and its date. */
export function DollarNote({ dollar }: { dollar: { usd_cents: number; naira_minor: number; rate_minor: number; rate_date: string } }) {
  return (
    <p className="rounded-xl bg-card-muted p-3 text-sm text-foreground">
      You will be charged <strong>{dollars(dollar.usd_cents)}</strong>. That is {money(dollar.naira_minor)}, processing fee included, at {money(dollar.rate_minor)} to the dollar, the rate of {clubDay(dollar.rate_date)}. Your bank may add its own charge.
    </p>
  );
}

/** Pay an order in dollars or naira. Nothing shows while the switch is off: the server then gives no quote. */
export function DollarChoice({ orderId }: { orderId: string }) {
  const [quote, setQuote] = useState<DollarQuote | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = () => clubRead(dollarQuoteSchema, 'club_dollar_quote', { p_order: orderId }).then(setQuote);
  useEffect(() => {
    void clubRead(dollarQuoteSchema, 'club_dollar_quote', { p_order: orderId }).then(setQuote);
  }, [orderId]);
  if (!quote) return null;
  const choose = async (on: boolean) => {
    const res = await clubCall('club_choose_dollars', { p_order: orderId, p_on: on });
    setNotice(res.error);
    await load();
  };
  return (
    <div className="space-y-2">
      {quote.chosen ? <DollarNote dollar={quote} /> : <p className="text-sm text-muted-foreground">{dollars(quote.usd_cents)} at {money(quote.rate_minor)} to the dollar, the rate of {clubDay(quote.rate_date)}. In naira that is {money(quote.naira_minor)}, processing fee included.</p>}
      <Button type="button" variant="secondary" onClick={() => void choose(!quote.chosen)}>{quote.chosen ? 'Pay in naira instead' : `Pay ${dollars(quote.usd_cents)} in dollars`}</Button>
      {quote.chosen ? <p className="text-sm font-semibold text-foreground">Dollars chosen for this order.</p> : null}
      {notice ? <p role="alert" className="text-sm font-semibold text-foreground">{notice}</p> : null}
    </div>
  );
}
