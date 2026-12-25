'use client';

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button, Input } from '@askalert/ui';
import { AppHeader } from './app-header';
import { EmptyState } from './empty-state';
import {
  buildServiceIndex,
  groupServices,
  searchServices,
  startRequestHref,
} from '../../lib/app/service-search';
import { useCatalogVersion } from '../../lib/catalog/catalog-sync';
import { useCategories } from '../../lib/use-categories';

export function ServicesView() {
  const searchParams = useSearchParams();
  const { categories, loading } = useCategories();
  const [query, setQuery] = useState('');

  useEffect(() => {
    const fromUrl = searchParams.get('q');
    if (fromUrl) {
      setQuery(fromUrl);
    }
  }, [searchParams]);

  const catalogVersion = useCatalogVersion();
  const index = useMemo(() => buildServiceIndex(categories), [categories, catalogVersion]);
  const groups = useMemo(() => groupServices(searchServices(index, query)), [index, query]);

  return (
    <div>
      <div className="lg:hidden">
        <AppHeader title="All services" subtitle="Pick a service and start a request." />
      </div>

      <div className="space-y-6 px-4 pt-4 lg:px-0 lg:pt-2">
        <div className="hidden lg:block">
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground">All services</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Pick a service and start a request.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <a
            href="/app/"
            className="inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-orange-text"
          >
            Back to home
          </a>
        </div>

        <Input
          name="service-search"
          aria-label="Search services"
          placeholder="Search services, like AC repair"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="rounded-2xl border-border/70 bg-card py-3.5"
        />

        {loading ? (
          <div className="space-y-3" aria-busy="true" aria-label="Loading services">
            {[0, 1, 2].map((slot) => (
              <div key={slot} className="h-28 animate-pulse rounded-[1.4rem] bg-card-muted/80" />
            ))}
          </div>
        ) : groups.length === 0 ? (
          <EmptyState
            title="No matching services"
            description="Try another word, or clear the search to see every service."
            action={
              <Button variant="secondary" onClick={() => setQuery('')}>
                Clear search
              </Button>
            }
          />
        ) : (
          <div className="space-y-6 pb-4">
            {groups.map((group) => (
              <section key={group.categorySlug} aria-labelledby={`services-${group.categorySlug}`}>
                <h2
                  id={`services-${group.categorySlug}`}
                  className="text-sm font-bold text-foreground lg:text-base"
                >
                  {group.categoryName}
                  <span className="ml-2 text-xs font-medium text-muted-foreground">
                    {group.entries.length}
                  </span>
                </h2>
                <ul className="mt-3 grid gap-3 lg:grid-cols-2">
                  {group.entries.map((entry) => (
                    <li
                      key={entry.key}
                      className="flex items-center justify-between gap-3 rounded-[1.4rem] border border-border/60 bg-card p-4 shadow-[0_12px_30px_color-mix(in_srgb,var(--navy-950)_7%,transparent)]"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold text-foreground">
                          {entry.serviceName}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{entry.typeName}</p>
                      </div>
                      <Button href={startRequestHref(entry)} className="min-h-11 shrink-0">
                        Start Request
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
