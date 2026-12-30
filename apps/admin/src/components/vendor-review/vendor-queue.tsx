'use client';

import { RecordCode, RecordPeople } from '../record-code';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Button, Select, cn } from '@askalert/ui';
import {
  VENDOR_QUEUE_STATUSES,
  listVendorQueue,
  vendorStatusLabel,
  type VendorQueueRow,
} from '@askalert/db';
import { useAdminStore } from '../../lib/admin-store';
import { canReviewVendors } from '../../lib/roles';
import {
  daysWaitingText,
  identityCheckText,
  labelForSlug,
  statusChipClass,
  vendorReviewClient,
} from '../../lib/vendor-review';

const ALL = 'all';

/** The live queue. Real rows from the database. No demo data. */
export function VendorQueue() {
  const { role } = useAdminStore();
  const [status, setStatus] = useState<string>(ALL);
  const [entityType, setEntityType] = useState<string>(ALL);
  const [category, setCategory] = useState<string>(ALL);
  const [area, setArea] = useState<string>(ALL);
  const [rows, setRows] = useState<VendorQueueRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [knownCategories, setKnownCategories] = useState<string[]>([]);
  const [knownAreas, setKnownAreas] = useState<string[]>([]);
  const [configured, setConfigured] = useState(true);

  const load = useCallback(async () => {
    const client = vendorReviewClient();
    if (!client) {
      setConfigured(false);
      return;
    }
    setRows(null);
    setError(null);
    const result = await listVendorQueue(client, {
      status: status === ALL ? null : status,
      entityType: entityType === ALL ? null : entityType,
      category: category === ALL ? null : category,
      area: area === ALL ? null : area,
    });
    if (!result.ok) {
      setError(result.error);
      setRows([]);
      return;
    }
    setRows(result.value);
    setKnownCategories((current) =>
      Array.from(new Set([...current, ...result.value.flatMap((row) => row.category_slugs)])).sort(),
    );
    setKnownAreas((current) =>
      Array.from(new Set([...current, ...result.value.flatMap((row) => row.area_slugs)])).sort(),
    );
  }, [status, entityType, category, area]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Vendor review</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Vendors who have sent their profile in. The ones waiting longest come first.
        </p>
      </div>

      {!canReviewVendors(role) ? (
        <p className="rounded-2xl border border-border bg-card p-4 text-sm text-muted-foreground">
          Your role can see the list and each profile. It cannot see files or the identity check.
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
        {[...VENDOR_QUEUE_STATUSES, ALL].map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={status === value}
            className={cn(
              'min-h-11 rounded-full px-4 text-xs font-bold',
              status === value
                ? 'bg-navy-950 text-surface'
                : 'border border-border bg-card text-foreground',
            )}
            onClick={() => setStatus(value)}
          >
            {value === ALL ? 'All' : vendorStatusLabel(value)}
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Select
          label="Type"
          value={entityType}
          options={[
            { value: ALL, label: 'All types' },
            { value: 'individual', label: 'Person' },
            { value: 'business', label: 'Registered business' },
          ]}
          onChange={(event) => setEntityType(event.target.value)}
        />
        <Select
          label="Category"
          value={category}
          options={[
            { value: ALL, label: 'All categories' },
            ...knownCategories.map((slug) => ({ value: slug, label: labelForSlug(slug) })),
          ]}
          onChange={(event) => setCategory(event.target.value)}
        />
        <Select
          label="Area"
          value={area}
          options={[
            { value: ALL, label: 'All areas' },
            ...knownAreas.map((slug) => ({ value: slug, label: labelForSlug(slug) })),
          ]}
          onChange={(event) => setArea(event.target.value)}
        />
      </div>

      {!configured ? (
        <p className="rounded-2xl border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
          This build is not connected to Supabase, so there is no real queue to show.
        </p>
      ) : error ? (
        <p role="alert" className="rounded-2xl border border-danger/40 bg-card p-4 text-sm text-danger">
          {error}
        </p>
      ) : rows === null ? (
        <div className="h-32 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />
      ) : rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
          No vendors match these filters.
        </p>
      ) : (
        <ul className="space-y-3">
          {rows.map((vendor) => {
            const waiting = daysWaitingText(vendor.days_waiting);
            return (
              <li key={vendor.id}>
                <Link
                  href={`/vendors/detail/?id=${encodeURIComponent(vendor.id)}`}
                  className="block min-h-11 rounded-[1.35rem] border border-border/70 bg-card p-4 shadow-sm transition hover:border-orange-500/40"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-base font-extrabold text-foreground">
                        {vendor.business_name || vendor.display_name} <RecordCode id={vendor.id} /> <RecordPeople id={vendor.id} />
                      </p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {vendor.entity_type === 'business' ? 'Registered business' : 'Person'}
                        {vendor.business_name ? ` · ${vendor.display_name}` : ''}
                      </p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {vendor.category_slugs.map(labelForSlug).join(', ') || 'No categories'} ·{' '}
                        {vendor.area_slugs.map(labelForSlug).join(', ') || 'No areas'}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1.5">
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-1 text-xs font-bold',
                          statusChipClass(vendor.status),
                        )}
                      >
                        {vendorStatusLabel(vendor.status)}
                      </span>
                      {waiting ? (
                        <span className="text-xs font-semibold text-muted-foreground">{waiting}</span>
                      ) : null}
                      {vendor.identity_check_status ? (
                        <span className="text-xs text-muted-foreground">
                          {identityCheckText(vendor.identity_check_status)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      <Button href="/" variant="secondary">
        Back to dashboard
      </Button>
    </div>
  );
}
