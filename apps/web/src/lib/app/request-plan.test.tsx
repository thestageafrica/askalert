import React from 'react';
import { buildSnapshotFromSeed, listBuiltInCatalogSeeds, listLiveCatalogSeeds, resolveCatalogTree, type CatalogCategorySeed } from '@askalert/catalog';
import { listGeoSeedNodes } from '@askalert/geo';
import { LocationSelect } from '@askalert/ui';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ExtrasStepView } from '../../components/request-flow/extras-step';
import { BudgetStep, DateStep, DetailsStep, InvolvementStep, ServicesStep, TypeStep } from '../../components/request-flow/steps';
import { emptyBuyerRequestDraft, lagosToday, type BuyerRequestDraft, type BuyerRequestStepId } from './buyer-request';
import { againHref, draftFromPast } from './request-again';
import { dayLabel, detailFields, flowSteps, stepAfter, stepBefore, stepProblem, withViewingDay, wordsAsked, type RequestPlan } from './request-plan';
import type { AppRequest } from './types';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
beforeAll(() => vi.stubGlobal('React', React));

const nodes = listGeoSeedNodes();
const place = nodes.find((n) => n.slug.includes('lekki') && n.status === 'active' && n.level !== 'state')!;
const MODES = { assist: false, autopilot: false };
const none = () => undefined;
const planOf = (seed: CatalogCategorySeed): RequestPlan => {
  const snapshot = buildSnapshotFromSeed(seed);
  return { snapshot, tree: resolveCatalogTree(snapshot), locationRule: 'specific', presetCategory: true };
};
const draftOf = (seed: CatalogCategorySeed, typeSlug: string, serviceSlug: string): BuyerRequestDraft =>
  emptyBuyerRequestDraft({ categorySlug: seed.category_slug, typeSlug, items: [{ serviceSlug, quantity: 1, attributes: {} }] });

/** Every live service under every type it has: what a buyer can walk through. */
const walks = listLiveCatalogSeeds().flatMap((seed) => {
  const plan = planOf(seed);
  return plan.tree.types.filter((t) => t.status === 'active').flatMap((t) => t.services.filter((s) => s.status === 'active').map((s) => ({ name: `${seed.category_slug}/${t.slug}/${s.slug}`, seed, plan, type: t.slug, service: s.slug })));
});

function markup(plan: RequestPlan, draft: BuyerRequestDraft, step: BuyerRequestStepId): string {
  switch (step) {
    case 'type':
      return renderToStaticMarkup(<TypeStep typeLabel={plan.tree.typeLabel} types={plan.tree.types} selected="" onSelect={none} />);
    case 'services':
      return renderToStaticMarkup(<ServicesStep tree={plan.tree} typeSlug={draft.typeSlug} selected={[]} onToggle={none} />);
    case 'details':
      return renderToStaticMarkup(<DetailsStep fields={detailFields(plan, draft)} draft={draft} onQuantity={none} onAttribute={none} />);
    case 'extras':
      return renderToStaticMarkup(<ExtrasStepView askWords={!wordsAsked(plan, draft)} words="" photos={[]} options={{ photos: 3, voice: false, voice_seconds: 60 }} onWords={none} onPhotos={none} />);
    case 'date':
      return renderToStaticMarkup(<DateStep draft={draft} scheduled={false} dayWords={dayLabel(plan, draft)} onChange={none} />);
    case 'location':
      return renderToStaticMarkup(<LocationSelect nodes={nodes} locationRule={plan.locationRule} value={{ stateSlug: '', locationSlug: '' }} onChange={none} />);
    case 'budget':
      return renderToStaticMarkup(<BudgetStep draft={draft} onChange={none} />);
    case 'involvement':
      return renderToStaticMarkup(<InvolvementStep value="match" onChange={none} modes={MODES} />);
    default:
      return '';
  }
}
const INFORMATIONAL: ReadonlySet<BuyerRequestStepId> = new Set(['review']);
/** The steps that show nothing to answer. */
const deadSteps = (plan: RequestPlan, draft: BuyerRequestDraft, steps: readonly BuyerRequestStepId[]) =>
  steps.filter((step) => !INFORMATIONAL.has(step) && !/<(input|textarea|select|button)\b/.test(markup(plan, draft, step)));

