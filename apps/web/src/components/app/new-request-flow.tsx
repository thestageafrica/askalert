'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  buildRequestSchema,
  bookingKindOf,
  buildSnapshotFromSeed,
  isServiceOffered,
  CATALOG_STRUCTURE_VERSION,
  CATEGORY_AVAILABILITY_MESSAGE,
  categoryAvailability,
  dimensionLabel,
  findCatalogSeedBySlug,
  listLiveCatalogSeeds,
  quantityPhrase,
  quantityRules,
  resolveCatalogTree,
  type CatalogCategorySeed,
  type ResolvedCatalogTree,
} from '@askalert/catalog';
import { buildGeoLookup, findNode, listGeoSeedNodes, type LocationRule } from '@askalert/geo';
import { createMoney, formatNaira, formatNairaInput, parseNairaInput } from '@askalert/payments/browser';
import { Button, Input, LocationSelect, cn } from '@askalert/ui';
import {
  attributesToSend,
  BUYER_REQUEST_STEPS,
  emptyBuyerRequestDraft,
  inspectionNeed,
  lagosToday,
  nextBuyerStep,
  previousBuyerStep,
  validateBuyerStep,
  wantsInspection,
  type BuyerRequestDraft,
  type BuyerRequestStepId,
} from '../../lib/app/buyer-request';
import {
  buildOfflineMatchPreviewVendors,
  matchBuyerRequest,
} from '../../lib/app/buyer-matching';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { involvementOptions } from '../../lib/app/involvement';
import { AGENT_MODES_OFF, effectiveInvolvement, modeAvailable, type AgentModes } from '../../lib/app/agent-modes';
import { useAgentModes } from '../../lib/app/use-agent-modes';
import { useMockStore } from '../../lib/app/mock-store';
import { usePlanStore } from '../../lib/app/plan-store';
import { draftFromServicePrefill, readServicePrefill } from '../../lib/app/service-search';
import { navigateStatic, requestHref } from '../../lib/app/static-nav';
import type { AppRequestPayload, InvolvementMode } from '../../lib/app/types';
import { useCatalogVersion } from '../../lib/catalog/catalog-sync';
import { useCategory } from '../../lib/use-categories';
import { dropDraft, keepDraft, loadDraft, saveDraft } from '../../lib/app/request-draft';
import { addRequestPhoto } from '../../lib/app/request-media';
import { QUICK_TIMES, encouragement, popularAreas, quickDays } from '../../lib/app/request-steps';
import { useAuth } from '../../lib/auth/auth-provider';
import { Choice, QuickPick } from '../request-flow/choice';
import { ExtrasStep } from '../request-flow/extras-step';
import type { PickedPhoto } from '../request-flow/photo-picker';
import { StepIntro } from '../request-flow/step-intro';
import { AppHeader } from './app-header';
import { DirectVendorNote } from './direct-vendor-note';
import { loadDirectVendor, type DirectVendor } from '../../lib/app/direct-vendor';
import { notifyFirstRequestCreated } from './push-prompt';

