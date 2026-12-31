'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  bookingKindOf,
  buildSnapshotFromSeed,
  CATALOG_STRUCTURE_VERSION,
  CATEGORY_AVAILABILITY_MESSAGE,
  categoryAvailability,
  findCatalogSeedBySlug,
  listLiveCatalogSeeds,
  quantityPhrase,
  quantityRules,
  type ResolvedCatalogTree,
} from '@askalert/catalog';
import { buildGeoLookup, findNode, listGeoSeedNodes, type LocationRule } from '@askalert/geo';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { Button, Input, LocationSelect } from '@askalert/ui';
import {
  attributesToSend,
  emptyBuyerRequestDraft,
  inspectionNeed,
  type InspectionNeed,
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
import { AGENT_MODES_OFF, effectiveInvolvement } from '../../lib/app/agent-modes';
import { useAgentModes } from '../../lib/app/use-agent-modes';
import { useMockStore } from '../../lib/app/mock-store';
import { usePlanStore } from '../../lib/app/plan-store';
import { draftFromServicePrefill, readServicePrefill } from '../../lib/app/service-search';
import { navigateStatic, requestHref } from '../../lib/app/static-nav';
import { chosenServices, dayLabel, detailFields, flowSteps, isScheduled, stepAfter, stepBefore, stepProblem, treeFor, withViewingDay, wordsAsked, type RequestPlan } from '../../lib/app/request-plan';
import { draftFromPast, type AgainDraft } from '../../lib/app/request-again';
import { firstWord, loadAskVendor, offersAll, placesFor, worksIn, type AskVendor } from '../../lib/app/ask-vendor';
import { requestInput } from '../../lib/app/request-input';
import type { AppRequest, InvolvementMode } from '../../lib/app/types';
import { useCatalogVersion } from '../../lib/catalog/catalog-sync';
import { useCategory } from '../../lib/use-categories';
import { dropDraft, keepDraft, loadDraft, saveDraft } from '../../lib/app/request-draft';
import { addRequestPhoto } from '../../lib/app/request-media';
import { encouragement, popularAreas } from '../../lib/app/request-steps';
import { useAuth } from '../../lib/auth/auth-provider';
import { QuickPick } from '../request-flow/choice';
import { ExtrasStep } from '../request-flow/extras-step';
import type { PickedPhoto } from '../request-flow/photo-picker';
import { StepIntro } from '../request-flow/step-intro';
import { BudgetStep, CategoryStep, DateStep, DetailsStep, InvolvementStep, ServicesStep, TypeStep, VisitDay } from '../request-flow/steps';
import { AppHeader } from './app-header';
import { AskingOnly, DirectVendorNote } from './direct-vendor-note';
import { loadDirectVendor, type DirectVendor } from '../../lib/app/direct-vendor';
import { notifyFirstRequestCreated } from './push-prompt';

/** With `again` it is a past request sent once more: it opens on the review, and never reads or writes the unfinished request. */
export function NewRequestFlow({ categorySlug, again }: { categorySlug: string; again?: AppRequest }) {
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
  const allPlaces = useMemo(() => listGeoSeedNodes(), [catalogVersion]);

  /** The one vendor asked, from Saved vendors or the vendor's page. Undefined until it is known whether there is one. */
  const [ask, setAsk] = useState<AskVendor | null | undefined>(undefined);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('ask');
    if (id) void loadAskVendor(id).then((found) => setAsk(found ?? { id, open: false, name: '', offers: {}, areas: [] }));
    else setAsk(null);
  }, []);
  const asking = ask?.open && ask.offers[categorySlug] !== undefined ? ask : null;
  const geoNodes = useMemo(() => {
    const near = asking ? placesFor(asking.areas, allPlaces) : [];
    return near.length > 0 ? near : allPlaces;
  }, [asking, allPlaces]);

  const tree = useMemo((): ResolvedCatalogTree | null => {
    if (!catalogSeed) {
      return null;
    }
    return treeFor(catalogSeed, asking?.offers[categorySlug] ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogSeed, catalogVersion, asking, categorySlug]);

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
  /** What changed since last time, and the steps still to ask. Only for a request sent again. */
  const [past, setPast] = useState<Pick<AgainDraft, 'changes' | 'ask'> | null>(null);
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

  const locationRule: LocationRule =
    (engineCategory as { location_rule?: LocationRule } | null)?.location_rule ?? 'specific';
  const plan = useMemo(
    (): RequestPlan | null => (tree && snapshot ? { tree, snapshot, locationRule, presetCategory: true } : null),
    [tree, snapshot, locationRule],
  );

  /** The address without what was read from it. The vendor stays, so a refresh still asks only them. */
  const cleanUrl = (vendor: string | null) => window.history.replaceState(null, '', `${window.location.pathname}${vendor ? `?ask=${vendor}` : ''}`);
  const stopAsking = () => {
    setAsk(null);
    setDraft((d) => ({ ...d, askVendor: undefined }));
    if (!again) cleanUrl(null);
  };

  const started = useRef(false);
  useEffect(() => {
    if (ask === undefined) return;
    if (again) {
      if (started.current || !plan || engineLoading) return;
      started.current = true;
      const { draft: copy, ...rest } = draftFromPast(again, plan);
      setDraft(copy);
      setPast(rest);
      setReady(true);
      return;
    }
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
        askVendor: asking?.id,
      });
      started.current = true;
      setDraft(fresh);
      cleanUrl(asking?.id ?? null);
      setReady(true);
      return;
    }

    // Already started here: a refreshed catalog must not take the answers away.
    if (started.current) return;
    let live = true;
    void (userId ? loadDraft(userId) : Promise.resolve(null)).then((saved) => {
      if (!live || started.current) return;
      started.current = true;
      // A draft for one vendor is not carried on with another, or with none.
      const fits = saved && saved.categorySlug === (catalogSeed?.category_slug ?? categorySlug) && (!asking || saved.askVendor === asking.id);
      if (fits) {
        setDraft(saved);
        if (saved.askVendor && !asking) void loadAskVendor(saved.askVendor).then((found) => live && setAsk(found ?? null));
      } else if (catalogSeed) {
        setDraft(emptyBuyerRequestDraft({ categorySlug: catalogSeed.category_slug, catalogVersion: CATALOG_STRUCTURE_VERSION, currentStep: 'type', askVendor: asking?.id }));
      }
      setReady(true);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categorySlug, catalogSeed, tree, userId, again, plan, engineLoading, ask]);

  const sent = useRef(false);
  useEffect(() => {
    if (!ready || !userId || sent.current || again) return;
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
  }, [draft, ready, userId, again]);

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

  const scheduled = isScheduled(draft);
  const inspection = inspectionNeed(tree ? chosenServices(tree, draft) : []);

  const step = draft.currentStep;
  const shownStep = useRef(step);
  useEffect(() => {
    // A new question: read it out and start at its top. Not on the first one, which would move the page on arrival.
    if (!ready || shownStep.current === step) return;
    shownStep.current = step;
    card.current?.querySelector<HTMLElement>('[data-step-heading]')?.focus();
  }, [step, ready]);
  const steps = useMemo(() => (plan ? flowSteps(plan, draft) : []), [plan, draft]);
  const stepNumber = Math.max(1, steps.indexOf(step) + 1);
  const progress = (stepNumber / Math.max(1, steps.length)) * 100;
  // A saved draft can stand on a step its services no longer have.
  useEffect(() => {
    if (ready && steps.length > 0 && !steps.includes(step)) setDraft((d) => ({ ...d, currentStep: stepAfter(steps, d.currentStep) ?? 'review' }));
  }, [ready, steps, step]);

  const patchDraft = (patch: Partial<BuyerRequestDraft>) => {
    setDraft((current) => {
      const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
      return tree ? withViewingDay({ tree }, next) : next;
    });
  };

  // Sent again: the vendor who quoted last time can be asked first, when they can still take it.
  const [before, setBefore] = useState<AskVendor | null>(null);
  const quoted = again?.quotes.find((q) => q.vendorId)?.vendorId;
  useEffect(() => {
    if (!quoted) return;
    let live = true;
    void loadAskVendor(quoted).then((found) => {
      if (live && found?.open) setBefore(found);
    });
    return () => {
      live = false;
    };
  }, [quoted]);
  const canAskBefore = before && offersAll(before.offers, draft.categorySlug, draft.items.map((item) => item.serviceSlug)) && worksIn(before.areas, draft.locationSlug, allPlaces);

  const areas = useMemo(() => (locationRule === 'none' ? [] : popularAreas(geoNodes)), [geoNodes, locationRule]);

  const onForm = (event: FormEvent) => {
    event.preventDefault();
    if (step === 'review') void onSubmit();
    else goNext();
  };

  const goNext = () => {
    const message = plan ? stepProblem(plan, step, draft) : null;
    if (message) {
      setError(message);
      return;
    }
    setError(null);
    if (again && past) {
      // Only what is missing is asked, then the review.
      const left = past.ask.filter((s) => s !== step && steps.includes(s) && steps.indexOf(s) > steps.indexOf(step));
      const needsMore = left[0] ?? steps.find((s) => s !== 'review' && s !== 'date' && plan && stepProblem(plan, s, draft) !== null);
      setFromReview(false);
      patchDraft({ currentStep: needsMore ?? 'review' });
      return;
    }
    if (fromReview) {
      // Another type starts with no service, so the summary would have a gap: go on step by step instead.
      setFromReview(false);
      if (draft.items.length > 0) {
        patchDraft({ currentStep: 'review' });
        return;
      }
    }
    const next = stepAfter(steps, step);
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
    const prev = stepBefore(steps, step);
    if (prev) patchDraft({ currentStep: prev });
    // The first question: back to the list of services, or to the request this one is a copy of.
    else navigateStatic(again ? requestHref(again.id) : '/app/new/');
  };

  const onSubmit = async () => {
    if (!tree || !catalogSeed || sending) {
      return;
    }
    for (const item of plan ? steps : []) {
      const message = plan ? stepProblem(plan, item, draft) : null;
      if (message) {
        setError(message);
        // Sent again, the day and the time stand on the review itself.
        const here = again && (item === 'date' || (item === 'details' && /date|day/i.test(message)));
        if (!here) {
          setFromReview(true);
          patchDraft({ currentStep: item });
        }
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

    const input = requestInput(tree, draft, {
      involvement: effectiveInvolvement(draft.involvement, modes),
      forVendor: forVendor?.open ? forVendor.id : undefined,
      askVendor: asking?.id,
    });

    setSending('Sending your request');
    try {
      const request = await createRequest(input);

      sent.current = true;
      if (userId && !again) void dropDraft(userId);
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
            (again ? 'The same request, with a new date.' : encouragement(stepNumber - 1, steps.length))
          }
        />
      </div>

      <div className="hidden px-0 pb-4 pt-2 lg:block">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-text">
          {again ? 'Send it again' : 'New request'}
        </p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-foreground">
          {tree.categoryName}
        </h1>
        <p className="mt-2 max-w-xl text-sm text-muted-foreground">
          {(again ? 'The same request, with a new date.' : encouragement(stepNumber - 1, steps.length))}
        </p>
      </div>

      <div className="space-y-5 pt-2 lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(17rem,0.8fr)] lg:items-start lg:gap-8 lg:space-y-0">
        <div className="space-y-5">
          <DirectVendorNote vendor={forVendor} onRemove={() => setForVendor(null)} />
          {ask ? <AskingOnly vendor={asking} onChange={stopAsking} /> : null}
          {past && past.changes.length > 0 ? <WhatChanged changes={past.changes} /> : null}
          {again ? null : <div className="rounded-[1.5rem] border border-border/60 bg-[radial-gradient(90%_80%_at_0%_0%,_color-mix(in_srgb,var(--orange-500)_12%,transparent),_transparent_55%),var(--card)] p-4 shadow-sm sm:p-5">
            <div
              className="h-2.5 overflow-hidden rounded-full bg-border/80"
              role="progressbar"
              aria-valuenow={Math.round(progress)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Request progress"
              aria-valuetext={`Step ${stepNumber} of ${steps.length}`}
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-orange-500 to-orange-400 motion-safe:transition-[width] motion-safe:duration-500 motion-safe:ease-out"
                style={{ width: `${progress}%` }}
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-muted-foreground">
                Step {stepNumber} of {steps.length}
              </p>
              <p className="rounded-full border border-orange-500/25 bg-orange-500/10 px-2.5 py-1 text-xs font-bold text-foreground">
                {labelForStep(step, typeLabel)}
              </p>
            </div>
          </div>}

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

            {step === 'details' && plan ? (
              <DetailsStep
                fields={detailFields(plan, draft)}
                draft={draft}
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
                askWords={!plan || !wordsAsked(plan, draft)}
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
                dayWords={plan ? dayLabel(plan, draft) : null}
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

            {step === 'review' && again && before && canAskBefore && !(ask && ask.id !== before.id) ? (
              <label className="mb-4 flex min-h-14 cursor-pointer items-center justify-between gap-3 rounded-2xl border border-border/70 bg-card px-4 py-3">
                <span className="min-w-0">
                  <span className="block text-sm font-extrabold text-foreground">Ask {firstWord(before.name)} first</span>
                  <span className="block text-xs text-muted-foreground">They gave you a quote before. You can send it to more vendors later.</span>
                </span>
                <input type="checkbox" role="switch" className="size-6 shrink-0 accent-orange-500" checked={asking?.id === before.id} onChange={(event) => (event.target.checked ? setAsk(before) : stopAsking())} />
              </label>
            ) : null}
            {step === 'review' && asking ? <p className="mb-4 rounded-2xl bg-orange-500/10 p-3 text-sm font-bold text-foreground">This goes to {asking.name} first.</p> : null}
            {step === 'review' ? (
              <ReviewAskStep
                again={again ? { ask: (patch) => patchDraft(patch), scheduled, need: inspection, dayWords: plan ? dayLabel(plan, draft) : null } : null}
                tree={tree}
                draft={draft}
                matchPreview={asking ? null : matchPreview}
                asking={asking !== null}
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
                disabled={sending !== null}
              >
                Back
              </Button>
              {step === 'review' ? (
                <Button type="submit" className="min-h-11 flex-[2]" loading={sending !== null} disabled={sending !== null}>
                  {sending ?? 'Send my request'}
                </Button>
              ) : (
                <Button type="submit" className="min-h-11 flex-[2]">
                  {fromReview ? 'Save and go back' : step === 'extras' && photos.length === 0 && (!draft.attributes.problem || (plan && wordsAsked(plan, draft))) ? 'Skip' : 'Continue'}
                </Button>
              )}
            </div>
            {again && step === 'review' ? <p className="mt-3 text-center text-xs text-muted-foreground">Sending it uses 1 of your requests, like any new request.</p> : null}
            {userId && !again && step !== 'review' ? <p className="mt-3 text-center text-xs text-muted-foreground">Your answers are saved as you go. Only you can see them. Photos are added when you send.</p> : null}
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

function WhatChanged({ changes }: { changes: readonly string[] }) {
  return (
    <div role="status" className="rounded-[1.5rem] border border-orange-500/40 bg-orange-500/10 p-4">
      <p className="text-base font-extrabold text-foreground">Something changed since last time</p>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-foreground">{changes.map((line) => <li key={line}>{line}</li>)}</ul>
    </div>
  );
}

function ReviewAskStep({
  again,
  tree,
  draft,
  matchPreview,
  geoNodes,
  photoCount,
  onEdit,
  asking,
}: {
  /** For one chosen vendor. */
  asking: boolean;
  /** Sent again: the day and the time are asked here. */
  again: { ask: (patch: Partial<BuyerRequestDraft>) => void; scheduled: boolean; need: InspectionNeed; dayWords: string | null } | null;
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
      : draft.budgetMinMinor === null
        ? `Up to ${formatNaira(createMoney(draft.budgetMaxMinor ?? 0))}`
        : draft.budgetMaxMinor === null
          ? `From ${formatNaira(createMoney(draft.budgetMinMinor))}`
          : `${formatNaira(createMoney(draft.budgetMinMinor))} – ${formatNaira(createMoney(draft.budgetMaxMinor))}`;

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
          {again ? 'Only the date and time are new. Tap Edit to change anything else.' : 'Have a quick look. Tap Edit to change anything.'}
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
                {matchPreview.typicalPrice.vendorCount === 1 ? '1 vendor covers this' : `${matchPreview.typicalPrice.vendorCount} vendors cover this`}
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
            {asking ? 'They get it as soon as you send it.' : matchPreview ? 'We will still send your request. Few vendors cover this place right now.' : 'We look for vendors as soon as you send it.'}
          </p>
        )}
      </div>

      {again ? (
        <section aria-label="Date and time" className="space-y-4 rounded-2xl border border-orange-500/40 bg-card p-4 shadow-sm">
          {wantsInspection(draft.attributes, again.need) ? (
            <VisitDay need={again.need} draft={draft} onAttribute={(key, value) => again.ask({ attributes: { ...draft.attributes, [key]: value } })} />
          ) : null}
          {again.need === 'viewing' ? null : <DateStep draft={draft} scheduled={again.scheduled} dayWords={again.dayWords} onChange={again.ask} />}
        </section>
      ) : null}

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

      {inspectionLabel && !again ? (
        <ReviewBlock title={need === 'viewing' ? 'Viewing' : 'Inspection'} onEdit={() => onEdit('details')}>
          <p className="text-sm font-extrabold text-foreground">{inspectionLabel}</p>
        </ReviewBlock>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {again || need === 'viewing' ? null : (
          <ReviewBlock title="When" onEdit={() => onEdit('date')}>
            <p className="text-sm font-extrabold text-foreground">{whenLabel}</p>
          </ReviewBlock>
        )}
        <ReviewBlock title="Where" onEdit={() => onEdit('location')}>
          <p className="text-sm font-extrabold capitalize text-foreground">{locationLabel}</p>
          <p className="mt-1 text-xs text-muted-foreground">{stateLabel}</p>
          {draft.venueText ? (
            <p className="mt-2 text-sm text-muted-foreground">Venue: {draft.venueText}</p>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">No address added</p>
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
            {matchPreview.typicalPrice.vendorCount === 1 ? '1 vendor covers this' : `${matchPreview.typicalPrice.vendorCount} vendors cover this`}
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
