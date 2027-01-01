'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { countOf, getActivePlan, getPlanById, resolveCoveragePlanCaps } from '@askalert/core';
import { listGeoSeedNodes } from '@askalert/geo';
import { Button } from '@askalert/ui';
import { useAppLimit } from '../../../lib/app/app-limits';
import { usePlanStore } from '../../../lib/app/plan-store';
import { useModeAvatar } from '../../../lib/app/use-mode-avatar';
import { loadMyCard, ratingText, replyText, type VendorPage } from '../../../lib/app/vendor-cards';
import { useAuth } from '../../../lib/auth/auth-provider';
import { useCatalogVersion } from '../../../lib/catalog/catalog-sync';
import { useCategories } from '../../../lib/use-categories';
import { STATUS_WORDS, filesOpen, profileSteps, shownName, verificationChecks, type Check, type ProfileStep } from '../../../lib/vendor/profile-view';
import { areaName, underAreaLimit, vendorState } from '../../../lib/vendor/service-areas';
import { flattenSelectedServices } from '../../../lib/vendor/vendor-catalog';
import { useVendorStore } from '../../../lib/vendor/vendor-store';
import type { VendorProfileDraft } from '../../../lib/vendor/types';
import { Avatar } from '../../app/avatar';
import { MenuIcon } from '../../app/menu-parts';
import { MyIdChip } from '../../app/my-id';
import { PANEL, Row, RowCard, StatusChip } from '../../app/settings-parts';
import { PortfolioManager } from '../../vendor-card/portfolio-manager';
import { VendorPreview, VendorRatings } from '../../vendor-card/vendor-preview';
import { summarizeRateCard } from '../review-step';
import { AboutSheet, AreasSheet } from './profile-sheets';

const DAYS = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' } as const;
const short = (names: readonly string[], most = 3): string => `${names.slice(0, most).join(', ')}${names.length > most ? ` and ${names.length - most} more` : ''}`;
const hoursLine = (hours: VendorProfileDraft['weeklyHours']): string => { const open = hours.filter((d) => d.open); return open.length === 7 ? 'Open every day' : open.length ? `Open ${open.map((d) => DAYS[d.day]).join(', ')}` : ''; };

function Header({ draft, card }: { draft: VendorProfileDraft; card: VendorPage['card'] | null }) {
  const { photoUrl } = useModeAvatar('vendor');
  const nodes = useMemo(() => listGeoSeedNodes(), []);
  const name = shownName(draft) || 'Your name';
  const state = vendorState(draft.areaSlugs, nodes);
  const chip = 'inline-flex min-h-7 items-center rounded-full border border-surface/20 bg-surface/10 px-2.5 text-xs font-bold text-surface';
  const reply = card ? replyText(card.reply_minutes) : null;
  return (
    <header className="relative -mx-4 -mt-6 overflow-hidden rounded-b-[1.75rem] bg-navy-950 px-4 pb-5 pt-6 text-surface md:mx-0 md:mt-0 md:rounded-3xl md:p-6">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_55%_70%_at_95%_0%,_var(--glow-orange-strong),_transparent_65%),radial-gradient(90%_90%_at_0%_0%,_var(--navy-700),_transparent_60%)]" />
      <div className="relative flex items-start gap-3">
        <Link href="/vendor/account/?tab=profile" aria-label="Change your photo" className="relative size-[60px] shrink-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
          <Avatar name={name} photoUrl={photoUrl} size="lg" className="size-[60px] rounded-2xl text-lg" />
          <span aria-hidden className="absolute -bottom-1 -right-1 flex size-6 items-center justify-center rounded-full border-2 border-navy-950 bg-orange-500 text-navy-900"><MenuIcon name="camera" size={13} /></span>
        </Link>
        <div className="min-w-0 flex-1 space-y-1.5">
          <h1 className="break-words text-xl font-extrabold tracking-tight">{name}</h1>
          <p className="text-sm text-surface/80">{draft.entityType === 'business' ? 'Registered business' : 'Individual vendor'}{state ? ` · ${state}` : ''}</p>
          <MyIdChip dark />
        </div>
      </div>
      {card ? (
        <ul aria-label="What buyers see first" className="relative mt-4 flex flex-wrap gap-1.5">
          <li className={chip}>{ratingText(card.rating)}</li>
          {card.checked.identity ? <li className={chip}>ID checked</li> : null}
          {reply ? <li className={chip}>{reply.replace('Usually replies', 'Replies')}</li> : null}
        </ul>
      ) : null}
    </header>
  );
}

