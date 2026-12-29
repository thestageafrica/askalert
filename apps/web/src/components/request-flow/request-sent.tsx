/** The moment after a request is sent. Says what really happens next, with no promise about how many vendors or how fast. */
export function RequestSent({ missed }: { missed: number }) {
  return (
    <section role="status" className="plans-rise relative overflow-hidden rounded-[1.5rem] border border-orange-500/40 bg-orange-500/10 p-5">
      <div className="flex items-start gap-4">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-orange-500 text-navy-900" aria-hidden>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="m5 12.5 4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </span>
        <div>
          <h2 className="text-xl font-extrabold tracking-tight text-foreground">Your request is on its way</h2>
          <p className="mt-1 text-sm text-foreground">We are looking for vendors who do this work in your area. Their prices show up here as they come in. You can close the app; we will tell you.</p>
          {missed > 0 ? <p className="mt-2 text-sm font-semibold text-foreground">{missed === 1 ? 'One photo did not arrive.' : `${missed} photos did not arrive.`} You can add {missed === 1 ? 'it' : 'them'} again below.</p> : null}
        </div>
      </div>
    </section>
  );
}
