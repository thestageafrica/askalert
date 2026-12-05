'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { loadCatalogHealth, type CatalogHealth } from '@askalert/catalog';
import { Card, cn } from '@askalert/ui';
import { catalogRpcClient, NOT_CONNECTED_MESSAGE } from '../../lib/catalog-rpc';

/** Every surface that reads the catalog. Each one reports the version it is showing. */
const SURFACES = [
  { id: 'web', label: 'Landing and web' },
  { id: 'app', label: 'Buyer app (/app)' },
  { id: 'vendor', label: 'Vendor onboarding' },
  { id: 'whatsapp', label: 'WhatsApp capture' },
  { id: 'matching', label: 'Matching' },
] as const;

export function CatalogHealthView() {
  const [health, setHealth] = useState<CatalogHealth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const client = catalogRpcClient();
    if (!client) {
      setError(NOT_CONNECTED_MESSAGE);
      setLoading(false);
      return;
    }
    void loadCatalogHealth(client).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setHealth(result.health);
      } else {
        setError(result.error);
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return <div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy />;
  }
  if (error || !health) {
    return <p className="text-sm font-medium text-danger">{error ?? 'Health could not be loaded.'}</p>;
  }

  const reported = new Map(health.surfaces.map((row) => [row.surface, row]));
  const mismatches = SURFACES.filter((surface) => {
    const row = reported.get(surface.id);
    return row ? !row.catalogMatch || !row.geoMatch : false;
  });
  const missing = SURFACES.filter((surface) => !reported.has(surface.id));
  const belowGate = health.liveCategories.filter((row) => !row.ready);

  return (
    <div className="space-y-6">
      <header className="rounded-[1.5rem] border border-border/60 bg-card p-5 sm:p-6">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-text">Catalog health</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-foreground">Is every surface on the same catalog?</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Published catalog v{health.catalogVersion || 'none'} · geography v{health.geoVersion || 'none'}. A surface
          reports its version when it loads, and then about once a minute.
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Mismatches</p>
          <p className={cn('mt-2 text-3xl font-extrabold', mismatches.length > 0 && 'text-danger')}>{mismatches.length}</p>
          <p className="mt-1 text-sm text-muted-foreground">Surfaces on an older version</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Catalog gaps</p>
          <p className="mt-2 text-3xl font-extrabold">{health.gapCount}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Searches to review on <Link href="/catalog/" className="font-semibold text-orange-text">Catalog</Link>
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Below vendor gate</p>
          <p className="mt-2 text-3xl font-extrabold">{belowGate.length}</p>
          <p className="mt-1 text-sm text-muted-foreground">Live categories under {health.readinessGate} approved vendors</p>
        </Card>
      </div>

      <section className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5">
        <h2 className="text-base font-extrabold">Version each surface shows</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="py-2 pr-3">Surface</th>
                <th className="py-2 pr-3">Catalog</th>
                <th className="py-2 pr-3">Geography</th>
                <th className="py-2 pr-3">Reported</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {SURFACES.map((surface) => {
                const row = reported.get(surface.id);
                const ok = row ? row.catalogMatch && row.geoMatch : false;
                return (
                  <tr key={surface.id} className="border-t border-border/50">
                    <td className="py-2 pr-3 font-semibold">{surface.label}</td>
                    <td className="py-2 pr-3">{row ? `v${row.catalogVersion}` : '—'}</td>
                    <td className="py-2 pr-3">{row ? `v${row.geoVersion}` : '—'}</td>
                    <td className="py-2 pr-3 text-muted-foreground">
                      {row ? new Date(row.reportedAt).toLocaleString('en-NG') : 'Not reported yet'}
                    </td>
                    <td className={cn('py-2 font-bold', !row ? 'text-muted-foreground' : ok ? 'text-success' : 'text-danger')}>
                      {!row ? 'Waiting' : ok ? 'Up to date' : 'Older version'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {missing.length > 0 ? (
          <p className="mt-3 text-xs text-muted-foreground">
            Waiting for a first report from: {missing.map((surface) => surface.label).join(', ')}.
          </p>
        ) : null}
      </section>

      <section className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5">
        <h2 className="text-base font-extrabold">Live categories and vendor readiness</h2>
        <ul className="mt-3 space-y-2 text-sm">
          {health.liveCategories.length === 0 ? (
            <li className="text-muted-foreground">No live categories in the published version yet.</li>
          ) : null}
          {health.liveCategories.map((row) => (
            <li
              key={row.slug}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 px-3 py-2"
            >
              <span className="font-semibold">{row.name}</span>
              <span className={cn('text-xs font-bold', row.ready ? 'text-success' : 'text-danger')}>
                {row.approvedVendors} of {health.readinessGate} approved vendors
                {row.ready ? '' : ' · below gate'}
              </span>
            </li>
          ))}
        </ul>
        {mismatches.length > 0 ? (
          <p className="mt-4 text-sm text-danger">
            Older version on: {mismatches.map((surface) => surface.label).join(', ')}. Those screens update on their
            next check. Reload them if it lasts.
          </p>
        ) : null}
      </section>
    </div>
  );
}