function Completeness({ percent, next, onOpen }: { percent: number; next: ProfileStep | null; onOpen: (id: ProfileStep['id']) => void }) {
  return (
    <section aria-label="How complete your profile is" className={`${PANEL} p-4`}>
      <p className="text-sm font-extrabold text-foreground">Profile {percent}% complete</p>
      <div role="progressbar" aria-label="Profile complete" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="mt-2 h-1.5 overflow-hidden rounded-full bg-border/60">
        <div className="h-full rounded-full bg-orange-500" style={{ width: `${percent}%` }} />
      </div>
      {next ? <button type="button" onClick={() => onOpen(next.id)} className="mt-1 inline-flex min-h-11 items-center rounded-lg text-sm font-bold text-orange-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">Next: {next.label} ›</button> : null}
    </section>
  );
}

const DOCUMENTS = '/vendor/onboarding/?step=documents';
export function VerificationCard({ draft, checks }: { draft: Pick<VendorProfileDraft, 'status'>; checks: readonly Check[] }) {
  const badge = STATUS_WORDS[draft.status];
  const open = filesOpen(draft.status);
  return (
    <section id="verification" aria-labelledby="verification-title" className={`${PANEL} scroll-mt-20 p-4`}>
      <div className="flex items-center justify-between gap-3">
        <h2 id="verification-title" className="text-base font-extrabold text-foreground">Verification</h2>
        <StatusChip tone={badge.tone}>{badge.word}</StatusChip>
      </div>
      <ul className="mt-2 divide-y divide-border/50">
        {checks.map((check, i) => (
          <li key={`${check.label}-${i}`} className="flex min-h-11 items-center justify-between gap-3 py-1.5 text-sm">
            <span className="min-w-0 text-foreground">{check.label}</span>
            <StatusChip tone={check.tone}>{check.state}</StatusChip>
          </li>
        ))}
      </ul>
      {open ? <Button href={DOCUMENTS} variant="secondary" className="mt-3 min-h-11 w-full">{draft.status === 'draft' ? 'Add documents' : 'Fix your documents'}</Button> : (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Documents cannot be changed while {draft.status === 'pending_review' ? 'we review them' : draft.status === 'approved' ? 'approved' : 'your account is suspended'}. How to change a document: <Link href="/app/help/" className="font-semibold text-foreground underline underline-offset-2">contact support</Link>.
        </p>
      )}
    </section>
  );
}

