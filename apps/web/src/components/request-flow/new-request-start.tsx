'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { findCatalogSeedBySlug } from '@askalert/catalog';
import { Button, Input, useKeptText } from '@askalert/ui';
import { AppHeader } from '../app/app-header';
import { CategoryGlyph } from '../app/category-glyph';
import { EmptyState } from '../app/empty-state';
import type { BuyerRequestDraft } from '../../lib/app/buyer-request';
import { dropDraft, loadDraft, worthKeeping } from '../../lib/app/request-draft';
import { draftTitle } from '../../lib/app/request-steps';
import { buildServiceIndex, searchServices, startRequestHref } from '../../lib/app/service-search';
import { useAuth } from '../../lib/auth/auth-provider';
import { useCatalogVersion } from '../../lib/catalog/catalog-sync';
import { useCategories } from '../../lib/use-categories';

const MOST = 8;
const row = 'flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-border/70 bg-card px-4 py-3 transition hover:border-orange-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

/** The first question: what do you need? Search with suggestions, the categories, and the request left unfinished last time. */
export function NewRequestStart() {
  const { categories, loading } = useCategories();
  const { user } = useAuth();
  const [query, setQuery] = useKeptText('service-search');
  const [draft, setDraft] = useState<BuyerRequestDraft | null>(null);
  const version = useCatalogVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const index = useMemo(() => buildServiceIndex(categories), [categories, version]);
  const found = useMemo(() => (query.trim() ? searchServices(index, query).slice(0, MOST) : []), [index, query]);
  const live = categories.filter((c) => c.status === 'live' || c.status === 'pilot');

  useEffect(() => {
    if (!user) return;
    let on = true;
    void loadDraft(user.id).then((next) => on && next && worthKeeping(next) && setDraft(next));
    return () => {
      on = false;
    };
  }, [user]);
  const draftCategory = draft ? live.find((c) => c.slug === draft.categorySlug) : undefined;

  return (
    <div>
      <div className="lg:hidden"><AppHeader title="New request" subtitle="Tell us once. We ask the vendors." /></div>
      <div className="mx-auto max-w-2xl space-y-6 pt-4">
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground">What do you need done?</h1>

        {draft && draftCategory ? (
          <section aria-label="Unfinished request" className="rounded-[1.5rem] border border-orange-500/40 bg-orange-500/10 p-4">
            <p className="text-base font-extrabold text-foreground">Carry on where you stopped?</p>
            <p className="mt-1 text-sm text-foreground">{draftTitle(draft, draftCategory.name, (slug) => findCatalogSeedBySlug(draft.categorySlug)?.services.find((s) => s.slug === slug)?.name)}</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button href={`/app/new/${draft.categorySlug}/`} className="min-h-11">Carry on</Button>
              <Button type="button" variant="secondary" className="min-h-11" onClick={() => { setDraft(null); if (user) void dropDraft(user.id); }}>Start fresh</Button>
            </div>
          </section>
        ) : null}

        <Input name="service-search" label="Search" placeholder="Try AC repair or deep cleaning" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} />
        <p className="sr-only" role="status">{query.trim() ? `${found.length} ${found.length === 1 ? 'service' : 'services'} found` : ''}</p>

        {query.trim() ? (
          found.length > 0 ? (
            <ul className="space-y-2" aria-label="Suggestions">
              {found.map((entry) => (
                <li key={entry.key}>
                  <Link href={startRequestHref(entry)} className={row}>
                    <span className="min-w-0">
                      <span className="block text-base font-extrabold text-foreground">{entry.serviceName}</span>
                      <span className="block text-sm text-muted-foreground">{entry.categoryName}</span>
                    </span>
                    <span className="shrink-0 text-sm font-bold text-orange-text">Choose</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : loading ? null : (
            <EmptyState title="We do not have that yet" description="Try another word, or pick the closest category below." action={<Button type="button" variant="secondary" onClick={() => setQuery('')}>Clear search</Button>} />
          )
        ) : null}

        <section aria-labelledby="new-categories">
          <h2 id="new-categories" className="text-sm font-bold text-foreground">Categories</h2>
          {loading && live.length === 0 ? <div className="mt-3 h-40 rounded-2xl bg-card-muted motion-safe:animate-pulse" aria-label="Loading" /> : null}
          <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {live.map((category) => (
              <li key={category.slug}>
                <Link href={`/app/new/${category.slug}/`} className="flex h-full min-h-28 flex-col justify-between gap-3 rounded-[1.4rem] border border-border/60 bg-card p-4 transition hover:border-orange-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 motion-safe:hover:-translate-y-0.5">
                  <CategoryGlyph slug={category.slug} live />
                  <span className="text-sm font-extrabold text-foreground">{category.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