export function NewRequestFlow({ categorySlug }: { categorySlug: string }) {
  const { createRequest } = useMockStore();
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const { check, refresh: refreshPlan, usingMockFallback } = usePlanStore();
  const { category: engineCategory, loading: engineLoading } = useCategory(categorySlug);

  // A new published catalog or geography re-reads everything below. The draft stays as it is.
  const catalogVersion = useCatalogVersion();

  const catalogSeed = useMemo(() => {
    const found = findCatalogSeedBySlug(categorySlug) ?? null;
    if (found?.status === 'archived' && found.redirect_slug) {
      return findCatalogSeedBySlug(found.redirect_slug) ?? found;
    }
    return found;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categorySlug, catalogVersion]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const allSeeds = useMemo(() => listLiveCatalogSeeds(), [catalogVersion]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const geoNodes = useMemo(() => listGeoSeedNodes(), [catalogVersion]);

  const tree = useMemo((): ResolvedCatalogTree | null => {
    if (!catalogSeed) {
      return null;
    }
    const services = catalogSeed.services.filter((s) => isServiceOffered(catalogSeed.category_slug, s.slug));
    return resolveCatalogTree(buildSnapshotFromSeed({ ...catalogSeed, services }));
  }, [catalogSeed, catalogVersion]);

  const snapshot = useMemo(
    () => (catalogSeed ? buildSnapshotFromSeed(catalogSeed) : null),
    [catalogSeed],
  );

  const [draft, setDraft] = useState<BuyerRequestDraft>(() =>
    emptyBuyerRequestDraft({
      categorySlug: catalogSeed?.category_slug ?? categorySlug,
      catalogVersion: CATALOG_STRUCTURE_VERSION,
      currentStep: catalogSeed ? 'type' : 'category',
    }),
  );
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  /** What the send button says while it works; null when idle. */
  const [sending, setSending] = useState<string | null>(null);
  /** Opened from the summary, so Continue goes back there. */
  const [fromReview, setFromReview] = useState(false);
  const card = useRef<HTMLFormElement>(null);
  const loadedModes = useAgentModes();
  const modes = loadedModes ?? AGENT_MODES_OFF;
  useEffect(() => {
    // A saved draft that picked a mode which is off falls back to Match. Waits until the switches are known.
    if (loadedModes) {
      setDraft((d) => {
        const involvement = effectiveInvolvement(d.involvement, loadedModes);
        return involvement === d.involvement ? d : { ...d, involvement };
      });
    }
  }, [loadedModes, draft.involvement]);

  // Opened from a vendor's own link: the request goes to that vendor only.
  const [forVendor, setForVendor] = useState<DirectVendor | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('for');
    if (id) void loadDirectVendor(id).then(setForVendor);
  }, []);

  const started = useRef(false);
  useEffect(() => {
    // "Start request" on a service opens the flow with that service already picked.
    const prefill = catalogSeed ? readServicePrefill(window.location.search, tree) : null;
    if (catalogSeed && prefill) {
      const fresh = draftFromServicePrefill(catalogSeed.category_slug, prefill);
      started.current = true;
      setDraft(fresh);
      window.history.replaceState(null, '', window.location.pathname);
      setReady(true);
      return;
    }

    // Travel & Tour links here with the service already chosen; the buyer still picks the type.
    const linked = new URLSearchParams(window.location.search).get('linked');
    if (linked && catalogSeed && tree?.types.some((type) => type.services.some((row) => row.slug === linked))) {
      const fresh = emptyBuyerRequestDraft({
        categorySlug: catalogSeed.category_slug,
        catalogVersion: CATALOG_STRUCTURE_VERSION,
        items: [{ serviceSlug: linked, quantity: 1, attributes: {} }],
        currentStep: 'type',
      });
      started.current = true;
      setDraft(fresh);
      window.history.replaceState(null, '', window.location.pathname);
      setReady(true);
      return;
    }

    // Already started here: a refreshed catalog must not take the answers away.
    if (started.current) return;
    let live = true;
    void (userId ? loadDraft(userId) : Promise.resolve(null)).then((saved) => {
      if (!live || started.current) return;
      started.current = true;
      if (saved && saved.categorySlug === (catalogSeed?.category_slug ?? categorySlug)) setDraft(saved);
      else if (catalogSeed) {
        setDraft(emptyBuyerRequestDraft({ categorySlug: catalogSeed.category_slug, catalogVersion: CATALOG_STRUCTURE_VERSION, currentStep: 'type' }));
      }
      setReady(true);
    });
    return () => {
      live = false;
    };
  }, [categorySlug, catalogSeed, tree, userId]);

  const sent = useRef(false);
  useEffect(() => {
    if (!ready || !userId || sent.current) return;
    // Kept in memory at once; sent to the server when the typing stops, or when the person leaves the page.
    keepDraft(userId, draft);
    const save = () => void saveDraft(userId, draft);
    const leaving = () => {
      if (document.visibilityState === 'hidden' && !sent.current) save();
    };
    const timer = window.setTimeout(save, 1200);
    document.addEventListener('visibilitychange', leaving);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', leaving);
    };
  }, [draft, ready, userId]);

  const locationRule: LocationRule =
    (engineCategory as { location_rule?: LocationRule } | null)?.location_rule ?? 'specific';

  const requestSchema = useMemo(() => {
    if (!snapshot || !draft.typeSlug || draft.items.length === 0) {
      return null;
    }
    return buildRequestSchema(
      snapshot,
      draft.typeSlug,
      draft.items.map((item) => item.serviceSlug),
    );
  }, [snapshot, draft.typeSlug, draft.items]);

  const matchPreview = useMemo(() => {
    if (!tree || !draft.typeSlug || draft.items.length === 0 || !draft.locationSlug) {
      return null;
    }
    // Live path: matching runs on the server after submit. Offline demo only when Supabase is off.
    if (webSupabaseEnabled()) {
      return null;
    }
    const services = draft.items
      .map((item) => tree.types.flatMap((type) => type.services).find((s) => s.slug === item.serviceSlug))
      .filter((service): service is NonNullable<typeof service> => Boolean(service));
    const vendors = buildOfflineMatchPreviewVendors({
      categorySlug: draft.categorySlug,
      typeSlug: draft.typeSlug,
      items: draft.items,
      services,
      locationSlug: draft.locationSlug,
    });
    return matchBuyerRequest({
      draft,
      vendors,
      nodes: geoNodes,
    });
  }, [tree, draft, geoNodes]);

  const scheduled = bookingKindOf(draft.categorySlug, draft.items[0]?.serviceSlug) === 'scheduled_service';

  const inspection = inspectionNeed(
    draft.items
      .map((item) => tree?.types.flatMap((type) => type.services).find((s) => s.slug === item.serviceSlug))
      .filter((service): service is NonNullable<typeof service> => Boolean(service)),
  );

  const step = draft.currentStep;
  const shownStep = useRef(step);
  useEffect(() => {
    // A new question: read it out and start at its top. Not on the first one, which would move the page on arrival.
    if (!ready || shownStep.current === step) return;
    shownStep.current = step;
    card.current?.querySelector<HTMLElement>('[data-step-heading]')?.focus();
  }, [step, ready]);
  const stepNumber = BUYER_REQUEST_STEPS.indexOf(step) + 1;
  const progress = (stepNumber / BUYER_REQUEST_STEPS.length) * 100;

  const patchDraft = (patch: Partial<BuyerRequestDraft>) => {
    setDraft((current) => ({ ...current, ...patch, updatedAt: new Date().toISOString() }));
  };

  const areas = useMemo(() => (locationRule === 'none' ? [] : popularAreas(geoNodes)), [geoNodes, locationRule]);

  const onForm = (event: FormEvent) => {
    event.preventDefault();
    if (step === 'review') void onSubmit();
    else goNext();
  };

  const goNext = () => {
    const message = validateBuyerStep(step, draft, {
      locationRequired: locationRule !== 'none',
      inspection,
      scheduled,
    });
    if (message) {
      setError(message);
      return;
    }
    setError(null);
    if (fromReview) {
      // Another type starts with no service, so the summary would have a gap: go on step by step instead.
      setFromReview(false);
      if (draft.items.length > 0) {
        patchDraft({ currentStep: 'review' });
        return;
      }
    }
    const next = nextBuyerStep(step);
    if (next) {
      patchDraft({ currentStep: next });
    }
  };

  const goBack = () => {
    setError(null);
    if (fromReview) {
      setFromReview(false);
      patchDraft({ currentStep: 'review' });
      return;
    }
    const prev = previousBuyerStep(step);
    if (prev === 'category' && catalogSeed) {
      // Category came from the URL — stay on type.
      return;
    }
    if (prev) {
      patchDraft({ currentStep: prev });
    }
  };

  const onSubmit = async () => {
    if (!tree || !catalogSeed || sending) {
      return;
    }
    for (const item of BUYER_REQUEST_STEPS) {
      if (item === 'review') {
        continue;
      }
      const message = validateBuyerStep(item, draft, {
        locationRequired: locationRule !== 'none',
        inspection,
        scheduled,
      });
      if (message) {
        setError(message);
        patchDraft({ currentStep: item });
        return;
      }
    }

    const vendorsToAsk = Math.max(3, matchPreview?.vendorsCovering ?? 3);
    const startGate = check('start_request');
    // Signed in, the server decides: past the allowance it takes the extra request from credit.
    if (startGate.outcome === 'block' && usingMockFallback) {
      setError(`${startGate.reason} ${startGate.nextStep}`);
      return;
    }
    for (let i = 0; i < vendorsToAsk; i += 1) {
      const vendorGate = check('contact_vendors', i);
      if (vendorGate.outcome === 'block') {
        setError(`${vendorGate.reason} ${vendorGate.nextStep}`);
        return;
      }
    }

    const typeName =
      tree.types.find((type) => type.slug === draft.typeSlug)?.name ?? draft.typeSlug;
    const serviceNames = draft.items.map((item) => {
      const service = tree.types
        .flatMap((type) => type.services)
        .find((row) => row.slug === item.serviceSlug);
      return service?.name ?? item.serviceSlug;
    });
    const title = `${typeName} · ${serviceNames.slice(0, 2).join(' + ')}${
      serviceNames.length > 2 ? '…' : ''
    }`;

    const payload: AppRequestPayload = {
      catalogVersion: draft.catalogVersion,
      typeSlug: draft.typeSlug,
      typeName,
      items: draft.items.map((item) => ({
        serviceSlug: item.serviceSlug,
        serviceName:
          tree.types.flatMap((type) => type.services).find((s) => s.slug === item.serviceSlug)
            ?.name ?? item.serviceSlug,
        quantity: item.quantity,
        attributes: item.attributes,
      })),
      attributes: attributesToSend(draft.attributes, inspection),
      startDate: draft.startDate,
      endDate: draft.endDate || undefined,
      startTime: draft.startTime || undefined,
      location: {
        stateSlug: draft.stateSlug,
        locationSlug: draft.locationSlug,
        venueText: draft.venueText || undefined,
      },
      budgetMinMinor: draft.budgetMinMinor,
      budgetMaxMinor: draft.budgetMaxMinor,
      forVendor: forVendor?.open ? forVendor.id : undefined,
    };

    setSending('Sending your request');
    try {
      const request = await createRequest({
        categorySlug: tree.categorySlug,
        categoryName: tree.categoryName,
        title,
        involvement: effectiveInvolvement(draft.involvement, modes),
        answers: {
          type: draft.typeSlug,
          services: draft.items.map((item) => item.serviceSlug),
          location: draft.locationSlug,
          date: draft.startDate,
          budgetMaxMinor: draft.budgetMaxMinor,
        },
        payload,
      });

      sent.current = true;
      if (userId) void dropDraft(userId);
      let missed = 0;
      for (const [index, photo] of photos.entries()) {
        setSending(`Adding photo ${index + 1} of ${photos.length}`);
        // The request is already in; a photo that fails can be added again on its page.
        if (await addRequestPhoto(request.id, photo)) missed += 1;
      }
      notifyFirstRequestCreated();
      void refreshPlan();
      navigateStatic(`${requestHref(request.id)}&sent=1${missed > 0 ? `&missed=${missed}` : ''}`);
    } catch (err) {
      setSending(null);
      setError(err instanceof Error ? err.message : 'Could not send your request. Please try again.');
    }
  };

  if (engineLoading || !ready) {
    return (
      <div className="py-4" aria-busy="true">
        <AppHeader title="Loading…" subtitle="Preparing your ask." />
        <div className="mt-6 h-40 animate-pulse rounded-2xl bg-card-muted" />
      </div>
    );
  }

  const availability = catalogSeed ? categoryAvailability(catalogSeed.status) : 'hidden';

  if (availability === 'back_soon') {
    return (
      <div className="py-4">
        <AppHeader
          title={CATEGORY_AVAILABILITY_MESSAGE.back_soon ?? 'Back soon'}
          subtitle="We have paused this category for now."
        />
        <div className="mt-6 rounded-2xl border border-dashed border-border bg-card p-5 text-center">
          <p className="text-sm text-muted-foreground">Pick another category from Home.</p>
          <Button href="/app" className="mt-4">
            Back home
          </Button>
        </div>
      </div>
    );
  }

  if (!catalogSeed || !tree || availability === 'hidden') {
    return (
      <div className="py-4">
        <AppHeader title="Category unavailable" subtitle="This category is not in the catalog yet." />
        <div className="mt-6 rounded-2xl border border-dashed border-border bg-card p-5 text-center">
          <p className="text-sm text-muted-foreground">
            Pick a live category from Home.
          </p>
          <Button href="/app" className="mt-4">
            Back home
          </Button>
        </div>
      </div>
    );
  }

  if (catalogSeed.status === 'archived') {
    return (
      <div className="py-4">
        <AppHeader title="Category moved" subtitle="This ask now lives under Auto services." />
        <div className="mt-6 rounded-2xl border border-dashed border-border bg-card p-5 text-center">
          <Button href="/app/new/auto-services" className="mt-2">
            Open Auto services
          </Button>
        </div>
      </div>
    );
  }

  const typeLabel = tree.typeLabel || 'Type';

  return (
    <div>
      <div className="lg:hidden">
        <AppHeader
          title={tree.categoryName}
          subtitle={
            CATEGORY_AVAILABILITY_MESSAGE[availability] ??
            encouragement(stepNumber - 1, BUYER_REQUEST_STEPS.length)
          }
        />
      </div>

      <div className="hidden px-0 pb-4 pt-2 lg:block">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-text">
          New request
        </p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-foreground">
          {tree.categoryName}
        </h1>
        <p className="mt-2 max-w-xl text-sm text-muted-foreground">
          {encouragement(stepNumber - 1, BUYER_REQUEST_STEPS.length)}
        </p>
      </div>

      <div className="space-y-5 pt-2 lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(17rem,0.8fr)] lg:items-start lg:gap-8 lg:space-y-0">
        <div className="space-y-5">
          <DirectVendorNote vendor={forVendor} onRemove={() => setForVendor(null)} />
          <div className="rounded-[1.5rem] border border-border/60 bg-[radial-gradient(90%_80%_at_0%_0%,_color-mix(in_srgb,var(--orange-500)_12%,transparent),_transparent_55%),var(--card)] p-4 shadow-sm sm:p-5">
            <div
              className="h-2.5 overflow-hidden rounded-full bg-border/80"
              role="progressbar"
              aria-valuenow={Math.round(progress)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Request progress"
              aria-valuetext={`Step ${stepNumber} of ${BUYER_REQUEST_STEPS.length}`}
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-orange-500 to-orange-400 motion-safe:transition-[width] motion-safe:duration-500 motion-safe:ease-out"
                style={{ width: `${progress}%` }}
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-muted-foreground">
                Step {stepNumber} of {BUYER_REQUEST_STEPS.length}
              </p>
              <p className="rounded-full border border-orange-500/25 bg-orange-500/10 px-2.5 py-1 text-xs font-bold text-foreground">
                {labelForStep(step, typeLabel)}
              </p>
            </div>
          </div>

          <form ref={card} noValidate onSubmit={onForm} className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm lg:p-7">
            <div key={step} className="plans-rise">
            {step === 'category' ? (
              <CategoryStep
                seeds={allSeeds}
                selected={draft.categorySlug}
                onSelect={(slug) =>
                  patchDraft({
                    categorySlug: slug,
                    typeSlug: '',
                    items: [],
                    attributes: {},
                    catalogVersion: CATALOG_STRUCTURE_VERSION,
                  })
                }
              />
            ) : null}

            {step === 'type' ? (
              <TypeStep
                typeLabel={typeLabel}
                types={tree.types}
                selected={draft.typeSlug}
                onSelect={(slug) =>
                  patchDraft({
                    typeSlug: slug,
                    // Picking the same type again keeps the service chosen on the all-services page, and so does
                    // the first type after a Travel & Tour link.
                    items:
                      slug === draft.typeSlug ||
                      (!draft.typeSlug &&
                        draft.items.every((item) =>
                          tree.types.find((type) => type.slug === slug)?.services.some((row) => row.slug === item.serviceSlug),
                        ))
                        ? draft.items
                        : [],
                    attributes: slug === draft.typeSlug ? draft.attributes : {},
                  })
                }
              />
            ) : null}

            {step === 'services' ? (
              <ServicesStep
                tree={tree}
                typeSlug={draft.typeSlug}
                selected={draft.items.map((item) => item.serviceSlug)}
                onToggle={(serviceSlug) => {
                  const exists = draft.items.some((item) => item.serviceSlug === serviceSlug);
                  const service = tree.types
                    .flatMap((type) => type.services)
                    .find((row) => row.slug === serviceSlug);
                  const uncounted = quantityRules(draft.categorySlug, serviceSlug).mode === 'none';
                  const defaultQty = uncounted ? 1 : (service?.min_value ?? 1);
                  // A scheduled service is booked on its own.
                  const alone = (slug: string) => bookingKindOf(draft.categorySlug, slug) === 'scheduled_service';
                  const kept = alone(serviceSlug) ? [] : draft.items.filter((item) => !alone(item.serviceSlug));
                  patchDraft({
                    items: exists
                      ? draft.items.filter((item) => item.serviceSlug !== serviceSlug)
                      : [
                          ...kept,
                          { serviceSlug, quantity: defaultQty, attributes: {} },
                        ],
                  });
                }}
              />
            ) : null}

            {step === 'details' && requestSchema ? (
              <DetailsStep
                tree={tree}
                draft={draft}
                dimensionQuestions={requestSchema.dimensionQuestions}
                attributeQuestions={requestSchema.attributeQuestions}
                onQuantity={(serviceSlug, quantity) =>
                  patchDraft({
                    items: draft.items.map((item) =>
                      item.serviceSlug === serviceSlug ? { ...item, quantity } : item,
                    ),
                  })
                }
                onAttribute={(key, value) =>
                  patchDraft({
                    attributes: { ...draft.attributes, [key]: value },
                  })
                }
              />
            ) : null}

            {step === 'extras' ? (
              <ExtrasStep
                words={String(draft.attributes.problem ?? '')}
                photos={photos}
                onWords={(problem) => patchDraft({ attributes: { ...draft.attributes, problem } })}
                onPhotos={setPhotos}
              />
            ) : null}

            {step === 'date' ? (
              <DateStep
                draft={draft}
                scheduled={scheduled}
                onChange={(patch) => patchDraft(patch)}
              />
            ) : null}

            {step === 'location' ? (
              <div className="space-y-4">
                <StepIntro
                  title="Where is this?"
                  body="Pick the area. Your address stays private until you have paid."
                />
                {areas.length > 0 ? (
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Popular areas">
                    {areas.map((area) => (
                      <QuickPick key={area.locationSlug} on={draft.locationSlug === area.locationSlug} onPick={() => patchDraft({ stateSlug: area.stateSlug, locationSlug: area.locationSlug })}>
                        {area.name}
                      </QuickPick>
                    ))}
                  </div>
                ) : null}
                <LocationSelect
                  nodes={geoNodes}
                  locationRule={locationRule}
                  value={{ stateSlug: draft.stateSlug, locationSlug: draft.locationSlug }}
                  onChange={(value) =>
                    patchDraft({
                      stateSlug: value.stateSlug,
                      locationSlug: value.locationSlug,
                    })
                  }
                />
                {scheduled ? null : (
                  <Input
                    label="Venue or address (optional)"
                    value={draft.venueText}
                    onChange={(event) => patchDraft({ venueText: event.target.value })}
                    hint="Private until payment."
                  />
                )}
              </div>
            ) : null}

            {step === 'budget' ? (
              <BudgetStep draft={draft} onChange={(patch) => patchDraft(patch)} />
            ) : null}

            {step === 'involvement' ? (
              <InvolvementStep
                value={draft.involvement}
                onChange={(involvement) => patchDraft({ involvement })}
                modes={modes}
              />
            ) : null}

            {step === 'review' ? (
              <ReviewAskStep
                tree={tree}
                draft={draft}
                matchPreview={matchPreview}
                geoNodes={geoNodes}
                photoCount={photos.length}
                onEdit={(next) => {
                  setFromReview(true);
                  patchDraft({ currentStep: next });
                }}
              />
            ) : null}

            </div>
            {error ? <p role="alert" className="mt-4 text-sm font-medium text-danger">{error}</p> : null}

            <div className="mt-6 flex gap-3">
              <Button
                type="button"
                variant="ghost"
                className="min-h-11 flex-1"
                onClick={goBack}
                disabled={sending !== null || step === 'type' || (step === 'category' && Boolean(catalogSeed))}
              >
                Back
              </Button>
              {step === 'review' ? (
                <Button type="submit" className="min-h-11 flex-[2]" loading={sending !== null} disabled={sending !== null}>
                  {sending ?? 'Send my request'}
                </Button>
              ) : (
                <Button type="submit" className="min-h-11 flex-[2]">
                  {fromReview ? 'Save and go back' : step === 'extras' && photos.length === 0 && !draft.attributes.problem ? 'Skip' : 'Continue'}
                </Button>
              )}
            </div>
            {userId && step !== 'review' ? <p className="mt-3 text-center text-xs text-muted-foreground">Your answers are saved as you go. Only you can see them. Photos are added when you send.</p> : null}
          </form>
        </div>

        <aside className="hidden lg:sticky lg:top-24 lg:block">
          <LiveSummary tree={tree} draft={draft} matchPreview={matchPreview} />
          <div className="mt-4 rounded-[1.5rem] border border-border/60 bg-navy-950 p-5 text-surface shadow-sm">
            <p className="text-sm font-extrabold">What happens next</p>
            <ol className="mt-3 list-decimal space-y-2 pl-4 text-sm text-surface/75">
              <li>We match vendors that cover this service and location.</li>
              <li>Their prices come in here. You can chat first.</li>
              <li>You choose, see the full cost, then pay.</li>
            </ol>
          </div>
        </aside>
      </div>
    </div>
  );
}

