'use client';

/** Where a vendor's own link opens: pick what you need, and the request goes to that vendor. */
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button, Skeleton } from '@askalert/ui';
import { loadDirectVendor, requestFor, type DirectVendor } from '../../lib/app/direct-vendor';
import { useCategories } from '../../lib/use-categories';
import { AppHeader } from './app-header';
import { CategoryGlyph } from './category-glyph';
import { EmptyState } from './empty-state';

type Choice = { slug: string; name: string };

export function BookVendorBody({ vendor, choices }: { vendor: DirectVendor; choices: Choice[] }) {
  if (!vendor.open || !choices.length) {
    return <EmptyState title="This vendor is not taking requests right now" description="You can still tell us what you need, and we will ask other vendors." action={<Button href="/app/new/" className="min-h-11">Start a request</Button>} />;
  }
  return (
    <section aria-labelledby="book-what" className="space-y-3">
      <h2 id="book-what" className="text-lg font-extrabold text-foreground">What do you need from {vendor.name}?</h2>
      <p className="text-sm text-muted-foreground">Your request goes to this vendor only. You see the price first and decide after.</p>
      <ul className="space-y-2">
        {choices.map((choice) => (
          <li key={choice.slug}>
            <Link href={requestFor(choice.slug, vendor.id)} className="flex min-h-14 items-center gap-3 rounded-2xl border border-border/70 bg-card px-4 py-3 hover:border-orange-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
              <CategoryGlyph slug={choice.slug} live />
              <span className="text-base font-extrabold text-foreground">{choice.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function BookVendor() {
  const id = useSearchParams().get('v') ?? '';
  const { categories, loading } = useCategories();
  const [vendor, setVendor] = useState<DirectVendor | null | 'loading'>('loading');
  useEffect(() => {
    let live = true;
    void loadDirectVendor(id).then((found) => live && setVendor(found));
    return () => {
      live = false;
    };
  }, [id]);

  return (
    <div>
      <AppHeader title="Book a vendor" />
      <div className="mx-auto max-w-2xl px-4 pb-8 pt-4">
        {vendor === 'loading' || (loading && categories.length === 0) ? <div role="status" aria-label="Loading"><Skeleton className="h-40 w-full" /></div>
          : vendor === null ? <p role="status" className="text-sm text-foreground">We could not open this link. Check your connection and open it again.</p>
            : <BookVendorBody vendor={vendor} choices={categories.filter((c) => (c.status === 'live' || c.status === 'pilot') && vendor.categories.includes(c.slug)).map((c) => ({ slug: c.slug, name: c.name }))} />}
      </div>
    </div>
  );
}
