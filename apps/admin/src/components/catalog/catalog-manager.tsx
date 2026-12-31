'use client';

import { countOf } from '@askalert/core';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  buildRequestSchema,
  buildSnapshotFromSeed,
  categoryAvailability,
  computeQuote,
  resolveCatalogTree,
  validateRateCard,
  type CatalogCategorySeed,
  type CatalogCategoryStatus,
  type ServiceDefinition,
} from '@askalert/catalog';
import { Button, Input, cn } from '@askalert/ui';
import { useAdminStore } from '../../lib/admin-store';
import { archiveService, type LocalResult } from '../../lib/catalog-admin';
import { useCatalogAdminStore, type CatalogOutcome } from '../../lib/catalog-admin-store';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { canEditCatalog, canPublishCatalog } from '../../lib/roles';
import { PresenceChecksPanel } from './presence-checks-panel';

const STATUSES: readonly CatalogCategoryStatus[] = ['draft', 'pilot', 'live', 'paused', 'archived'];

const STATUS_HINT: Record<CatalogCategoryStatus, string> = {
  draft: 'Hidden everywhere.',
  pilot: 'Buyers see "Request it, we will confirm". Requests go to concierge.',
  live: 'Full flow for buyers, and listed on WhatsApp.',
  paused: 'Buyers see "Back soon".',
  archived: 'Redirects to another category. Needs a redirect slug.',
};

const QUANTITY_NUMBERS = [
  ['suggested_min', 'Most people choose from'],
  ['suggested_max', 'Most people choose to'],
  ['quantity_min', 'Smallest number accepted'],
  ['quantity_max', 'Largest number accepted'],
] as const;

