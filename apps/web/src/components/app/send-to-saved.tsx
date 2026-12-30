'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { findCatalogSeedBySlug, buildSnapshotFromSeed, CATALOG_STRUCTURE_VERSION } from '@askalert/catalog';
import { listGeoSeedNodes, type LocationRule } from '@askalert/geo';
import { Button, Skeleton } from '@askalert/ui';
import { firstWord, offersAll, worksIn } from '../../lib/app/ask-vendor';
import { AGENT_MODES_OFF, effectiveInvolvement } from '../../lib/app/agent-modes';
import { getRemoteBuyerRequest } from '../../lib/app/buyer-remote';
import { lagosToday } from '../../lib/app/buyer-request';
import { shortDate } from '../../lib/app/list-cards';
import { useMockStore } from '../../lib/app/mock-store';
import { againHref, draftFromPast } from '../../lib/app/request-again';
import { requestInput } from '../../lib/app/request-input';
import { flowSteps, stepProblem, treeFor, type RequestPlan } from '../../lib/app/request-plan';
import { quickDays } from '../../lib/app/request-steps';
import { navigateStatic, requestHref } from '../../lib/app/static-nav';
import type { AppRequest } from '../../lib/app/types';
import { useAgentModes } from '../../lib/app/use-agent-modes';
import type { VendorCardData } from '../../lib/app/vendor-cards';
import { useAuth } from '../../lib/auth/auth-provider';
import { authClient } from '../../lib/auth/supabase-auth';
import { useCategory } from '../../lib/use-categories';
import type { SavedCard } from '../vendor-card/saved-card';
import { QuickPick } from '../request-flow/choice';

type Choose = (card: VendorCardData) => Parameters<typeof SavedCard>[0]['action'];

/** "Send <service> to…": one tap sends the ended request's details, as a new request, to one saved vendor. The day is kept unless it has passed. */
export function SendToSaved({ requestId, render }: { requestId: string; render: (choose: Choose) => ReactNode }) {
  const { ready, user } = useAuth();
  const [found, setFound] = useState<AppRequest | string | null>(null);
  useEffect(() => {
    const client = authClient();
    if (!ready) return;
    if (!client || !user) return setFound('We cannot find that request.');
    let live = true;
    void getRemoteBuyerRequest(client, requestId).then((res) => live && setFound(res.ok ? res.request : res.error));
    return () => {
      live = false;
    };
  }, [ready, user, requestId]);
  if (found === null) return <div role="status" aria-label="Loading" className="space-y-3"><Skeleton className="h-28 w-full" /><Skeleton className="h-40 w-full" /></div>;
  if (typeof found === 'string') {
    return (
      <div role="alert" className="space-y-3 rounded-2xl border border-dashed border-border bg-card p-5 text-center">
        <p className="text-sm text-foreground">{found}</p>
        <Button href="/app/saved/" variant="secondary" className="min-h-11">See saved vendors</Button>
      </div>
    );
  }
  return <Send request={found} render={render} />;
}

function Send({ request, render }: { request: AppRequest; render: (choose: Choose) => ReactNode }) {
  const { createRequest } = useMockStore();
  const { category, loading } = useCategory(request.categorySlug);
  const modes = useAgentModes() ?? AGENT_MODES_OFF;
  const [day, setDay] = useState(() => (request.payload && request.payload.startDate >= lagosToday() ? request.payload.startDate : ''));
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const nodes = useMemo(() => listGeoSeedNodes(), []);
  const plan = useMemo((): RequestPlan | null => {
    const seed = findCatalogSeedBySlug(request.categorySlug);
    if (!seed || (seed.status !== 'live' && seed.status !== 'pilot')) return null;
    return { tree: treeFor(seed), snapshot: buildSnapshotFromSeed(seed), locationRule: (category as { location_rule?: LocationRule } | null)?.location_rule ?? 'specific', presetCategory: true };
  }, [request.categorySlug, category]);
  const past = useMemo(() => (plan ? draftFromPast(request, plan, nodes) : null), [plan, request, nodes]);
  const draft = past ? { ...past.draft, startDate: day, catalogVersion: CATALOG_STRUCTURE_VERSION } : null;
  // Something is missing or has changed: the review asks for it, with the vendor already chosen.
  const short = !plan || !past || !draft || past.ask.length > 0 || flowSteps(plan, draft).some((step) => step !== 'date' && step !== 'review' && stepProblem(plan, step, draft) !== null);
  const names = request.payload?.items.map((i) => i.serviceName).filter(Boolean).join(' and ') || request.title;

  const send = async (card: VendorCardData) => {
    if (!plan || !draft || sending) return;
    const problem = stepProblem(plan, 'date', draft);
    if (problem) {
      setError(problem);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setSending(card.vendor_id);
    setError(null);
    try {
      const made = await createRequest(requestInput(plan.tree, draft, { involvement: effectiveInvolvement(draft.involvement, modes), askVendor: card.vendor_id }));
      navigateStatic(`${requestHref(made.id)}&sent=1`);
    } catch (err) {
      setSending(null);
      setError(err instanceof Error ? err.message : 'It was not sent. Try again.');
    }
  };
  const choose: Choose = (card) => {
    const services = past?.draft.items.map((i) => i.serviceSlug) ?? [];
    if (!card.can_ask) return { closed: 'Not available now' };
    if (!offersAll(card.offers, request.categorySlug, services)) return { closed: 'Does not do this service' };
    if (past?.draft.locationSlug && !worksIn(card.area_slugs ?? [], past.draft.locationSlug, nodes)) return { closed: 'Does not work in this area' };
    const label = `Send to ${firstWord(card.name)}`;
    if (short) return { label, href: `${againHref(request.id)}&ask=${card.vendor_id}` };
    return { label, onClick: () => void send(card), loading: sending === card.vendor_id, disabled: sending !== null };
  };

  if (loading) return <Skeleton className="h-40 w-full" />;
  return (
    <div className="space-y-4">
      <section aria-label="What you send" className="space-y-3 rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
        <h2 className="text-xl font-extrabold tracking-tight text-foreground">Send {names} to…</h2>
        <p className="text-sm text-muted-foreground">The same details and area. Only the vendor you pick sees it. Sending it uses 1 of your requests, like any new request.</p>
        {short ? null : (
          <div>
            <p className="text-sm font-bold text-foreground">{day ? `Needed on ${shortDate(day)}` : 'Which day? The last one has passed.'}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {quickDays().map((d) => <QuickPick key={d.date} on={day === d.date} onPick={() => { setDay(d.date); setError(null); }}>{d.label}</QuickPick>)}
              <input type="date" aria-label="Another day" min={lagosToday()} value={day} onChange={(e) => { setDay(e.target.value); setError(null); }} className="min-h-11 rounded-full border border-border bg-card px-4 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500" />
            </div>
          </div>
        )}
        {error ? <p role="alert" className="text-sm font-semibold text-danger">{error}</p> : null}
      </section>
      {render(choose)}
    </div>
  );
}