/** Answers every field the way a person would. */
function answer(plan: RequestPlan, draft: BuyerRequestDraft): BuyerRequestDraft {
  const attributes = { ...draft.attributes };
  for (const f of detailFields(plan, draft)) {
    if (f.kind === 'job') Object.assign(attributes, { problem: 'It leaks', inspection_date: lagosToday(), inspection_time: '10:00' });
    else if (f.kind === 'choice') attributes[f.key] = f.options[0]!.value;
    else if (f.kind !== 'quantity') attributes[f.key] = f.kind === 'date' ? lagosToday() : f.kind === 'number' ? 2 : 'not sure';
  }
  return withViewingDay(plan, { ...draft, attributes, startDate: lagosToday(), stateSlug: 'lagos', locationSlug: place.slug });
}

describe('every service in the catalog, from the first step to the last', () => {
  it('has something to answer on every step', () => {
    expect(walks.length).toBeGreaterThan(300);
    const seen = new Set<string>();
    const dead = walks.flatMap(({ name, seed, plan, type, service }) => {
      const draft = draftOf(seed, type, service);
      // The photos, area, budget and involvement steps do not depend on the service, so each is drawn once for each kind of answer.
      const steps = flowSteps(plan, draft).filter((step) => {
        const key = step === 'type' ? `${seed.category_slug}:type` : step === 'services' ? `${seed.category_slug}:${type}` : step === 'details' ? name : step === 'date' ? `date:${dayLabel(plan, draft)}` : `${step}:${wordsAsked(plan, draft)}`;
        return !seen.has(key) && Boolean(seen.add(key));
      });
      return deadSteps(plan, draft, steps).map((step) => `${name}: ${step}`);
    });
    expect(dead).toEqual([]);
  });
  it('goes forward to the review once answered, and back to the first step', () => {
    const stuck: string[] = [];
    for (const { name, seed, plan, type, service } of walks) {
      const draft = answer(plan, draftOf(seed, type, service));
      const steps = flowSteps(plan, draft);
      let at: BuyerRequestStepId | null = steps[0]!;
      let hops = 0;
      while (at && at !== 'review' && hops++ < 12) {
        const problem = stepProblem(plan, at, draft);
        // Airport pickup asks for its own place and time on the date step; that is covered by the travel tests.
        if (problem) { stuck.push(`${name}: ${at}: ${problem}`); break; }
        at = stepAfter(steps, at);
      }
      let back: BuyerRequestStepId | null = 'review';
      while (back && stepBefore(steps, back)) back = stepBefore(steps, back);
      if (back !== 'type') stuck.push(`${name}: cannot go back to the first step`);
    }
    expect(stuck).toEqual([]);
  });
  it('a required question left empty stops the details step', () => {
    for (const { name, seed, plan, type, service } of walks) {
      const draft = draftOf(seed, type, service);
      if (detailFields(plan, draft).some((f) => 'required' in f && f.required)) expect(stepProblem(plan, 'details', draft), name).not.toBeNull();
    }
  });
  it('fails on a step with nothing to answer: the check is real', () => {
    const { seed, plan, type, service } = walks.find((w) => detailFields(w.plan, draftOf(w.seed, w.type, w.service)).length === 0)!;
    const draft = draftOf(seed, type, service);
    expect(flowSteps(plan, draft)).not.toContain('details');
    // The step as it used to be shown: a heading and no input.
    expect(deadSteps(plan, draft, ['type', 'details', 'review'])).toEqual(['details']);
    expect(deadSteps({ ...plan, locationRule: 'none' }, draft, ['location'])).toEqual(['location']);
  });
});

