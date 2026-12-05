'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  catalogSeedsLive,
  createServiceRateCardFromSeed,
  findCatalogService,
  categoryVendorRequirementLabels,
} from '../../lib/vendor/vendor-catalog';
import { getActivePlan, getPlanById, resolveCoveragePlanCaps } from '@askalert/core';
import {
  anyPresenceRequired,
  canResubmit,
  documentScanLabel,
  expiryReminder,
  identityCheckDone,
  rowsFromAreaSlugs,
  serviceRef,
  stepFromSearch,
  type PresenceRules,
} from '@askalert/db';
import { Button, Input, cn } from '@askalert/ui';
import { usePlanStore } from '../../lib/app/plan-store';
import { useCatalogVersion } from '../../lib/catalog/catalog-sync';
import { DOCUMENT_COPY, GUARANTOR_COPY } from '../../lib/vendor/document-copy';
import { documentKindLabel, maskAccountNumber } from '../../lib/vendor/documents';
import { returnedFromLiveness } from '../../lib/vendor/identity-check';
import type { FaceChallenge } from '../../lib/vendor/live-face';
import { missingForDraft, selectedServicesForRules } from '../../lib/vendor/verification';
import {
  availabilityStepSchema,
  categoriesStepSchema,
  DEFAULT_MAX_VENDOR_SERVICES,
  effectiveIdentityNumber,
  listServiceRateCardIssues,
  nextStep,
  payoutStepSchema,
  previousStep,
  STEP_ORDER,
  validateCoverageRows,
  validateDocumentsStep,
  validateServiceRateCardsStep,
  validateServicesStep,
  validateTypesStep,
  whoYouAreSchema,
} from '../../lib/vendor/schemas';
import {
  type OnboardingStepId,
  type ServiceRateCard,
  type VendorDocument,
  type VendorProfileDraft,
  type VendorStatus,
} from '../../lib/vendor/types';
import {
  useVendorStore,
  type AddDocumentOptions,
  type SaveState,
} from '../../lib/vendor/vendor-store';
import { FaceCheckCard } from './face-check-card';
import { LiveFaceCapture } from './live-face-capture';
import { ReviewStep } from './review-step';
import { ServiceAreasStep } from './service-areas-step';
import { ServiceRateCardEditor } from './service-rate-card-editor';
import { ServicesStep } from './services-step';
import { TypesStep } from './types-step';
import { VendorStatusPanel } from './vendor-status-panel';

