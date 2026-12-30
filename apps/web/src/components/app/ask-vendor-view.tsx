'use client';

/** "Ask <vendor>": what this vendor offers. The choice opens the normal request steps with the vendor and the service already in. */
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Button, Skeleton } from '@askalert/ui';
import { askFlowHref, firstWord, loadAskVendor, offeredServices, type AskVendor } from '../../lib/app/ask-vendor';
import { navigateStatic } from '../../lib/app/static-nav';
import { useCatalogVersion } from '../../lib/catalog/catalog-sync';
import { Choice } from '../request-flow/choice';
import { AppHeader } from './app-header';
import { AskingOnly } from './direct-vendor-note';
import { EmptyState } from './empty-state';

export function AskVendorBody({ vendor }: { vendor: AskVendor }) {
  const version = useCatalogVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const offered = useMemo(() => offeredServices(vendor.offers), [vendor, version]);
  const all = offered.flatMap((c) => c.services.map((s) => ({ category: c.slug, service: s.slug })));
  const [picked, setPicked] = useState(all.length === 1 ? all[0]! : null);
  if (!vendor.open || all.length === 0) {
    return (
      <EmptyState title="Not available now" description="This vendor is not taking requests. You can ask another saved vendor, or tell us what you need and we will ask others."
        action={<div className="flex flex-wrap justify-center gap-2"><Button href="/app/saved/" className="min-h-11">Saved vendors</Button><Button href="/app/new/" variant="secondary" className="min-h-11">Start a request</Button></div>} />
    );
  }
  const name = firstWord(vendor.name);
  return (
    <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); if (picked) navigateStatic(askFlowHref(vendor.id, picked.category, picked.service)); }}>
      <AskingOnly vendor={vendor} onChange={() => navigateStatic('/app/new/')} />
      <div>
        <h2 className="text-2xl font-extrabold tracking-tight text-foreground">What do you need from {name}?</h2>
        <p className="mt-1 text-sm text-muted-foreground">Only services {name} offers are shown.</p>
      </div>
      {offered.map((category) => (
        <section key={category.slug} aria-label={category.name} className="space-y-2">
          {offered.length > 1 ? <h3 className="text-sm font-bold text-foreground">{category.name}</h3> : null}
          {category.services.map((service) => (
            <Choice key={service.slug} on={picked?.category === category.slug && picked.service === service.slug} onPick={() => setPicked({ category: category.slug, service: service.slug })}>{service.name}</Choice>
          ))}
        </section>
      ))}
      <Button type="submit" className="min-h-11 w-full" disabled={!picked}>Continue</Button>
    </form>
  );
}

export function AskVendorView() {
  const id = useSearchParams().get('v') ?? '';
  const [turn, setTurn] = useState(0);
  const [vendor, setVendor] = useState<AskVendor | null | 'loading'>('loading');
  useEffect(() => {
    let live = true;
    setVendor('loading');
    void loadAskVendor(id).then((found) => live && setVendor(found));
    return () => {
      live = false;
    };
  }, [id, turn]);
  return (
    <div>
      <AppHeader title={vendor && vendor !== 'loading' && vendor.open ? `Ask ${firstWord(vendor.name)}` : 'Ask a vendor'} subtitle="You see the price first and decide after." />
      <div className="mx-auto max-w-2xl pb-8 pt-4">
        {vendor === 'loading' ? <div role="status" aria-label="Loading" className="space-y-3"><Skeleton className="h-14 w-full" /><Skeleton className="h-40 w-full" /></div>
          : vendor === null ? <EmptyState title="We could not open this vendor" description="Check your connection and try again." action={<Button type="button" onClick={() => setTurn((n) => n + 1)}>Try again</Button>} />
            : <AskVendorBody key={vendor.id} vendor={vendor} />}
      </div>
    </div>
  );
}