export function VendorProfileView() {
  const { draft, ready, presenceRules, saveNow, saveError } = useVendorStore();
  const { profile } = useAuth();
  const { categories } = useCategories();
  const { state: planState } = usePlanStore();
  const asked = useSearchParams().get('edit');
  const [sheet, setSheet] = useState<'about' | 'areas' | null>(null);
  const [page, setPage] = useState<VendorPage | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [photos, setPhotos] = useState<number | null>(null);
  const nodes = useMemo(() => listGeoSeedNodes(), []);
  const areaLimit = useAppLimit('vendor_max_service_areas');
  const caps = useMemo(() => underAreaLimit(resolveCoveragePlanCaps((getActivePlan(planState) ?? getPlanById(planState.planId))?.limits), areaLimit), [planState, areaLimit]);
  const catalogVersion = useCatalogVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const services = useMemo(() => flattenSelectedServices(draft), [draft, catalogVersion]);

  const loadCard = () => void loadMyCard().then((res) => { if (res.ok) { setPage(res.data); setPageError(null); } else setPageError(res.error); });
  useEffect(loadCard, []);
  // The home checklist opens an editor with ?edit=areas. It waits for the saved list, so it never starts empty.
  useEffect(() => { if (ready && (asked === 'areas' || asked === 'about')) setSheet(asked); }, [asked, ready]);

  if (!ready) return <div aria-busy="true" aria-label="Loading your profile" className="h-64 rounded-3xl bg-card-muted motion-safe:animate-pulse" />;

  const { percent, next } = profileSteps(draft, presenceRules, photos);
  const categoryName = (slug: string) => categories.find((item) => item.slug === slug)?.name ?? slug.replace(/-/g, ' ');
  const open = (id: ProfileStep['id']) => {
    if (id === 'about' || id === 'areas') return setSheet(id);
    if (id === 'photos') return document.getElementById('work-photos')?.scrollIntoView({ behavior: 'smooth' });
    window.location.assign(id === 'documents' ? DOCUMENTS : services.length > 0 ? '/vendor/services/' : '/vendor/onboarding/?step=categories');
  };
  const save = async (patch: Partial<VendorProfileDraft>) => {
    const saved = await saveNow(patch);
    if (saved) loadCard();
    return saved;
  };
  const priced = services.map((s) => ({ name: s.service.name, card: draft.serviceRateCards.find((c) => c.categorySlug === s.categorySlug && c.serviceSlug === s.serviceSlug), model: s.service.pricing_model }));
  const withPrice = priced.filter((p) => p.card);
  const toServices = services.length > 0 ? '/vendor/services/' : '/vendor/onboarding/?step=categories';

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-8">
      <Header draft={draft} card={page?.card ?? null} />
      <Completeness percent={percent} next={next} onOpen={open} />
      <VendorPreview page={page} error={pageError} live={draft.status === 'approved'} />
      <RowCard label="Your profile">
        <Row icon="quote" label="About" note={draft.businessDescription.trim() ? <span className="line-clamp-2">{draft.businessDescription}</span> : 'Nothing written yet'} action={draft.businessDescription.trim() ? 'Edit' : 'Add'} onClick={() => setSheet('about')} />
        <Row icon="tools" label="Services" note={draft.categorySlugs.length ? short(draft.categorySlugs.map(categoryName)) : 'None chosen yet'} action={draft.categorySlugs.length ? 'Edit' : 'Add'} href={toServices} />
        <Row icon="store" label="Service areas" note={draft.areaSlugs.length ? short(draft.areaSlugs.map((slug) => areaName(slug, nodes))) : 'None chosen yet'} action={draft.areaSlugs.length ? 'Edit' : 'Add'} onClick={() => setSheet('areas')} />
        <Row icon="tag" label="Price list" action={withPrice.length ? 'Edit' : 'Add'} href={toServices} note={withPrice.length ? (
          <>
            {withPrice.slice(0, 3).map((p) => <span key={p.name} className="block">{p.name}: {summarizeRateCard(p.card, p.model)}{p.card?.status === 'paused' ? ' (paused)' : ''}</span>)}
            {withPrice.length > 3 ? <span className="block">{countOf(withPrice.length - 3, 'more service')}</span> : null}
          </>
        ) : 'No prices yet'} />
        <Row icon="clock" label="Hours" note={hoursLine(draft.weeklyHours) || 'No open days'} action={hoursLine(draft.weeklyHours) ? 'Edit' : 'Add'} href="/vendor/availability/" />
      </RowCard>
      <VerificationCard draft={draft} checks={verificationChecks(draft, presenceRules, { onFile: Boolean(profile?.phoneE164), verified: Boolean(profile?.phoneVerifiedAt) })} />
      <div id="work-photos" className="scroll-mt-20"><PortfolioManager categoryName={categoryName} onCount={setPhotos} /></div>
      <VendorRatings />
      {sheet === 'about' ? <AboutSheet text={draft.businessDescription} onSave={save} onClose={() => setSheet(null)} /> : null}
      {sheet === 'areas' ? <AreasSheet saved={draft.areaSlugs} caps={caps} problem={saveError} onSave={save} onClose={() => setSheet(null)} /> : null}
    </div>
  );
}
