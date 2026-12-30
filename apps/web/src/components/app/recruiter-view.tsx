'use client';

/** For someone who brings vendors: their link, how many joined, and each reward by its reference. */
import { useCallback, useEffect, useState } from 'react';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { Button, Skeleton } from '@askalert/ui';
import { AppHeader } from './app-header';
import { clubCall as call, clubLoad } from '../../lib/app/club';
import { recruiterSchema, rewardWords, type Recruiter } from '../../lib/app/recruiter';
import { inviteWords, joinLink } from '../../lib/vendor/vendor-invite';
import { waShare } from '../../lib/plug/my-code';

const card = 'space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-5';
const money = (minor: number) => formatNaira(createMoney(minor));
const words = (slug: string) => slug.replaceAll('-', ' ').replace(/^./, (c) => c.toUpperCase());

type Data = Exclude<Recruiter, { state: 'closed' }>;

function Rules({ data }: { data: Data }) {
  return (
    <section className={card} aria-labelledby="recruiter-rules">
      <h2 id="recruiter-rules" className="text-base font-extrabold text-foreground">How it works</h2>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-foreground">
        <li>Share your link with vendors you know. We never contact them for you.</li>
        <li>You earn when a vendor who used your link is approved and finishes a first paid job.</li>
        <li>We pay after the warranty time of that job. A refund or a lost dispute before then cancels the reward.</li>
        {data.reward_minor > 0 ? <li>Each vendor: {money(data.reward_minor)}.</li> : null}
        {data.amounts.map((a) => <li key={a.category}>{words(a.category)}: {money(a.amount_minor)}.</li>)}
        <li>The most you can earn in a month is {money(data.month_cap_minor)}.</li>
        {data.tax_percent > 0 ? <li>We take out {data.tax_percent}% withholding tax.</li> : null}
      </ul>
    </section>
  );
}

function Join({ data, onDone }: { data: Data; onDone: () => Promise<void> }) {
  const [tick, setTick] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const terms = data.terms;
  if (!terms) return null;
  const join = async () => {
    setBusy(true);
    const { error } = await call('recruiter_join', { p_version: terms.version, p_accept: tick });
    setBusy(false);
    if (error) setProblem('We could not start this. Reload the page and try again.');
    else await onDone();
  };
  return (
    <section className={card} aria-labelledby="recruiter-terms">
      <h2 id="recruiter-terms" className="text-base font-extrabold text-foreground">Terms</h2>
      <div tabIndex={0} role="region" aria-labelledby="recruiter-terms" className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-xl border border-border bg-background p-3 text-sm text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">{terms.body}</div>
      <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-foreground">
        <input type="checkbox" checked={tick} onChange={(event) => setTick(event.target.checked)} className="h-5 w-5 accent-orange-500" />
        I have read these terms and I accept them.
      </label>
      {problem ? <p role="alert" className="text-sm font-semibold text-foreground">{problem}</p> : null}
      <Button type="button" className="min-h-11 w-full" disabled={!tick} loading={busy} onClick={() => void join()}>Get my link</Button>
    </section>
  );
}

function Dashboard({ data }: { data: Data }) {
  const [notice, setNotice] = useState('');
  const paid = data.rewards.filter((r) => r.status === 'paid').reduce((n, r) => n + r.net_minor, 0);
  const copy = (code: string) => void navigator.clipboard.writeText(joinLink(code)).then(() => setNotice('Copied.'), () => setNotice('Could not copy. Use WhatsApp instead.'));
  return (
    <>
      {data.state === 'stopped' ? <p className={card}>Your link has been stopped. Rewards you already earned are still paid.</p> : null}
      {data.state === 'paused' ? <p className={card}>New rewards are paused for now. Your list below stays the same.</p> : null}
      {data.code ? (
        <section className={card} aria-labelledby="recruiter-link">
          <h2 id="recruiter-link" className="text-base font-extrabold text-foreground">Your link</h2>
          <p className="break-all rounded-xl bg-card-muted px-3 py-2 text-sm font-semibold text-foreground">{joinLink(data.code)}</p>
          <p className="text-xs text-muted-foreground">Your code: {data.code}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => copy(data.code ?? '')}>Copy link</Button>
            <Button variant="secondary" href={waShare(inviteWords(data.code))} target="_blank" rel="noopener noreferrer">WhatsApp</Button>
          </div>
          <p role="status" className="text-sm font-semibold text-foreground">{notice}</p>
        </section>
      ) : null}
      <dl className="grid grid-cols-3 gap-2 text-center">
        {[['Signed up', String(data.signed_up)], ['Approved', String(data.approved)], ['Paid to you', money(paid)]].map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-border/60 bg-card p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-base font-extrabold tabular-nums text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {data.bank_ready ? null : (
        <section className={card}>
          <h2 className="text-base font-extrabold text-foreground">Where should we pay you?</h2>
          <p className="text-sm text-muted-foreground">Add your bank account in the vendor side of the app. You need to pass the identity check there first. You do not have to offer a service.</p>
          <Button href="/vendor/account/payout/" variant="secondary">Add my bank account</Button>
        </section>
      )}
      <section className={card} aria-labelledby="recruiter-rewards">
        <h2 id="recruiter-rewards" className="text-base font-extrabold text-foreground">Your rewards</h2>
        {data.rewards.length === 0 ? <p className="text-sm text-muted-foreground">Nobody has joined with your link yet.</p> : (
          <ul className="divide-y divide-border">
            {data.rewards.map((r) => (
              <li key={r.ref} className="flex items-start justify-between gap-3 py-3 text-sm">
                <span className="min-w-0">
                  <span className="block font-bold text-foreground">{r.ref}</span>
                  <span className="text-muted-foreground">{rewardWords(r)}</span>
                </span>
                {r.gross_minor > 0 ? (
                  <span className="shrink-0 text-right">
                    <span className="block font-bold tabular-nums text-foreground">{money(r.net_minor)}</span>
                    {r.tax_minor > 0 ? <span className="text-xs text-muted-foreground">{money(r.gross_minor)} less {money(r.tax_minor)} tax</span> : null}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export function RecruiterView() {
  const [data, setData] = useState<Recruiter | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const res = await clubLoad(recruiterSchema, 'my_recruiter');
    setFailed(res.error !== null);
    if (res.data) setData(res.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="space-y-5 pb-20">
      <AppHeader title="Bring vendors" subtitle="Earn a reward for each vendor you bring" />
      {failed ? (
        <div className={card}>
          <p className="text-sm text-foreground">We could not load this page.</p>
          <Button type="button" variant="secondary" onClick={() => void load()}>Try again</Button>
        </div>
      ) : data === null ? <Skeleton className="h-40 w-full" /> : data.state === 'closed' ? <p className={card}>This is not open right now.</p> : (
        <>
          {data.state === 'join' ? null : <Dashboard data={data} />}
          <Rules data={data} />
          {data.state === 'join' ? <Join data={data} onDone={load} /> : null}
        </>
      )}
    </div>
  );
}