describe('sending a past request again', () => {
  const past = (seed: CatalogCategorySeed, typeSlug: string, serviceSlug: string, more: Partial<NonNullable<AppRequest['payload']>> = {}): AppRequest => ({
    id: 'r1', categorySlug: seed.category_slug, categoryName: seed.category_name, title: 'Old', status: 'completed', ended: 'expired', involvement: 'relay', answers: {}, createdAt: '2026-12-01T09:00:00Z', quotes: [], chatId: 'c1',
    payload: { catalogVersion: 1, typeSlug, typeName: typeSlug, items: [{ serviceSlug, serviceName: serviceSlug, quantity: 3, attributes: {} }], attributes: {}, startDate: '2026-12-02', startTime: '10:00', location: { stateSlug: '', locationSlug: place.slug, venueText: 'Gate 4' }, budgetMinMinor: null, budgetMaxMinor: 500_000, ...more },
  });
  const seedOf = (slug: string) => listBuiltInCatalogSeeds().find((s) => s.category_slug === slug)!;

  it.each([['home-care', 'house', 'deep-cleaning'], ['events', 'wedding', 'photography'], ['beauty-at-home', 'bridal', 'makeup']])('%s, %s, %s opens on the review with only the day to give', (category, type, service) => {
    const plan = planOf(seedOf(category));
    const { draft, changes, ask } = draftFromPast(past(seedOf(category), type, service), plan, nodes);
    expect([draft.currentStep, changes, ask]).toEqual(['review', [], []]);
    expect(draft).toMatchObject({ typeSlug: type, locationSlug: place.slug, stateSlug: 'lagos', venueText: 'Gate 4', budgetMaxMinor: 500_000, startDate: '', startTime: '', items: [{ serviceSlug: service, quantity: 3 }] });
    const steps = flowSteps(plan, draft);
    expect(steps.filter((s) => stepProblem(plan, s, draft))).toEqual(['date']);
    expect(steps.filter((s) => stepProblem(plan, s, { ...draft, startDate: lagosToday() }))).toEqual([]);
  });
  it('says what changed, and asks only for that', () => {
    const seed = seedOf('tailoring');
    const plan = planOf(seed);
    const type = plan.tree.types.find((t) => t.services.length > 0)!;
    const res = draftFromPast(past(seed, type.slug, type.services[0]!.slug, { attributes: { measurements: '40, 32, 42', old_question: 'x', fabric_supplied: 'nobody' } }), plan, nodes);
    expect(res.ask).toEqual(['details']);
    expect(res.changes.join(' ')).toContain('Who supplies the fabric');
    expect(res.draft.attributes).not.toHaveProperty('old_question');
    expect(res.draft.attributes.measurements).toBe('40, 32, 42');
  });
  it('a service or an area that is gone is named and asked again', () => {
    const seed = seedOf('home-care');
    const gone = draftFromPast(past(seed, 'house', 'chimney-sweep'), planOf(seed), nodes);
    expect(gone.changes[0]).toBe('chimney-sweep is not offered any more.');
    expect(gone.ask).toEqual(['services', 'details']);
    const moved = draftFromPast(past(seed, 'house', 'deep-cleaning', { location: { stateSlug: '', locationSlug: 'atlantis' } }), planOf(seed), nodes);
    expect([moved.ask, moved.draft.locationSlug]).toEqual([['location'], '']);
  });
  it('reads an area kept in the older form', () => {
    const seed = seedOf('home-care');
    expect(draftFromPast(past(seed, 'house', 'deep-cleaning', { location: { stateSlug: '', locationSlug: `lagos:${place.slug}` } }), planOf(seed), nodes)).toMatchObject({ ask: [], draft: { locationSlug: place.slug, stateSlug: 'lagos' } });
  });
  it('keeps the id in the query, and nothing else', () => expect(againHref('abc')).toBe('/app/new/again/?id=abc'));
});