function CategoryStep({
  seeds,
  selected,
  onSelect,
}: {
  seeds: readonly CatalogCategorySeed[];
  selected: string;
  onSelect: (slug: string) => void;
}) {
  return (
    <div>
      <StepIntro title="What do you need?" body="Start with a category." />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {seeds.map((seed) => (
          <button
            key={seed.category_slug}
            type="button"
            className={cn(
              'min-h-11 rounded-2xl border px-4 py-3 text-left text-sm font-bold',
              selected === seed.category_slug
                ? 'border-orange-500 bg-orange-500/10'
                : 'border-border bg-card-muted',
            )}
            onClick={() => onSelect(seed.category_slug)}
          >
            {seed.category_name}
          </button>
        ))}
      </div>
    </div>
  );
}

function TypeStep({
  typeLabel,
  types,
  selected,
  onSelect,
}: {
  typeLabel: string;
  types: ResolvedCatalogTree['types'];
  selected: string;
  onSelect: (slug: string) => void;
}) {
  return (
    <div>
      <StepIntro
        title={`Which ${typeLabel.toLowerCase()}?`}
        body="Pick the closest one."
      />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {types
          .filter((type) => type.status === 'active')
          .map((type) => (
            <Choice key={type.slug} on={selected === type.slug} onPick={() => onSelect(type.slug)}>
              {type.name}
            </Choice>
          ))}
      </div>
    </div>
  );
}

