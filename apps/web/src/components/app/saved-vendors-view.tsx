'use client';

import { useCallback, useEffect, useState } from 'react';
import { areaDisplayName } from '@askalert/db';
import { Button } from '@askalert/ui';
import { useAuth } from '../../lib/auth/auth-provider';
import { authClient } from '../../lib/auth/supabase-auth';
import {
  listSavedVendors,
  removeSavedVendor,
  type SavedVendorRow,
} from '../../lib/app/buyer-remote';
import { EmptyState } from './empty-state';

export function SavedVendorsView() {
  const { user, supabaseConfigured } = useAuth();
  const [items, setItems] = useState<SavedVendorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const client = authClient();
    if (!supabaseConfigured || !client || !user) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const result = await listSavedVendors(client);
    if (result.ok) {
      setItems(result.items);
    } else {
      setError(result.error);
    }
    setLoading(false);
  }, [supabaseConfigured, user]);

  useEffect(() => {
    void load();
  }, [load]);

  const onRemove = async (savedId: string) => {
    const client = authClient();
    if (!client) return;
    setBusyId(savedId);
    const res = await removeSavedVendor(client, savedId);
    setBusyId(null);
    if (res.ok) {
      setItems((prev) => prev.filter((item) => item.id !== savedId));
    } else {
      setError(res.error);
    }
  };

  return (
    <div className="mx-auto max-w-3xl">
      <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Favourites</p>
      <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Saved vendors</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Keep trusted vendors here so you can re-book faster next time.
      </p>

      {error ? (
        <div className="mt-5 rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
          {error}
        </div>
      ) : null}

      <div className="mt-6">
        {loading ? (
          <div className="space-y-3" aria-busy="true">
            <div className="h-24 animate-pulse rounded-2xl bg-card-muted" />
            <div className="h-24 animate-pulse rounded-2xl bg-card-muted" />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            title="No saved vendors yet"
            description="When you find a vendor you like, save them here for faster booking next time."
            action={<Button href="/app/">Browse categories</Button>}
          />
        ) : (
          <ul className="space-y-3">
            {items.map((item) => {
              const name = item.vendor?.business_name || item.vendor?.display_name || 'Vendor';
              const verified =
                item.vendor?.verification_tiers.includes('id') ||
                item.vendor?.verification_tiers.includes('business');
              const areas = (item.vendor?.area_slugs ?? [])
                .map((slug) => areaDisplayName(slug))
                .join(', ');
              return (
                <li
                  key={item.id}
                  className="flex flex-col gap-3 rounded-[1.5rem] border border-border/70 bg-card p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-base font-extrabold text-foreground">{name}</p>
                      {verified ? (
                        <span className="rounded-full bg-orange-500/15 px-2.5 py-0.5 text-xs font-bold text-navy-950 dark:text-orange-400">
                          Verified
                        </span>
                      ) : null}
                    </div>
                    {areas ? (
                      <p className="mt-1 text-xs text-muted-foreground">{areas}</p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button href="/app/" className="min-h-11">
                      Ask again
                    </Button>
                    <Button
                      variant="ghost"
                      className="min-h-11"
                      disabled={busyId === item.id}
                      onClick={() => void onRemove(item.id)}
                    >
                      {busyId === item.id ? 'Removing…' : 'Remove'}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
