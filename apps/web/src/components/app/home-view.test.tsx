import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRequest } from '../../lib/app/types';

(globalThis as { React?: typeof React }).React = React;

const store = vi.hoisted(() => ({ requests: [] as AppRequest[], requestsState: 'ready', refreshRequests: vi.fn(async () => undefined) }));
const plan = vi.hoisted(() => ({ requestUsed: 0, requestLimit: 2, requestRemaining: 2 }));
vi.mock('../../lib/app/mock-store', () => ({ useMockStore: () => store }));
vi.mock('../../lib/app/plan-store', () => ({ usePlanStore: () => ({ refresh: async () => undefined, ready: true }) }));
vi.mock('../../lib/app/use-buyer-plan-allowances', () => ({ useBuyerPlanAllowances: () => plan }));
vi.mock('../../lib/auth/auth-provider', () => ({ useAuth: () => ({ profile: { displayName: 'Ada Obi' }, user: null }) }));
vi.mock('../../lib/use-categories', () => ({ useCategories: () => ({ loading: false, error: null, categories: ['home-care', 'events', 'shortlets', 'security', 'tutors', 'tailoring', 'real-estate'].map((slug, i) => ({ slug, name: `Category ${i}`, status: 'live' })).concat([{ slug: 'carpentry', name: 'Carpentry', status: 'paused' }]) }) }));
vi.mock('./whatsapp-window', () => ({ WhatsAppWindowCard: () => null }));
vi.mock('./plug-parts', () => ({ PlugBanner: () => null }));
vi.mock('./blog-parts', () => ({ FromAskAlert: () => null }));
vi.mock('../club/home-entry', () => ({ ClubHomeEntry: () => null }));
vi.mock('../club/export-showcase', () => ({ ExportHomeEntry: () => null }));
vi.mock('../../lib/app/vendor-cards', async (original) => ({ ...(await original<object>()), loadBoard: async () => ({ ok: false }), checkedLabel: () => null }));

import { HomeView } from './home-view';
import { PastJobsSheet } from './past-jobs-sheet';

const job = (id: string, over: Partial<AppRequest> = {}): AppRequest => ({ id, categorySlug: 'home-care', categoryName: 'Home care', title: `Job ${id}`, status: 'searching', involvement: 'match', answers: {}, createdAt: '2026-12-20T10:00:00Z', quotes: [], chatId: '', booking: null, ...over });
const show = () => renderToStaticMarkup(<HomeView />);
beforeEach(() => {
  Object.assign(store, { requests: [], requestsState: 'ready' });
  Object.assign(plan, { requestLimit: 2, requestRemaining: 2 });
});

describe('the buyer home', () => {
  it('shows the first steps and why to ask here to someone with no requests, and only to them', () => {
    expect(show()).toMatch(/Your first ask takes a minute.*Why ask here/s);
    store.requests = [job('1')];
    expect(show()).not.toMatch(/Why ask here|first ask/);
  });
  it('says the list could not load, with a way to try again, and three grey rows while it loads', () => {
    store.requestsState = 'failed';
    const failed = show();
    expect(failed).toContain('Could not load your requests.');
    expect(failed).toContain('Try again');
    expect(failed).not.toContain('Your first ask');
    store.requestsState = 'loading';
    const loading = show();
    expect(loading).toContain('Loading your requests');
    expect(loading.match(/w-3\/5/g)).toHaveLength(3);
    expect(loading).not.toContain('Your first ask');
  });
  it('shows three requests with a count, no zero price, and the plan only when asks run low', () => {
    store.requests = [...['4', '3', '2'].map((id) => job(id)), job('1', { status: 'booked', booking: { id: 'b', status: 'awaiting_payment', stage: 'visit', visitAt: '2099-01-01T15:00:00Z', totalMinor: 0, vendorName: 'Iconberg', vendorId: 'v1' } })];
    const html = show();
    expect(html).toContain('Your requests (4)');
    expect(html).toContain('Visit booked');
    expect(html).toContain('Past jobs (1)');
    expect(html).not.toMatch(/₦0|awaiting|View plan|Tell me|Lagos/i);
    plan.requestRemaining = 1;
    expect(show()).toContain('1 ask left this month');
  });
  it('has six category tiles with a state for screen readers', () => {
    expect(show().match(/gap-2\.5 rounded-2xl p-2\.5/g)).toHaveLength(6);
  });
});

it('lists the jobs with one vendor in a sheet', () => {
  const done = job('1', { status: 'completed', booking: { id: 'b', status: 'completed', totalMinor: 500_000, vendorName: 'Iconberg', vendorId: 'v1', completedAt: '2026-12-27T10:00:00Z' } });
  const sheet = (requests: AppRequest[]) => renderToStaticMarkup(<PastJobsSheet vendor={{ id: 'v1', name: 'Iconberg' }} requests={requests} onClose={() => undefined} />);
  expect(sheet([done, job('2')])).toMatch(/Your jobs with Iconberg.*1 request, newest first.*27 Dec 2026 · ₦5,000.*Done.*Ask again/s);
  expect(sheet([])).toContain('No jobs with this vendor yet');
});