export function CatalogManager() {
  const { role } = useAdminStore();
  const store = useCatalogAdminStore();
  const canEdit = canEditCatalog(role);
  const canPublish = canPublishCatalog(role);

  const [categorySlug, setCategorySlug] = useState<string | null>(null);
  const [serviceSlug, setServiceSlug] = useState<string | null>(null);
  const [changeNote, setChangeNote] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewQty, setPreviewQty] = useState(120);
  const [gapCategory, setGapCategory] = useState('');
  const [gapService, setGapService] = useState('');

  const { drafts } = store;

  useEffect(() => {
    // The dashboard links here as /catalog/?category=<slug>.
    const fromUrl = new URLSearchParams(window.location.search).get('category');
    if (fromUrl) setCategorySlug(fromUrl);
  }, []);

  const category: CatalogCategorySeed | undefined =
    drafts.find((item) => item.category_slug === categorySlug) ?? drafts[0];

  const selectedService =
    category?.services.find((service) => service.slug === serviceSlug) ??
    category?.services[0] ??
    null;

  const snapshot = useMemo(() => (category ? buildSnapshotFromSeed(category) : null), [category]);
  const tree = useMemo(() => (snapshot ? resolveCatalogTree(snapshot) : null), [snapshot]);

  const quotePreview = useMemo(() => {
    if (!selectedService || selectedService.pricing_model === 'quote_only') return null;
    return computeQuote(
      { service: selectedService, rates: selectedService.default_bands },
      { serviceSlug: selectedService.slug, quantity: previewQty },
    );
  }, [previewQty, selectedService]);

  const requestPreview = useMemo(() => {
    if (!snapshot || !category?.types[0]) return null;
    const services = selectedService
      ? [selectedService.slug]
      : category.services.slice(0, 2).map((service) => service.slug);
    return buildRequestSchema(snapshot, category.types[0].slug, services);
  }, [category, selectedService, snapshot]);

  const rateValidation = useMemo(() => {
    if (!selectedService?.default_bands.length) return null;
    return validateRateCard(selectedService.default_bands, {
      minValue: selectedService.min_value,
      maxValue: selectedService.max_value,
    });
  }, [selectedService]);

  const run = async (action: () => Promise<CatalogOutcome>, success: string) => {
    setBusy(true);
    const result = await action();
    setBusy(false);
    if (result.ok) {
      setError(null);
      setMessage(success);
    } else {
      setMessage(null);
      setError(result.error);
    }
  };

  const applyEdit = (result: LocalResult<{ category: CatalogCategorySeed }>) => {
    if (!result.ok) {
      setError(result.error);
      return;
    }
    store.editCategory(result.category);
    setError(null);
    setMessage('Draft changed. Save to keep it.');
  };

  const patchCategory = (patch: Partial<CatalogCategorySeed>) => {
    if (!category || !canEdit) return;
    store.editCategory({ ...category, ...patch });
    setError(null);
    setMessage('Draft changed. Save to keep it.');
  };

  const patchService = (next: ServiceDefinition) => {
    if (!category) return;
    patchCategory({
      services: category.services.map((service) => (service.slug === next.slug ? next : service)),
    });
  };

  if (!store.ready) {
    return <div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy />;
  }

  return (
    <div className="space-y-6">
      <header className="rounded-[1.5rem] border border-border/60 bg-[radial-gradient(90%_80%_at_0%_0%,_color-mix(in_srgb,var(--orange-500)_12%,transparent),_transparent_55%),var(--card)] p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-text">Catalog</p>
            <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-foreground">
              Categories, services and publishing
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Edit drafts, save them, then publish with a change note. Publishing makes one new
              version that every site, app, vendor form and WhatsApp list reads.
            </p>
          </div>
          <Link href="/catalog-health/" className="text-sm font-bold text-orange-text">
            Catalog health →
          </Link>
        </div>
        <p className="mt-3 text-sm font-semibold text-foreground">
          Live version: {store.publishedVersion === 0 ? 'none yet (built-in seed)' : `v${store.publishedVersion}`}
          {store.unsaved.length > 0 ? ` · ${store.unsaved.length} unsaved` : ''}
        </p>
        {!canEdit ? <p className="mt-3 text-sm font-semibold text-danger">View only · {role}</p> : null}
      </header>

      {store.error ? <p className="text-sm font-medium text-danger">{store.error}</p> : null}

      <div className="flex flex-wrap gap-2">
        <Button disabled={!canEdit || busy || store.unsaved.length === 0} onClick={() => void run(store.saveChanges, 'Drafts saved.')}>
          Save drafts
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            const blob = new Blob([store.exportJson()], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = 'askalert-catalog.json';
            anchor.click();
            URL.revokeObjectURL(url);
          }}
        >
          Export JSON
        </Button>
        <label
          className={cn(
            'inline-flex min-h-11 cursor-pointer items-center rounded-xl border border-border px-4 text-sm font-bold',
            !canEdit && 'opacity-50',
          )}
        >
          Import JSON
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            disabled={!canEdit}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              void file.text().then((raw) => run(() => store.importJson(raw), 'Imported catalog drafts.'));
            }}
          />
        </label>
        <Button
          variant="ghost"
          disabled={!canEdit || busy}
          onClick={() => {
            if (!window.confirm('Load the built-in catalog as drafts? This replaces drafts with the same category slug.')) return;
            void run(store.loadBuiltInDrafts, 'Built-in catalog loaded as drafts. Publish when ready.');
          }}
        >
          Load built-in catalog as drafts
        </Button>
        {store.hasBrowserDrafts ? (
          <Button variant="secondary" disabled={!canEdit || busy} onClick={() => void run(store.importBrowserDrafts, 'Imported drafts from this browser.')}>
            Import drafts from this browser
          </Button>
        ) : null}
      </div>

      {drafts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card p-6 text-center">
          <p className="text-sm text-muted-foreground">
            No drafts yet. Load the built-in catalog as drafts to start, then publish.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 xl:grid-cols-[16rem_minmax(0,1.2fr)_minmax(16rem,0.85fr)]">
          <aside className="rounded-2xl border border-border/60 bg-card p-3">
            <p className="px-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
              Categories
            </p>
            <ul className="mt-2 space-y-1">
              {drafts.map((item) => (
                <li key={item.category_slug}>
                  <button
                    type="button"
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-semibold',
                      item.category_slug === category?.category_slug ? 'bg-orange-500/15 text-navy-950' : 'hover:bg-card-muted',
                    )}
                    onClick={() => {
                      setCategorySlug(item.category_slug);
                      setServiceSlug(null);
                    }}
                  >
                    <span>{item.category_name}</span>
                    <span className="text-[11px] font-bold uppercase text-muted-foreground">
                      {item.status}
                      {store.unsaved.includes(item.category_slug) ? ' ·' : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          {category ? (
            <section className="space-y-4">
              <div className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5">
                <h2 className="text-lg font-extrabold">{category.category_name}</h2>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <Input
                    label="Category name"
                    value={category.category_name}
                    disabled={!canEdit}
                    onChange={(event) => patchCategory({ category_name: event.target.value })}
                  />
                  <Input
                    label="Type label"
                    value={category.type_label}
                    disabled={!canEdit}
                    onChange={(event) => patchCategory({ type_label: event.target.value })}
                  />
                  <label className="flex flex-col gap-1 text-sm font-semibold">
                    Status
                    <select
                      className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm font-normal"
                      value={category.status}
                      disabled={!canEdit}
                      onChange={(event) =>
                        patchCategory({ status: event.target.value as CatalogCategoryStatus })
                      }
                    >
                      {STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {status}
                        </option>
                      ))}
                    </select>
                    <span className="text-xs font-normal text-muted-foreground">{STATUS_HINT[category.status]}</span>
                  </label>
                  {category.status === 'archived' ? (
                    <Input
                      label="Redirect to slug"
                      value={category.redirect_slug ?? ''}
                      disabled={!canEdit}
                      onChange={(event) => patchCategory({ redirect_slug: event.target.value.trim() || undefined })}
                    />
                  ) : null}
                </div>
                <div className="mt-4">
                  <p className="text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Types</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {category.types.map((type) => (
                      <span key={type.slug} className="rounded-full border border-border/70 px-3 py-1 text-xs font-semibold">
                        {type.name}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-extrabold">Services</h3>
                  <p className="text-xs text-muted-foreground">{category.services.length} total</p>
                </div>
                <ul className="mt-3 max-h-56 space-y-1 overflow-auto">
                  {category.services.map((service) => (
                    <li key={service.slug}>
                      <button
                        type="button"
                        className={cn(
                          'flex min-h-11 w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm',
                          selectedService?.slug === service.slug ? 'bg-orange-500/15 font-bold' : 'hover:bg-card-muted',
                        )}
                        onClick={() => setServiceSlug(service.slug)}
                      >
                        <span>
                          {service.name}
                          {service.status === 'archived' ? ' · archived' : ''}
                        </span>
                        <span className="text-xs text-muted-foreground">{service.pricing_model}</span>
                      </button>
                    </li>
                  ))}
                </ul>

                {selectedService ? (
                  <div className="mt-4 space-y-3 border-t border-border/50 pt-4">
                    <Input
                      label="Service name"
                      value={selectedService.name}
                      disabled={!canEdit}
                      onChange={(event) => patchService({ ...selectedService, name: event.target.value })}
                    />
                    <div className="grid gap-3 sm:grid-cols-3">
                      <label className="flex flex-col gap-1 text-sm font-semibold">
                        Quantity question
                        <select
                          className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm font-normal"
                          value={selectedService.quantity_mode ?? ''}
                          disabled={!canEdit}
                          onChange={(event) =>
                            patchService({
                              ...selectedService,
                              quantity_mode: event.target.value === '' ? undefined : (event.target.value as 'count' | 'none'),
                            })
                          }
                        >
                          <option value="">Category default</option>
                          <option value="count">Ask how many</option>
                          <option value="none">Do not ask (1)</option>
                        </select>
                      </label>
                      {(['unit_singular', 'unit_plural'] as const).map((key) => (
                        <Input
                          key={key}
                          label={key === 'unit_singular' ? 'Unit word, one' : 'Unit word, many'}
                          value={selectedService[key] ?? ''}
                          disabled={!canEdit}
                          maxLength={30}
                          onChange={(event) => patchService({ ...selectedService, [key]: event.target.value || undefined })}
                        />
                      ))}
                      {QUANTITY_NUMBERS.map(([key, label]) => (
                        <Input
                          key={key}
                          label={label}
                          type="number"
                          value={selectedService[key] ?? ''}
                          disabled={!canEdit}
                          onChange={(event) =>
                            patchService({
                              ...selectedService,
                              [key]: event.target.value === '' ? undefined : Number(event.target.value),
                            })
                          }
                        />
                      ))}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Input
                        label="Min"
                        type="number"
                        value={selectedService.min_value ?? ''}
                        disabled={!canEdit}
                        onChange={(event) =>
                          patchService({
                            ...selectedService,
                            min_value: event.target.value === '' ? undefined : Number(event.target.value),
                          })
                        }
                      />
                      <Input
                        label="Max"
                        type="number"
                        value={selectedService.max_value ?? ''}
                        disabled={!canEdit}
                        onChange={(event) =>
                          patchService({
                            ...selectedService,
                            max_value: event.target.value === '' ? undefined : Number(event.target.value),
                          })
                        }
                      />
                      <Input
                        label="Lead time (hours)"
                        type="number"
                        value={selectedService.default_lead_time_hours}
                        disabled={!canEdit}
                        onChange={(event) =>
                          patchService({
                            ...selectedService,
                            default_lead_time_hours: Number(event.target.value) || 0,
                          })
                        }
                      />
                    </div>
                    <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
                      <input
                        type="checkbox"
                        checked={selectedService.regulated}
                        disabled={!canEdit}
                        onChange={(event) => patchService({ ...selectedService, regulated: event.target.checked })}
                      />
                      Regulated service
                    </label>
                    <Button
                      variant="secondary"
                      disabled={!canEdit}
                      onClick={() => applyEdit(archiveService(category, selectedService.slug))}
                    >
                      Archive service
                    </Button>
                  </div>
                ) : null}
              </div>

              {selectedService ? (
                <PresenceChecksPanel categorySlug={category.category_slug} service={selectedService} canEdit={canEdit} />
              ) : null}

              <div className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5">
                <h3 className="text-base font-extrabold">Publish</h3>
                <Input
                  className="mt-3"
                  label="Change note"
                  value={changeNote}
                  disabled={!canPublish}
                  onChange={(event) => setChangeNote(event.target.value)}
                  hint="Required. Example: Add gele service bands for weddings."
                />
                <Button
                  className="mt-3"
                  disabled={!canPublish || busy || changeNote.trim() === ''}
                  onClick={() =>
                    void run(async () => {
                      const result = await store.publish(changeNote);
                      if (result.ok) setChangeNote('');
                      return result;
                    }, 'Published. Every surface picks this up within a minute.')
                  }
                >
                  Publish all drafts
                </Button>
                <p className="mt-2 text-xs text-muted-foreground">
                  Publishing sends every category that is not draft. Drafts are saved first.
                </p>
                <ul className="mt-4 space-y-2">
                  {store.versions.slice(0, 6).map((version) => (
                    <li
                      key={version.version}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border/60 px-3 py-2 text-sm"
                    >
                      <span>
                        v{version.version} · {version.changeNote} · {version.categoryCount} categories
                      </span>
                      {version.version !== store.publishedVersion ? (
                        <button
                          type="button"
                          className="min-h-11 text-xs font-bold text-orange-700 disabled:opacity-40"
                          disabled={!canPublish || busy}
                          onClick={() => {
                            if (!window.confirm(`Roll back to v${version.version}? This publishes it again as a new version.`)) return;
                            void run(() => store.rollback(version.version), `Rolled back to v${version.version}.`);
                          }}
                        >
                          Roll back
                        </button>
                      ) : (
                        <span className="text-xs font-bold text-success">Live</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5">
                <h3 className="text-base font-extrabold">Catalog gaps</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Searches nobody could match. Add the word to a service, then the gap is cleared.
                </p>
                <ul className="mt-3 space-y-3">
                  {store.gaps.length === 0 ? (
                    <li className="text-sm text-muted-foreground">No gaps right now.</li>
                  ) : null}
                  {store.gaps.map((gap) => {
                    const gapCat = drafts.find((item) => item.category_slug === gapCategory);
                    return (
                      <li key={gap.id} className="rounded-xl border border-border/60 px-3 py-3">
                        <p className="text-sm font-extrabold">{gap.term}</p>
                        <p className="text-xs text-muted-foreground">Searched {countOf(gap.hitCount, 'time')}</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <select
                            className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm"
                            value={gapCategory}
                            disabled={!canEdit}
                            onChange={(event) => {
                              setGapCategory(event.target.value);
                              setGapService('');
                            }}
                          >
                            <option value="">Pick category</option>
                            {drafts.map((item) => (
                              <option key={item.category_slug} value={item.category_slug}>
                                {item.category_name}
                              </option>
                            ))}
                          </select>
                          <select
                            className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm"
                            value={gapService}
                            disabled={!canEdit || !gapCat}
                            onChange={(event) => setGapService(event.target.value)}
                          >
                            <option value="">Pick service</option>
                            {(gapCat?.services ?? []).map((service) => (
                              <option key={service.slug} value={service.slug}>
                                {service.name}
                              </option>
                            ))}
                          </select>
                          <Button
                            variant="secondary"
                            disabled={!canEdit || busy || !gapCategory || !gapService}
                            onClick={() =>
                              void run(
                                () => store.addGapAlias(gap.id, gap.term, gapCategory, gapService),
                                `Added “${gap.term}” as a search word. Publish to go live.`,
                              )
                            }
                          >
                            Add as search word
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </section>
          ) : null}

          {category ? (
            <aside className="space-y-4">
              <div className="rounded-2xl border border-border/60 bg-card p-4">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-orange-text">Live preview</p>
                <h3 className="mt-2 text-base font-extrabold">{selectedService?.name ?? 'Pick a service'}</h3>
                {selectedService ? (
                  <>
                    <Input
                      className="mt-3"
                      label="Preview quantity"
                      type="number"
                      value={previewQty}
                      onChange={(event) => setPreviewQty(Number(event.target.value) || 1)}
                    />
                    {quotePreview ? (
                      <p className="mt-3 text-sm font-semibold">
                        Quote:{' '}
                        {quotePreview.customQuoteNeeded
                          ? 'Custom quote needed'
                          : formatNairaFromKobo(quotePreview.amountMinor)}
                      </p>
                    ) : (
                      <p className="mt-3 text-sm text-muted-foreground">Quote-only or no bands.</p>
                    )}
                    {rateValidation ? (
                      <p className={cn('mt-2 text-xs font-semibold', rateValidation.ok ? 'text-foreground' : 'text-danger')}>
                        Rate card {rateValidation.ok ? 'valid' : rateValidation.errors[0]}
                      </p>
                    ) : null}
                    {requestPreview ? (
                      <div className="mt-4">
                        <p className="text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Buyer questions</p>
                        <ul className="mt-2 space-y-1 text-sm">
                          {requestPreview.dimensionQuestions.map((question) => (
                            <li key={question.key}>{question.label}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {tree ? (
                      <p className="mt-4 text-xs text-muted-foreground">
                        Tree v{tree.version} · {tree.types.length} types ·{' '}
                        {categoryAvailability(category.status) === 'hidden' ? 'hidden from buyers' : 'visible to buyers'}
                      </p>
                    ) : null}
                  </>
                ) : null}
              </div>
            </aside>
          ) : null}
        </div>
      )}

      {store.invalidDrafts.length > 0 ? (
        <div className="rounded-2xl border border-danger/40 bg-card p-4 text-sm">
          <p className="font-bold text-danger">Some drafts do not pass validation and are not shown here:</p>
          <ul className="mt-2 list-disc pl-5">
            {store.invalidDrafts.map((row) => (
              <li key={row.slug}>
                {row.slug}: {row.errors[0] ?? 'invalid'}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {error ? <p className="text-sm font-medium text-danger">{error}</p> : null}
      {message ? <p className="text-sm font-medium text-foreground">{message}</p> : null}
    </div>
  );
}