function ServicesStep({
  tree,
  typeSlug,
  selected,
  onToggle,
}: {
  tree: ResolvedCatalogTree;
  typeSlug: string;
  selected: string[];
  onToggle: (slug: string) => void;
}) {
  const type = tree.types.find((item) => item.slug === typeSlug);
  const services = type?.services.filter((service) => service.status === 'active') ?? [];

  return (
    <div>
      <StepIntro
        title="What should they do?"
        body="Pick one or more."
      />
      <div className="space-y-2">
        {services.map((service) => {
          const on = selected.includes(service.slug);
          return (
            <Choice key={service.slug} on={on} onPick={() => onToggle(service.slug)}
              note={<>{dimensionLabel(service.dimension)}{service.min_value != null ? ` · from ${service.min_value}` : ''}</>}>
              {service.name}
            </Choice>
          );
        })}
      </div>
    </div>
  );
}

function DetailsStep({
  tree,
  draft,
  dimensionQuestions,
  attributeQuestions,
  onQuantity,
  onAttribute,
}: {
  tree: ResolvedCatalogTree;
  draft: BuyerRequestDraft;
  dimensionQuestions: ReturnType<typeof buildRequestSchema>['dimensionQuestions'];
  attributeQuestions: ReturnType<typeof buildRequestSchema>['attributeQuestions'];
  onQuantity: (serviceSlug: string, quantity: number) => void;
  onAttribute: (key: string, value: string | number | boolean) => void;
}) {
  // Date and area belong in their own steps — skip them here.
  const extraAttributes = attributeQuestions.filter(
    (attr) => attr.type !== 'date' && attr.type !== 'area',
  );
  const selectedServices = draft.items
    .map((item) => tree.types.flatMap((type) => type.services).find((row) => row.slug === item.serviceSlug))
    .filter((service): service is NonNullable<typeof service> => Boolean(service));
  const need = inspectionNeed(selectedServices);
  const needsInspection = need === 'required' || need === 'viewing';
  const inspecting = wantsInspection(draft.attributes, need);

  return (
    <div className="space-y-5">
      <StepIntro
        title={needsInspection ? 'Tell us about the job' : 'How much for each service?'}
        body={
          need === 'viewing'
            ? 'Say what you are looking for and when you can view it.'
            : needsInspection
              ? 'Describe the problem. You can add photos on the next step.'
              : 'Enter the quantity. Date and location come next.'
        }
      />
      {need !== 'none' ? (
        <div className="space-y-3 rounded-2xl border border-border/60 bg-background/70 p-4">
          <label className="block text-sm font-extrabold text-foreground" htmlFor="problem">
            {need === 'viewing' ? 'What are you looking for?' : 'What is wrong, or what do you want done?'}
          </label>
          <textarea
            id="problem"
            className="min-h-24 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground"
            maxLength={500}
            value={String(draft.attributes.problem ?? '')}
            onChange={(event) => onAttribute('problem', event.target.value)}
          />
          {need !== 'viewing' ? (
            <div>
              <p className="text-xs text-muted-foreground">
                {need === 'required'
                  ? 'This service usually needs an inspection before the vendor can give a job price. Untick if you do not want one; the vendor may still ask for it.'
                  : 'Some jobs need an inspection before the vendor can give a job price. Tick if you would like one.'}
              </p>
              <label className="mt-1 flex min-h-11 items-center gap-3 text-sm font-bold text-foreground">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-orange-500"
                  checked={inspecting}
                  onChange={(event) => onAttribute('inspection_requested', event.target.checked)}
                />
                I would like an inspection first
              </label>
            </div>
          ) : null}
          {inspecting ? (
            <fieldset>
              <legend className="text-sm font-extrabold text-foreground">
                Preferred date and time for {need === 'viewing' ? 'viewing' : 'inspection'}
              </legend>
              <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  label="Date"
                  type="date"
                  min={lagosToday()}
                  value={String(draft.attributes.inspection_date ?? '')}
                  onChange={(event) => onAttribute('inspection_date', event.target.value)}
                />
                <Input
                  label="Time"
                  type="time"
                  value={String(draft.attributes.inspection_time ?? '')}
                  onChange={(event) => onAttribute('inspection_time', event.target.value)}
                />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                This is your preference. The vendor confirms the time before you pay any fee.
              </p>
            </fieldset>
          ) : null}
        </div>
      ) : null}
      {dimensionQuestions.map((question) => {
        const serviceForQuestion = selectedServices.find((service) => service.slug === question.scopeSlug);
        if (
          quantityRules(draft.categorySlug, question.scopeSlug).mode === 'none' ||
          serviceForQuestion?.inspection_mode === 'required'
        ) {
          return null;
        }
        const item = draft.items.find((row) => row.serviceSlug === question.scopeSlug);
        const rules = quantityRules(draft.categorySlug, question.scopeSlug);
        return (
          <div key={question.key} className="rounded-2xl border border-border/60 bg-background/70 p-4">
            <p className="text-sm font-extrabold text-foreground">{question.label}</p>
            <Input
              className="mt-3"
              type="number"
              inputMode="numeric"
              value={item?.quantity ?? ''}
              onChange={(event) => {
                const raw = event.target.value;
                onQuantity(question.scopeSlug, raw === '' ? 0 : Math.min(Number(raw), rules.max ?? Number.MAX_SAFE_INTEGER));
              }}
              hint={
                rules.max != null
                  ? `Up to ${rules.max}`
                  : rules.plural
                    ? `In ${rules.plural}`
                    : undefined
              }
            />
          </div>
        );
      })}
      {extraAttributes.length > 0 ? (
        <div className="space-y-3">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
            Extra details
          </p>
          {extraAttributes.map((attr) => (
            <Input
              key={attr.key}
              label={attr.label}
              value={
                draft.attributes[attr.key] === undefined
                  ? ''
                  : String(draft.attributes[attr.key])
              }
              onChange={(event) => onAttribute(attr.key, event.target.value)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function DateStep({
  draft,
  scheduled,
  onChange,
}: {
  scheduled: boolean;
  draft: BuyerRequestDraft;
  onChange: (patch: Partial<BuyerRequestDraft>) => void;
}) {
  return (
    <div className="space-y-4">
      <StepIntro title="When do you need this?" body={scheduled ? 'Pick the day and the time.' : 'Pick the day. Add an end date if it takes longer than one day.'} />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Quick days">
        {quickDays().map((day) => <QuickPick key={day.label} on={draft.startDate === day.date} onPick={() => onChange({ startDate: day.date })}>{day.label}</QuickPick>)}
      </div>
      <Input
        label="Date"
        type="date"
        min={lagosToday()}
        value={draft.startDate}
        onChange={(event) => onChange({ startDate: event.target.value })}
      />
      {scheduled ? null : (
        <Input
          label="End date (optional)"
          type="date"
          min={draft.startDate || lagosToday()}
          value={draft.endDate}
          onChange={(event) => onChange({ endDate: event.target.value })}
        />
      )}
      {scheduled ? null : (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Quick times">
          {QUICK_TIMES.map((slot) => <QuickPick key={slot.label} on={draft.startTime === slot.time} onPick={() => onChange({ startTime: draft.startTime === slot.time ? '' : slot.time })}>{slot.label}</QuickPick>)}
        </div>
      )}
      <Input
        label={scheduled ? 'Pickup time' : 'Time (optional)'}
        type="time"
        value={draft.startTime}
        onChange={(event) => onChange({ startTime: event.target.value })}
      />
      {scheduled ? (
        <>
          <Input
            label="Pickup place"
            value={draft.venueText}
            maxLength={240}
            onChange={(event) => onChange({ venueText: event.target.value })}
            hint="For example the airport and terminal. Private until payment."
          />
          <Input
            label="Flight number (optional)"
            value={String(draft.items[0]?.attributes.flight_number ?? '')}
            maxLength={8}
            onChange={(event) =>
              onChange({
                items: draft.items.map((item) => ({
                  ...item,
                  attributes: { ...item.attributes, flight_number: event.target.value.toUpperCase() },
                })),
              })
            }
          />
        </>
      ) : null}
    </div>
  );
}

function BudgetStep({
  draft,
  onChange,
}: {
  draft: BuyerRequestDraft;
  onChange: (patch: Partial<BuyerRequestDraft>) => void;
}) {
  return (
    <div className="space-y-4">
      <StepIntro
        title="Do you have a budget in mind?"
        body="You can leave this blank."
      />
      <p className="flex items-center gap-3 rounded-2xl border border-border bg-card-muted px-4 py-3 text-sm font-semibold text-foreground">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0 text-orange-text"><path d="M7 10V8a5 5 0 0 1 10 0v2M6 10h12v10H6z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>
        Only you see this. Vendors are never shown your budget.
      </p>
      <Input
        label="Minimum (₦)"
        inputMode="decimal"
        value={
          draft.budgetMinMinor === null ? '' : formatNairaInput(draft.budgetMinMinor)
        }
        onChange={(event) => {
          const raw = event.target.value;
          onChange({
            budgetMinMinor: raw === '' ? null : (parseNairaInput(raw) ?? null),
          });
        }}
      />
      <Input
        label="Maximum (₦)"
        inputMode="decimal"
        value={
          draft.budgetMaxMinor === null ? '' : formatNairaInput(draft.budgetMaxMinor)
        }
        onChange={(event) => {
          const raw = event.target.value;
          onChange({
            budgetMaxMinor: raw === '' ? null : (parseNairaInput(raw) ?? null),
          });
        }}
      />
    </div>
  );
}

function InvolvementStep({
  value,
  onChange,
  modes,
}: {
  value: InvolvementMode;
  onChange: (value: InvolvementMode) => void;
  modes: AgentModes;
}) {
  return (
    <div>
      <StepIntro
        title="How involved should AskAlert be?"
        body="Choose how much of the chase you want us to handle."
      />
      <div className="space-y-2">
        {involvementOptions
          .filter((option) => modeAvailable(option.id, modes))
          .map((option) => (
          <button
            key={option.id}
            type="button"
            className={cn(
              'w-full min-h-11 rounded-2xl border px-4 py-3 text-left',
              value === option.id
                ? 'border-orange-500 bg-orange-500/10'
                : 'border-border bg-card-muted',
            )}
            onClick={() => onChange(option.id)}
          >
            <p className="text-sm font-extrabold text-foreground">
              {option.title}{' '}
              <span className="font-semibold text-orange-text">({option.label})</span>
            </p>
            <p className="mt-1 text-sm text-muted-foreground">{option.blurb}</p>
          </button>
        ))}
      </div>
    </div>
  );
}

function ReviewAskStep({
  tree,
  draft,
  matchPreview,
  geoNodes,
  photoCount,
  onEdit,
}: {
  tree: ResolvedCatalogTree;
  draft: BuyerRequestDraft;
  matchPreview: ReturnType<typeof matchBuyerRequest> | null;
  geoNodes: ReturnType<typeof listGeoSeedNodes>;
  photoCount: number;
  onEdit: (step: BuyerRequestStepId) => void;
}) {
  const typeName = tree.types.find((type) => type.slug === draft.typeSlug)?.name ?? draft.typeSlug;
  const involvement = involvementOptions.find((option) => option.id === draft.involvement);
  const lookup = buildGeoLookup(geoNodes);
  const locationNode = draft.locationSlug ? findNode(lookup, draft.locationSlug) : null;
  const stateNode = draft.stateSlug ? findNode(lookup, draft.stateSlug) : null;
  const locationLabel = locationNode?.name ?? draft.locationSlug.replaceAll('-', ' ');
  const stateLabel = stateNode?.name ?? draft.stateSlug.replaceAll('-', ' ');
  const whenLabel = formatReviewWhen(draft.startDate, draft.endDate, draft.startTime);
  const budgetLabel =
    draft.budgetMinMinor === null && draft.budgetMaxMinor === null
      ? 'No budget set'
      : `${draft.budgetMinMinor != null ? formatNaira(createMoney(draft.budgetMinMinor)) : '—'} – ${draft.budgetMaxMinor != null ? formatNaira(createMoney(draft.budgetMaxMinor)) : '—'}`;

  const need = inspectionNeed(
    draft.items
      .map((item) => tree.types.flatMap((type) => type.services).find((row) => row.slug === item.serviceSlug))
      .filter((service): service is NonNullable<typeof service> => Boolean(service)),
  );
  const sent = attributesToSend(draft.attributes, need);
  const inspectionLabel =
    need === 'none'
      ? null
      : sent.inspection_requested
        ? formatReviewWhen(String(sent.inspection_date ?? ''), '', String(sent.inspection_time ?? ''))
        : 'Not asked for';
  const extraAttributes = Object.entries(sent).filter(
    ([key, value]) => !key.startsWith('inspection_') && value !== '',
  );

  return (
    <div className="space-y-4">
      <div className="relative overflow-hidden rounded-[1.5rem] border border-orange-500/25 bg-[radial-gradient(120%_90%_at_100%_0%,_color-mix(in_srgb,var(--orange-500)_22%,transparent),_transparent_55%),linear-gradient(160deg,_color-mix(in_srgb,var(--navy-950)_6%,transparent),_transparent_50%),var(--card)] p-5">
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-orange-text">
          Ready to send
        </p>
        <h2 data-step-heading tabIndex={-1} className="mt-1 text-2xl font-extrabold tracking-tight text-foreground focus:outline-none">
          {typeName} · {tree.categoryName}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Have a quick look. Tap Edit to change anything.
        </p>
        {draft.items.some((item) => {
          const service = tree.types.flatMap((type) => type.services).find((row) => row.slug === item.serviceSlug);
          return service?.inspection_mode === 'required';
        }) ? (
          <p className="mt-4 rounded-2xl border border-orange-500/30 bg-orange-500/10 px-4 py-3 text-sm text-navy-950">
            Your inspection fee is credited toward the job if you hire this vendor on AskAlert within 14 days.
          </p>
        ) : null}
        {(findCatalogSeedBySlug(tree.categorySlug)?.vendor_requirements.length ?? 0) > 0 ? (
          <ul className="mt-4 flex flex-wrap gap-2">
            {findCatalogSeedBySlug(tree.categorySlug)?.vendor_requirements.map((item) => (
              <li
                key={item.key}
                className="rounded-full border border-orange-500/30 bg-orange-500/10 px-3 py-1 text-xs font-bold text-navy-950"
              >
                {item.label}
              </li>
            ))}
          </ul>
        ) : null}

        {matchPreview?.typicalPrice.showEstimate ? (
          <div className="mt-4 rounded-2xl border border-orange-500/30 bg-orange-500/10 px-4 py-3 text-navy-950">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-orange-text">
                  Typical price
                </p>
                <p className="mt-1 text-xl font-extrabold tabular-nums">
                  {formatNaira(createMoney(matchPreview.typicalPrice.minMinor))} –{' '}
                  {formatNaira(createMoney(matchPreview.typicalPrice.maxMinor))}
                </p>
              </div>
              <p className="rounded-full bg-orange-500/20 px-3 py-1.5 text-xs font-bold text-navy-950">
                {matchPreview.typicalPrice.vendorCount} vendors cover this
              </p>
            </div>
          </div>
        ) : matchPreview && matchPreview.vendorsCovering > 0 ? (
          <p className="mt-4 rounded-2xl border border-border/70 bg-background/80 px-4 py-3 text-sm text-muted-foreground">
            {matchPreview.vendorsCovering} vendor
            {matchPreview.vendorsCovering === 1 ? '' : 's'} may cover this. Typical price shows when
            at least 3 match.
          </p>
        ) : (
          <p className="mt-4 rounded-2xl border border-border/70 bg-background/80 px-4 py-3 text-sm text-muted-foreground">
            {matchPreview ? 'We will still send your request. Few vendors cover this place right now.' : 'We look for vendors as soon as you send it.'}
          </p>
        )}
      </div>

      <ReviewBlock title="What you need" onEdit={() => onEdit('services')}>
        <p className="text-sm font-semibold text-muted-foreground">{typeName}</p>
        <ul className="mt-3 space-y-2">
          {draft.items.map((item) => {
            const service = tree.types
              .flatMap((type) => type.services)
              .find((row) => row.slug === item.serviceSlug);
            return (
              <li
                key={item.serviceSlug}
                className="flex items-center justify-between gap-3 rounded-xl bg-background/80 px-3 py-2.5"
              >
                <span className="text-sm font-extrabold text-foreground">
                  {quantityPhrase(draft.categorySlug, item.serviceSlug, item.quantity, service?.name)}
                </span>
              </li>
            );
          })}
        </ul>
        {extraAttributes.length > 0 ? (
          <dl className="mt-3 space-y-2 border-t border-border/50 pt-3">
            {extraAttributes.map(([key, value]) => (
              <div key={key} className="flex justify-between gap-3 text-sm">
                <dt className="capitalize text-muted-foreground">
                  {key === 'problem' ? (need === 'viewing' ? 'Looking for' : 'What you told us') : key.replaceAll('_', ' ')}
                </dt>
                <dd className="font-semibold text-foreground">{String(value)}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </ReviewBlock>

      <ReviewBlock title="Photos" onEdit={() => onEdit('extras')}>
        <p className="text-sm font-extrabold text-foreground">{photoCount === 0 ? 'None added' : `${photoCount} ${photoCount === 1 ? 'photo' : 'photos'}`}</p>
      </ReviewBlock>

      {inspectionLabel ? (
        <ReviewBlock title={need === 'viewing' ? 'Viewing' : 'Inspection'} onEdit={() => onEdit('details')}>
          <p className="text-sm font-extrabold text-foreground">{inspectionLabel}</p>
        </ReviewBlock>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <ReviewBlock title="When" onEdit={() => onEdit('date')}>
          <p className="text-sm font-extrabold text-foreground">{whenLabel}</p>
        </ReviewBlock>
        <ReviewBlock title="Where" onEdit={() => onEdit('location')}>
          <p className="text-sm font-extrabold capitalize text-foreground">{locationLabel}</p>
          <p className="mt-1 text-xs text-muted-foreground">{stateLabel}</p>
          {draft.venueText ? (
            <p className="mt-2 text-sm text-muted-foreground">Venue: {draft.venueText}</p>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">No private venue text</p>
          )}
        </ReviewBlock>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <ReviewBlock title="Budget" onEdit={() => onEdit('budget')}>
          <p className="text-sm font-extrabold text-foreground">{budgetLabel}</p>
          <p className="mt-1 text-xs text-muted-foreground">Vendors do not see this.</p>
        </ReviewBlock>
        <ReviewBlock title="AskAlert role" onEdit={() => onEdit('involvement')}>
          <p className="text-sm font-extrabold text-foreground">
            {involvement?.title ?? draft.involvement}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{involvement?.blurb}</p>
        </ReviewBlock>
      </div>
    </div>
  );
}

function formatReviewWhen(startDate: string, endDate: string, startTime: string): string {
  if (!startDate) {
    return '—';
  }
  const start = formatFriendlyDate(startDate);
  if (endDate && endDate !== startDate) {
    return `${start} → ${formatFriendlyDate(endDate)}${startTime ? ` · ${startTime}` : ''}`;
  }
  return `${start}${startTime ? ` · ${startTime}` : ''}`;
}

function formatFriendlyDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value;
  }
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat('en-NG', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

function ReviewBlock({
  title,
  onEdit,
  children,
}: {
  title: string;
  onEdit: () => void;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-border/60 bg-card/80 p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-extrabold tracking-tight text-foreground">{title}</h3>
        <button
          type="button"
          className="min-h-11 shrink-0 rounded-xl px-3 text-xs font-bold text-orange-text hover:bg-orange-500/10"
          onClick={onEdit}
          aria-label={`Edit ${title.toLowerCase()}`}
        >
          Edit
        </button>
      </div>
      {children}
    </section>
  );
}

function LiveSummary({
  tree,
  draft,
  matchPreview,
}: {
  tree: ResolvedCatalogTree;
  draft: BuyerRequestDraft;
  matchPreview: ReturnType<typeof matchBuyerRequest> | null;
}) {
  const typeName = tree.types.find((type) => type.slug === draft.typeSlug)?.name;

  return (
    <div className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm">
      <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Live summary</p>
      <h2 className="mt-2 text-lg font-extrabold text-foreground">{tree.categoryName}</h2>
      {!typeName && draft.items.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">Answers appear here as you go.</p>
      ) : (
        <dl className="mt-4 space-y-2 text-sm">
          {typeName ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Type</dt>
              <dd className="text-right font-semibold">{typeName}</dd>
            </div>
          ) : null}
          {draft.items.length > 0 ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Services</dt>
              <dd className="text-right font-semibold">{draft.items.length}</dd>
            </div>
          ) : null}
          {draft.startDate ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Date</dt>
              <dd className="text-right font-semibold">{draft.startDate}</dd>
            </div>
          ) : null}
          {draft.locationSlug ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Location</dt>
              <dd className="capitalize text-right font-semibold">
                {draft.locationSlug.replaceAll('-', ' ')}
              </dd>
            </div>
          ) : null}
        </dl>
      )}
      {matchPreview?.typicalPrice.showEstimate ? (
        <div className="mt-4 rounded-xl border border-orange-500/25 bg-orange-500/10 px-3 py-3">
          <p className="text-[11px] font-bold uppercase tracking-wide text-orange-text">
            Typical price
          </p>
          <p className="mt-1 text-sm font-extrabold text-navy-950">
            {formatNaira(createMoney(matchPreview.typicalPrice.minMinor))} –{' '}
            {formatNaira(createMoney(matchPreview.typicalPrice.maxMinor))}
          </p>
          <p className="mt-1 text-xs font-semibold text-navy-950/80">
            {matchPreview.typicalPrice.vendorCount} vendors cover this
          </p>
        </div>
      ) : null}
    </div>
  );
}

function labelForStep(step: BuyerRequestStepId, typeLabel: string): string {
  switch (step) {
    case 'category':
      return 'Category';
    case 'type':
      return typeLabel;
    case 'services':
      return 'Services';
    case 'details':
      return 'Details';
    case 'extras':
      return 'Photos and notes';
    case 'date':
      return 'Date';
    case 'location':
      return 'Location';
    case 'budget':
      return 'Budget';
    case 'involvement':
      return 'Involvement';
    case 'review':
      return 'Review';
  }
}