export function OnboardingWizard() {
  const {
    draft,
    updateDraft,
    setStep,
    upsertServiceRateCard,
    submitOnboarding,
    requestSave,
    retrySave,
    addDocument,
    removeDocument,
    saveState,
    saveError,
    ready,
    presenceRules,
    setIdentityCheckStatus,
  } = useVendorStore();
  const { state: planState } = usePlanStore();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Bytid sends the vendor back here after the camera check. The face check card lives in the
  // Documents step, so take them there. The card then reads the result.
  const returnedStep = draft.currentStep;
  useEffect(() => {
    if (ready && returnedStep !== 'documents' && returnedFromLiveness(window.location.search)) {
      setStep('documents');
    }
  }, [ready, returnedStep, setStep]);

  // A link such as /vendor/onboarding/?step=documents (from "Fix this" or a notification) opens
  // that step. It runs once, so the vendor can move on afterwards.
  const stepLinkApplied = useRef(false);
  useEffect(() => {
    if (!ready || stepLinkApplied.current) {
      return;
    }
    stepLinkApplied.current = true;
    const requested = stepFromSearch(window.location.search);
    if (requested) {
      setStep(requested);
    }
  }, [ready, setStep]);

  // A new published catalog re-renders the wizard and everything under it.
  const catalogVersion = useCatalogVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const catalogCategories = useMemo(() => catalogSeedsLive(), [catalogVersion]);

  const coverageCaps = useMemo(() => {
    const plan = getActivePlan(planState) ?? getPlanById(planState.planId);
    return resolveCoveragePlanCaps(plan?.limits);
  }, [planState]);

  const visitBadges = useMemo(
    () => categoryVendorRequirementLabels(draft.categorySlugs),
    [draft.categorySlugs],
  );

  if (!ready) {
    return <div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />;
  }

  const step = draft.currentStep;
  const stepNumber = STEP_ORDER.indexOf(step) + 1;
  const progress = (stepNumber / STEP_ORDER.length) * 100;

  const validateStep = (current: OnboardingStepId): string | null => {
    switch (current) {
      case 'who': {
        const result = whoYouAreSchema.safeParse({
          entityType: draft.entityType,
          displayName: draft.displayName,
          legalName: draft.legalName,
          dateOfBirth: draft.dateOfBirth,
          address: draft.address,
          businessName: draft.businessName,
          businessAddress: draft.businessAddress,
          businessDescription: draft.businessDescription,
          rcOrBnNumber: draft.rcOrBnNumber,
          ninOrBvn: effectiveIdentityNumber(draft),
        });
        return result.success ? null : result.error.issues[0]?.message ?? 'Check this step.';
      }
      case 'categories': {
        const result = categoriesStepSchema.safeParse({ categorySlugs: draft.categorySlugs });
        return result.success ? null : result.error.issues[0]?.message ?? 'Check this step.';
      }
      case 'types':
        return validateTypesStep(draft.categorySlugs, draft.typeSlugsByCategory);
      case 'services':
        return validateServicesStep(
          draft.categorySlugs,
          draft.serviceSlugsByCategory,
          DEFAULT_MAX_VENDOR_SERVICES,
        );
      case 'rate_cards':
        return validateServiceRateCardsStep(draft);
      case 'areas': {
        const rows = rowsFromAreaSlugs(draft.areaSlugs);
        return validateCoverageRows(
          rows.length > 0 ? rows : [{ stateSlug: 'lagos', locationSlug: '' }],
          coverageCaps.maxCoverageLocations,
        );
      }
      case 'availability': {
        const result = availabilityStepSchema.safeParse({
          weeklyHours: draft.weeklyHours,
          blackoutDates: draft.blackoutDates,
        });
        return result.success ? null : result.error.issues[0]?.message ?? 'Check availability.';
      }
      case 'documents':
        return validateDocumentsStep(draft, presenceRules);
      case 'payout': {
        // Optional until payment gateway is live — empty is fine; partial must be valid.
        const empty =
          !draft.payout.bankName.trim() &&
          !draft.payout.accountName.trim() &&
          !draft.payout.accountNumber.trim();
        if (empty) {
          return null;
        }
        const result = payoutStepSchema.safeParse(draft.payout);
        return result.success ? null : result.error.issues[0]?.message ?? 'Check payout details.';
      }
      case 'review':
        return null;
      default:
        return null;
    }
  };

  const goNext = () => {
    setError(null);
    const validation = validateStep(step);
    if (validation) {
      setError(validation);
      return;
    }
    if (step === 'services') {
      for (const categorySlug of draft.categorySlugs) {
        for (const serviceSlug of draft.serviceSlugsByCategory[categorySlug] ?? []) {
          const existing = draft.serviceRateCards.find(
            (item) => item.categorySlug === categorySlug && item.serviceSlug === serviceSlug,
          );
          if (existing) {
            continue;
          }
          const catalog = findCatalogService(categorySlug, serviceSlug);
          if (catalog) {
            upsertServiceRateCard(createServiceRateCardFromSeed(categorySlug, catalog));
          }
        }
      }
    }
    if (step === 'rate_cards') {
      for (const categorySlug of draft.categorySlugs) {
        for (const serviceSlug of draft.serviceSlugsByCategory[categorySlug] ?? []) {
          const existing = draft.serviceRateCards.find(
            (item) => item.categorySlug === categorySlug && item.serviceSlug === serviceSlug,
          );
          if (existing) {
            upsertServiceRateCard({ ...existing, status: 'active' });
          }
        }
      }
    }
    const next = nextStep(step);
    if (next) {
      setStep(next);
      requestSave();
    }
  };

  const goBack = () => {
    setError(null);
    const prev = previousStep(step);
    if (prev) {
      setStep(prev);
    }
  };

  const onSubmit = async () => {
    for (const item of STEP_ORDER) {
      if (item === 'review') {
        continue;
      }
      const message = validateStep(item);
      if (message) {
        setError(message);
        setStep(item);
        return;
      }
    }
    setBusy(true);
    const result = await submitOnboarding();
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
    }
  };

  const rateCardBlocks = draft.categorySlugs.flatMap((categorySlug) =>
    (draft.serviceSlugsByCategory[categorySlug] ?? []).map((serviceSlug) => ({
      categorySlug,
      serviceSlug,
    })),
  );

  return (
    <div className="mx-auto max-w-2xl">
      <header className="relative overflow-hidden rounded-[1.75rem] border border-border/60 bg-[radial-gradient(90%_80%_at_0%_0%,_color-mix(in_srgb,var(--orange-500)_14%,transparent),_transparent_55%),var(--card)] p-5 shadow-sm sm:p-6">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-text">
          Vendor onboarding
        </p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-foreground">
          Set up your profile
        </h1>
        <p className="mt-2 max-w-md text-sm text-muted-foreground">
          We save as you go. Leave and come back anytime.
        </p>

        <StatsProgress value={progress} stepNumber={stepNumber} total={STEP_ORDER.length} label={labelFor(step)} />
      </header>

      <div className="mt-5">
        <VendorStatusPanel
          resubmit="review_step"
          onFix={(target) => {
            setError(null);
            setStep(target);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      </div>

      <div
        key={step}
        className="mt-5 rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm transition-opacity duration-300 ease-out lg:p-7"
      >
        {step !== 'review' ? (
          <h2 className="mb-4 text-lg font-extrabold tracking-tight text-foreground">
            {labelFor(step)}
          </h2>
        ) : null}

        {step === 'who' ? <WhoStep draft={draft} updateDraft={updateDraft} /> : null}
        {step === 'categories' ? (
          <CategoriesStep
            categories={catalogCategories}
            selected={draft.categorySlugs}
            onToggle={(slug) => {
              const on = draft.categorySlugs.includes(slug);
              const categorySlugs = on
                ? draft.categorySlugs.filter((item) => item !== slug)
                : [...draft.categorySlugs, slug];
              const typeSlugsByCategory = { ...draft.typeSlugsByCategory };
              const serviceSlugsByCategory = { ...draft.serviceSlugsByCategory };
              if (on) {
                delete typeSlugsByCategory[slug];
                delete serviceSlugsByCategory[slug];
              }
              updateDraft({
                categorySlugs,
                typeSlugsByCategory,
                serviceSlugsByCategory,
                serviceRateCards: on
                  ? draft.serviceRateCards.filter((card) => card.categorySlug !== slug)
                  : draft.serviceRateCards,
              });
            }}
          />
        ) : null}
        {step === 'types' ? <TypesStep /> : null}
        {step === 'services' ? <ServicesStep /> : null}
        {step === 'rate_cards' ? (
          <RateCardsStep
            blocks={rateCardBlocks}
            cards={draft.serviceRateCards}
            upsert={upsertServiceRateCard}
            draft={draft}
            showIssues={Boolean(error)}
          />
        ) : null}
        {step === 'areas' ? (
          <ServiceAreasStep
            areaSlugs={draft.areaSlugs}
            maxServiceAreas={coverageCaps.maxCoverageLocations}
            allowStatewide={coverageCaps.allowStatewide}
            maxStates={coverageCaps.maxStates}
            onChange={(slugs) => updateDraft({ areaSlugs: slugs })}
          />
        ) : null}
        {step === 'availability' ? (
          <AvailabilityStep draft={draft} updateDraft={updateDraft} />
        ) : null}
        {step === 'documents' ? (
          <DocumentsStep
            draft={draft}
            presenceRules={presenceRules}
            visitBadges={visitBadges}
            busy={busy}
            setBusy={setBusy}
            setError={setError}
            updateDraft={updateDraft}
            addDocument={addDocument}
            removeDocument={removeDocument}
            onIdentityStatus={setIdentityCheckStatus}
          />
        ) : null}
        {step === 'payout' ? <PayoutStep draft={draft} updateDraft={updateDraft} /> : null}
        {step === 'review' ? (
          <ReviewStep
            draft={draft}
            presenceRules={presenceRules}
            onEditStep={(next) => {
              setError(null);
              setStep(next);
            }}
          />
        ) : null}

        {error ? <p className="mt-4 text-sm font-medium text-danger">{error}</p> : null}

        <SaveStatus state={saveState} message={saveError} onRetry={retrySave} />

        <div className="mt-6 flex gap-3">
          <Button variant="ghost" className="min-h-11 flex-1" onClick={goBack} disabled={step === 'who'}>
            Back
          </Button>
          {step === 'review' ? (
            <Button
              className="min-h-11 flex-1"
              onClick={() => void onSubmit()}
              disabled={!canResubmit(draft.status) || busy}
            >
              {submitLabel(draft.status)}
            </Button>
          ) : (
            <Button className="min-h-11 flex-1" onClick={goNext}>
              Continue
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function submitLabel(status: VendorStatus): string {
  switch (status) {
    case 'pending_review':
      return 'Submitted';
    case 'needs_info':
      return 'Send back for review';
    case 'rejected':
      return 'Apply again';
    default:
      return 'Submit for review';
  }
}

function StatsProgress({
  value,
  stepNumber,
  total,
  label,
}: {
  value: number;
  stepNumber: number;
  total: number;
  label: string;
}) {
  return (
    <>
      <div
        className="mt-6 h-2.5 overflow-hidden rounded-full bg-border/80"
        role="progressbar"
        aria-valuenow={Math.round(value)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Onboarding progress"
      >
        <div
          className="h-full rounded-full bg-gradient-to-r from-orange-500 to-orange-400 transition-[width] duration-500 ease-out"
          style={{ width: `${value}%` }}
        />
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-muted-foreground">
          Step {stepNumber} of {total}
        </p>
        <p className="rounded-full border border-orange-500/25 bg-orange-500/10 px-2.5 py-1 text-xs font-bold text-navy-950">
          {label}
        </p>
      </div>
    </>
  );
}

function SaveStatus({
  state,
  message,
  onRetry,
}: {
  state: SaveState;
  message: string | null;
  onRetry: () => void;
}) {
  if (state === 'idle') {
    return null;
  }
  return (
    <div className="mt-4 flex min-h-11 items-center gap-3 text-sm" role="status" aria-live="polite">
      {state === 'saving' ? <span className="text-muted-foreground">Saving…</span> : null}
      {state === 'saved' ? <span className="text-muted-foreground">Saved</span> : null}
      {state === 'error' ? (
        <>
          <span className="font-medium text-danger">{message ?? 'Could not save.'}</span>
          <Button variant="ghost" className="min-h-11" onClick={onRetry}>
            Retry
          </Button>
        </>
      ) : null}
    </div>
  );
}

function WhoStep({
  draft,
  updateDraft,
}: {
  draft: VendorProfileDraft;
  updateDraft: (patch: Partial<VendorProfileDraft>) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        {(['individual', 'business'] as const).map((type) => (
          <button
            key={type}
            type="button"
            className={cn(
              'min-h-11 rounded-2xl border text-sm font-bold capitalize',
              draft.entityType === type
                ? 'border-orange-500 bg-orange-500/10'
                : 'border-border bg-card-muted',
            )}
            onClick={() => updateDraft({ entityType: type })}
          >
            {type}
          </button>
        ))}
      </div>
      <Input
        label="Display name"
        value={draft.displayName}
        onChange={(event) => updateDraft({ displayName: event.target.value })}
        hint="Shown to buyers on your profile."
      />
      <Input
        label="Legal name"
        value={draft.legalName}
        onChange={(event) => updateDraft({ legalName: event.target.value })}
        hint="Exactly as it appears on your government ID."
      />
      <Input
        label="Date of birth"
        type="date"
        value={draft.dateOfBirth}
        onChange={(event) => updateDraft({ dateOfBirth: event.target.value })}
        hint="You must be 18 or older."
      />
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="ID type">
        {(['nin', 'bvn'] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            className={cn(
              'min-h-11 rounded-2xl border text-sm font-bold uppercase',
              draft.idKind === kind
                ? 'border-orange-500 bg-orange-500/10'
                : 'border-border bg-card-muted',
            )}
            aria-pressed={draft.idKind === kind}
            onClick={() => updateDraft({ idKind: kind, ninOrBvn: '', idLast4: '' })}
          >
            {kind}
          </button>
        ))}
      </div>
      <Input
        label={draft.idKind === 'nin' ? 'NIN' : 'BVN'}
        inputMode="numeric"
        value={draft.ninOrBvn}
        placeholder={draft.idLast4 ? `Saved. Ends in ${draft.idLast4}` : undefined}
        onChange={(event) =>
          updateDraft({ ninOrBvn: event.target.value.replace(/\D/g, '').slice(0, 11) })
        }
        hint={
          draft.idLast4 && !draft.ninOrBvn
            ? `Saved. Ends in ${draft.idLast4}. Type a new number to replace it.`
            : '11 digits. Used for verification only. Buyers never see it.'
        }
      />
      <Input
        label="Home address"
        value={draft.address}
        onChange={(event) => updateDraft({ address: event.target.value })}
        hint="Street, area, and city where you live."
      />
      {draft.entityType === 'business' ? (
        <>
          <Input
            label="Business name"
            value={draft.businessName}
            onChange={(event) => updateDraft({ businessName: event.target.value })}
          />
          <Input
            label="Business address"
            value={draft.businessAddress}
            onChange={(event) => updateDraft({ businessAddress: event.target.value })}
            hint="Registered or operating address of the business."
          />
          <Input
            label="RC or BN number"
            value={draft.rcOrBnNumber}
            onChange={(event) => updateDraft({ rcOrBnNumber: event.target.value.slice(0, 40) })}
            hint="Your CAC number (RC) or registered business name number (BN). For example RC1234567."
          />
        </>
      ) : null}
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label
            htmlFor="vendor-business-description"
            className="text-sm font-semibold text-foreground"
          >
            Business description
          </label>
          <span className="text-xs text-muted-foreground">
            {draft.businessDescription.length}/500
          </span>
        </div>
        <textarea
          id="vendor-business-description"
          rows={3}
          maxLength={500}
          value={draft.businessDescription}
          onChange={(event) =>
            updateDraft({ businessDescription: event.target.value.slice(0, 500) })
          }
          placeholder="Tell buyers what you do, your years of experience, and what makes your work reliable."
          className="min-h-24 w-full rounded-2xl border border-border bg-card-muted px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/25"
        />
        <p className="text-xs text-muted-foreground">
          Brief info about your business. Shown to our review team and on your profile.
        </p>
      </div>
    </div>
  );
}

function CategoriesStep({
  categories,
  selected,
  onToggle,
}: {
  categories: ReturnType<typeof catalogSeedsLive>;
  selected: string[];
  onToggle: (slug: string) => void;
}) {
  return (
    <div className="space-y-3">
      {categories.map((category) => {
        const isSelected = selected.includes(category.category_slug);
        return (
          <button
            key={category.category_slug}
            type="button"
            className={cn(
              'w-full min-h-11 rounded-2xl border p-4 text-left',
              isSelected ? 'border-orange-500 bg-orange-500/10' : 'border-border bg-card-muted',
            )}
            onClick={() => onToggle(category.category_slug)}
          >
            <p className="text-sm font-extrabold text-foreground">{category.category_name}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {category.types.length} types · {category.services.length} services
            </p>
          </button>
        );
      })}
    </div>
  );
}

function RateCardsStep({
  blocks,
  cards,
  upsert,
  draft,
  showIssues = false,
}: {
  blocks: Array<{ categorySlug: string; serviceSlug: string }>;
  cards: ServiceRateCard[];
  upsert: (card: ServiceRateCard) => void;
  draft: VendorProfileDraft;
  showIssues?: boolean;
}) {
  // Persist seed templates so Continue does not fail with “pricing not saved”.
  useEffect(() => {
    for (const { categorySlug, serviceSlug } of blocks) {
      const exists = cards.some(
        (item) => item.categorySlug === categorySlug && item.serviceSlug === serviceSlug,
      );
      if (exists) {
        continue;
      }
      const catalog = findCatalogService(categorySlug, serviceSlug);
      if (!catalog) {
        continue;
      }
      upsert(createServiceRateCardFromSeed(categorySlug, catalog));
    }
  }, [blocks, cards, upsert]);

  const issues = useMemo(
    () => (showIssues ? listServiceRateCardIssues(draft) : []),
    [draft, showIssues],
  );
  const issueByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const issue of issues) {
      map.set(`${issue.categorySlug}:${issue.serviceSlug}`, issue.error);
    }
    return map;
  }, [issues]);

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Set a price card for each service. Red notices mark the ones that still need a fix.
      </p>
      {blocks.map(({ categorySlug, serviceSlug }) => {
        const catalog = findCatalogService(categorySlug, serviceSlug);
        const existing = cards.find(
          (item) => item.categorySlug === categorySlug && item.serviceSlug === serviceSlug,
        );
        const card =
          existing ??
          (catalog ? createServiceRateCardFromSeed(categorySlug, catalog) : null);
        if (!card) {
          return null;
        }
        const issue = issueByKey.get(`${categorySlug}:${serviceSlug}`);
        return (
          <div
            key={`${categorySlug}:${serviceSlug}`}
            className={cn(
              'rounded-2xl border p-4',
              issue
                ? 'border-danger/50 bg-danger/5'
                : 'border-border/70 bg-card',
            )}
          >
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                  {categorySlug}
                </p>
                <h3 className="text-base font-extrabold text-foreground">
                  {catalog?.name ?? serviceSlug}
                </h3>
              </div>
              {issue ? (
                <span className="rounded-full bg-danger/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-danger">
                  Needs fix
                </span>
              ) : (
                <span className="rounded-full bg-orange-500/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-orange-700">
                  Ready
                </span>
              )}
            </div>
            {issue ? (
              <p
                className="mb-3 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-sm font-semibold text-danger"
                role="alert"
              >
                {issue}
              </p>
            ) : null}
            <ServiceRateCardEditor
              card={card}
              onChange={(next) => upsert({ ...next, status: 'draft' })}
            />
          </div>
        );
      })}
    </div>
  );
}

function AvailabilityStep({
  draft,
  updateDraft,
}: {
  draft: VendorProfileDraft;
  updateDraft: (patch: Partial<VendorProfileDraft>) => void;
}) {
  return (
    <div className="space-y-3">
      {draft.weeklyHours.map((day, index) => (
        <div
          key={day.day}
          className="flex flex-wrap items-center gap-2 rounded-2xl border border-border/60 p-3"
        >
          <button
            type="button"
            className={cn(
              'min-h-11 min-w-16 rounded-xl text-xs font-bold uppercase',
              day.open ? 'bg-navy-950 text-surface' : 'bg-card-muted text-muted-foreground',
            )}
            onClick={() => {
              const weeklyHours = draft.weeklyHours.map((item, i) =>
                i === index ? { ...item, open: !item.open } : item,
              );
              updateDraft({ weeklyHours });
            }}
          >
            {day.day}
          </button>
          <Input
            aria-label={`${day.day} start`}
            type="time"
            value={day.start}
            disabled={!day.open}
            onChange={(event) => {
              const weeklyHours = draft.weeklyHours.map((item, i) =>
                i === index ? { ...item, start: event.target.value } : item,
              );
              updateDraft({ weeklyHours });
            }}
          />
          <Input
            aria-label={`${day.day} end`}
            type="time"
            value={day.end}
            disabled={!day.open}
            onChange={(event) => {
              const weeklyHours = draft.weeklyHours.map((item, i) =>
                i === index ? { ...item, end: event.target.value } : item,
              );
              updateDraft({ weeklyHours });
            }}
          />
        </div>
      ))}
      <Input
        label="Add blackout date"
        type="date"
        onChange={(event) => {
          const value = event.target.value;
          if (!value || draft.blackoutDates.includes(value)) {
            return;
          }
          updateDraft({ blackoutDates: [...draft.blackoutDates, value] });
        }}
      />
      {draft.blackoutDates.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {draft.blackoutDates.map((date) => (
            <button
              key={date}
              type="button"
              className="min-h-11 rounded-full border border-border px-3 py-1 text-xs font-semibold"
              onClick={() =>
                updateDraft({
                  blackoutDates: draft.blackoutDates.filter((item) => item !== date),
                })
              }
            >
              {date} ×
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

type DocumentSlot = {
  /** Same code the server uses for what is missing, for example doc:passport_photo. */
  code: string;
  kind: VendorDocument['kind'];
  title: string;
  detail: string;
  example: string;
  why: string;
  done: boolean;
  accept: string;
  /** A licence belongs to one service and one required document. */
  serviceRef?: string;
  requirementKey?: string;
  /** Licences can run out. The vendor may add the date. */
  asksExpiry?: boolean;
};

const IMAGE_TYPES = 'image/jpeg,image/png,image/webp';
const IMAGE_AND_PDF_TYPES = 'image/jpeg,image/png,image/webp,application/pdf';

function copySlot(
  kind: VendorDocument['kind'],
  missing: ReadonlySet<string>,
  accept: string,
  override?: Partial<Pick<DocumentSlot, 'title' | 'detail'>>,
): DocumentSlot {
  const copy = DOCUMENT_COPY[kind];
  return {
    code: `doc:${kind}`,
    kind,
    title: override?.title ?? copy.title,
    detail: override?.detail ?? copy.detail,
    example: copy.example,
    why: copy.why,
    done: !missing.has(`doc:${kind}`),
    accept,
  };
}

function DocumentsStep({
  draft,
  presenceRules,
  visitBadges,
  busy,
  setBusy,
  setError,
  updateDraft,
  addDocument,
  removeDocument,
  onIdentityStatus,
}: {
  draft: VendorProfileDraft;
  presenceRules: PresenceRules;
  visitBadges: string[];
  busy: boolean;
  setBusy: (value: boolean) => void;
  setError: (value: string | null) => void;
  updateDraft: (patch: Partial<VendorProfileDraft>) => void;
  addDocument: (
    kind: VendorDocument['kind'],
    file: File,
    options?: AddDocumentOptions,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  removeDocument: (documentId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onIdentityStatus: (status: string) => void;
}) {
  const isBusiness = draft.entityType === 'business';
  const [expiryBySlot, setExpiryBySlot] = useState<Record<string, string>>({});

  const services = useMemo(
    () =>
      selectedServicesForRules({
        categorySlugs: draft.categorySlugs,
        serviceSlugsByCategory: draft.serviceSlugsByCategory,
      }),
    [draft.categorySlugs, draft.serviceSlugsByCategory],
  );
  const needsPresence = anyPresenceRequired(services, presenceRules);
  const missing = useMemo(
    () => new Set(missingForDraft(draft, presenceRules)),
    [draft, presenceRules],
  );

  const slots: DocumentSlot[] = [
    copySlot('government_id', missing, IMAGE_AND_PDF_TYPES, {
      title: isBusiness ? 'Owner’s photo ID' : DOCUMENT_COPY.government_id.title,
    }),
    copySlot('selfie_with_id', missing, IMAGE_TYPES),
    copySlot('passport_photo', missing, IMAGE_TYPES),
  ];

  if (isBusiness) {
    slots.push(
      copySlot('business_registration', missing, IMAGE_AND_PDF_TYPES),
      copySlot('business_address_proof', missing, IMAGE_AND_PDF_TYPES),
    );
  }

  for (const service of services) {
    if (!service.facts?.regulated) {
      continue;
    }
    const ref = serviceRef(service.categorySlug, service.serviceSlug);
    const serviceName = findCatalogService(service.categorySlug, service.serviceSlug)?.name ?? service.serviceSlug;
    for (const required of service.facts.requiredDocuments) {
      const code = `licence:${ref}:${required.key}`;
      slots.push({
        code,
        kind: 'licence',
        title: required.label,
        detail: `Required to offer ${serviceName}. Upload one file for this document only.`,
        example: DOCUMENT_COPY.licence.example,
        why: DOCUMENT_COPY.licence.why,
        done: !missing.has(code),
        accept: IMAGE_AND_PDF_TYPES,
        serviceRef: ref,
        requirementKey: required.key,
        asksExpiry: true,
      });
    }
  }

  if (needsPresence) {
    slots.push(
      copySlot('guarantor_id', missing, IMAGE_AND_PDF_TYPES),
      copySlot('proof_of_address', missing, IMAGE_AND_PDF_TYPES),
      copySlot('work_sample', missing, IMAGE_TYPES),
    );
  }

  const upload = (slot: DocumentSlot, file: File | undefined) => {
    if (!file) {
      return;
    }
    setBusy(true);
    setError(null);
    const expiry = expiryBySlot[slot.code];
    void addDocument(slot.kind, file, {
      expiresAt: expiry ? new Date(`${expiry}T23:59:59`).toISOString() : null,
      serviceRef: slot.serviceRef ?? null,
      requirementKey: slot.requirementKey ?? null,
    }).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError(result.error);
      }
    });
  };

  const uploadLiveFace = async (file: File, challenge: FaceChallenge) => {
    setError(null);
    return addDocument('live_face', file, { capturePurpose: 'onboarding', challenge });
  };

  const remove = (documentId: string) => {
    setBusy(true);
    setError(null);
    void removeDocument(documentId).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError(result.error);
      }
    });
  };

  const now = new Date();
  const liveFaceDone = !missing.has('doc:live_face');
  const liveCopy = DOCUMENT_COPY.live_face;
  // With the identity check on, the face check replaces the camera photo. It must be finished
  // before you can submit. The card shows while the profile can still be edited, or once it is done.
  const identityCheckOn = presenceRules.identityCheckOn === true;
  const editable =
    draft.status === 'draft' || draft.status === 'needs_info' || draft.status === 'rejected';
  const showFaceCheck = identityCheckOn && (editable || identityCheckDone(draft.identityCheckStatus));

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {isBusiness
          ? `As a registered business, we need the owner’s identity, the business papers${identityCheckOn ? ', and a short face check' : ', and a live check of the owner’s face'}. Files stay private.`
          : `We need your identity and a passport photo${identityCheckOn ? ', and a short face check' : ', and a live check of your face'}. Files stay private.`}
      </p>
      <p className="text-xs text-muted-foreground">
        JPEG, PNG, WebP or PDF. Max 2 MB each. Photos are shrunk for you. A PDF over 2 MB is not accepted. Photo-only items cannot be a PDF.
      </p>
      <p className="text-sm font-semibold text-foreground">
        The owner’s name must match the name on the ID{isBusiness ? ' and on the business registration' : ''}. A person checks this when they review you.
      </p>
      {visitBadges.length > 0 ? (
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
            Buyers see these before a visit
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {visitBadges.map((label) => (
              <li
                key={label}
                className="rounded-full border border-orange-500/30 bg-orange-500/10 px-3 py-1 text-xs font-bold text-navy-950"
              >
                {label}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {identityCheckOn ? (
        showFaceCheck ? (
          <FaceCheckCard status={draft.identityCheckStatus} onStatusChange={onIdentityStatus} />
        ) : null
      ) : (
      <section
        className={cn(
          'rounded-2xl border p-4',
          liveFaceDone ? 'border-border/70 bg-card' : 'border-orange-500/40 bg-orange-500/5',
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="text-sm font-extrabold text-foreground">
            {liveCopy.title}
            <span className="ml-1 text-xs font-bold text-orange-700">Required</span>
          </p>
          {liveFaceDone ? (
            <span className="rounded-full bg-orange-500/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-orange-700">
              Done
            </span>
          ) : null}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{liveCopy.detail}</p>
        <p className="mt-1 text-xs text-muted-foreground">Example: {liveCopy.example}</p>
        <p className="mt-1 text-xs text-muted-foreground">Why: {liveCopy.why}</p>
        <LiveFaceCapture onCaptured={uploadLiveFace} done={liveFaceDone} disabled={busy} />
      </section>
      )}

      {needsPresence ? (
        <section
          className="space-y-3 rounded-2xl border border-orange-500/40 bg-orange-500/5 p-4"
          aria-label={GUARANTOR_COPY.title}
        >
          <p className="text-sm font-extrabold text-foreground">
            {GUARANTOR_COPY.title}
            <span className="ml-1 text-xs font-bold text-orange-700">Required</span>
          </p>
          <p className="text-sm text-muted-foreground">{GUARANTOR_COPY.detail}</p>
          <p className="text-xs text-muted-foreground">Why: {GUARANTOR_COPY.why}</p>
          <Input
            label="Guarantor’s full name"
            value={draft.guarantorName}
            onChange={(event) => updateDraft({ guarantorName: event.target.value })}
            hint={`For example: ${GUARANTOR_COPY.nameExample}`}
          />
          <Input
            label="How they know you"
            value={draft.guarantorRelationship}
            onChange={(event) => updateDraft({ guarantorRelationship: event.target.value })}
            hint="For example: sister, uncle, former boss."
          />
          <Input
            label="Guarantor’s phone number"
            inputMode="tel"
            value={draft.guarantorPhone}
            placeholder={
              draft.guarantorPhoneLast4 ? `Saved. Ends in ${draft.guarantorPhoneLast4}` : undefined
            }
            onChange={(event) =>
              updateDraft({ guarantorPhone: event.target.value.replace(/[^\d+\s]/g, '').slice(0, 20) })
            }
            hint={
              draft.guarantorPhoneLast4 && !draft.guarantorPhone
                ? `Saved. Ends in ${draft.guarantorPhoneLast4}. Type a new number to replace it.`
                : `Like 0803 123 4567. ${GUARANTOR_COPY.phoneHint}`
            }
          />
        </section>
      ) : null}

      <ul className="space-y-3">
        {slots.map((slot) => (
          <li
            key={slot.code}
            className={cn(
              'rounded-2xl border p-4',
              !slot.done ? 'border-orange-500/40 bg-orange-500/5' : 'border-border/70 bg-card',
            )}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-extrabold text-foreground">
                  {slot.title}
                  <span className="ml-1 text-xs font-bold text-orange-700">Required</span>
                </p>
                <p className="mt-1 text-sm text-muted-foreground">{slot.detail}</p>
                <p className="mt-1 text-xs text-muted-foreground">Example: {slot.example}</p>
                <p className="mt-1 text-xs text-muted-foreground">Why: {slot.why}</p>
              </div>
              {slot.done ? (
                <span className="rounded-full bg-orange-500/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-orange-700">
                  Uploaded
                </span>
              ) : null}
            </div>
            {slot.asksExpiry ? (
              <div className="mt-3">
                <Input
                  label="Expiry date (optional)"
                  type="date"
                  value={expiryBySlot[slot.code] ?? ''}
                  onChange={(event) =>
                    setExpiryBySlot((current) => ({ ...current, [slot.code]: event.target.value }))
                  }
                  hint="We remind you before it runs out."
                />
              </div>
            ) : null}
            <label className="mt-3 flex min-h-11 cursor-pointer items-center rounded-xl border border-dashed border-border/80 bg-background px-3 text-sm font-semibold text-foreground">
              <span>{busy ? 'Working…' : slot.done ? 'Replace or add a file' : 'Choose file'}</span>
              <input
                type="file"
                accept={slot.accept}
                className="sr-only"
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  upload(slot, file);
                }}
              />
            </label>
          </li>
        ))}
      </ul>

      {draft.documents.length > 0 ? (
        <ul className="space-y-2">
          <li className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
            Uploaded files
          </li>
          {draft.documents.map((doc) => {
            const reminder = expiryReminder(doc.expiresAt, now);
            return (
              <li
                key={doc.id}
                className="flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-border/60 px-3 py-2 text-sm"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold">{documentKindLabel(doc.kind)}</p>
                  <p className="text-xs text-muted-foreground">{documentScanLabel(doc.status)}</p>
                  {reminder.state === 'soon' ? (
                    <p className="text-xs font-semibold text-orange-700">
                      Runs out in {reminder.daysLeft} {reminder.daysLeft === 1 ? 'day' : 'days'}.
                      Upload a new one before then.
                    </p>
                  ) : null}
                  {reminder.state === 'expired' ? (
                    <p className="text-xs font-semibold text-danger">
                      Expired. Remove it and upload a current copy.
                    </p>
                  ) : null}
                  {doc.status === 'rejected' ? (
                    <p className="text-xs font-semibold text-danger">
                      Rejected. Remove it and upload a clearer copy.
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="inline-flex min-h-11 shrink-0 items-center text-xs font-bold text-danger"
                  disabled={busy}
                  onClick={() => remove(doc.id)}
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}


function PayoutStep({
  draft,
  updateDraft,
}: {
  draft: VendorProfileDraft;
  updateDraft: (patch: Partial<VendorProfileDraft>) => void;
}) {
  return (
    <div className="space-y-4">
      <Input
        label="Bank name"
        value={draft.payout.bankName}
        onChange={(event) =>
          updateDraft({ payout: { ...draft.payout, bankName: event.target.value } })
        }
      />
      <Input
        label="Account name"
        value={draft.payout.accountName}
        onChange={(event) =>
          updateDraft({ payout: { ...draft.payout, accountName: event.target.value } })
        }
      />
      <Input
        label="Account number"
        inputMode="numeric"
        value={draft.payout.accountNumber}
        onChange={(event) =>
          updateDraft({
            payout: {
              ...draft.payout,
              accountNumber: event.target.value.replace(/\D/g, '').slice(0, 10),
            },
          })
        }
        hint={
          draft.payout.accountNumber
            ? `We keep only the last 4 digits (${maskAccountNumber(draft.payout.accountNumber)}). Bank details will be checked when payments go live.`
            : 'Optional for now. 10 digits. Bank details will be checked when payments go live.'
        }
      />
      <p className="rounded-2xl border border-border/60 bg-background/80 px-3 py-3 text-sm text-muted-foreground">
        You can skip this step and continue. Bank payout setup will finish after the payment
        gateway is connected.
      </p>
    </div>
  );
}

function labelFor(step: OnboardingStepId): string {
  switch (step) {
    case 'who':
      return 'Who you are';
    case 'categories':
      return 'Categories';
    case 'types':
      return 'Types you handle';
    case 'services':
      return 'Services';
    case 'rate_cards':
      return 'Rate cards';
    case 'areas':
      return 'Service areas';
    case 'availability':
      return 'Availability';
    case 'documents':
      return 'Verify with documents';
    case 'payout':
      return 'Payout details';
    case 'review':
      return 'Review';
  }
}
