import { readFileSync } from 'node:fs';
import { listGeoSeedNodes } from '@askalert/geo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = { rows: new Map<string, unknown>(), fail: false };
const rpc = vi.fn();
vi.mock('../auth/supabase-auth', () => ({
  authClient: () => ({
    rpc,
    storage: { from: () => ({ upload: async () => ({ error: null }) }) },
    from: () => ({
      select: () => ({ eq: (_: string, id: string) => ({ maybeSingle: async () => ({ data: db.rows.has(id) ? { body: db.rows.get(id) } : null, error: null }) }) }),
      upsert: async (row: { user_id: string; body: unknown }) => {
        if (db.fail) return { error: { message: 'offline' } };
        db.rows.set(row.user_id, JSON.parse(JSON.stringify(row.body)));
        return { error: null };
      },
      delete: () => ({ eq: async (_: string, id: string) => ({ error: db.rows.delete(id) ? null : null }) }),
    }),
  }),
}));

import { BUYER_REQUEST_STEPS, emptyBuyerRequestDraft, lagosToday, validateBuyerStep } from './buyer-request';
import { dropDraft, forgetDraft, keepDraft, loadDraft, readDraft, saveDraft } from './request-draft';
import { addWords, recordingType, voiceToWords } from './request-media';
import { encouragement, popularAreas, quickDays } from './request-steps';

const draft = emptyBuyerRequestDraft({ categorySlug: 'home-care', typeSlug: 'house', items: [{ serviceSlug: 'deep-clean', quantity: 1, attributes: {} }], budgetMaxMinor: 5_000_000, currentStep: 'date' });

describe('the draft', () => {
  beforeEach(() => {
    forgetDraft();
    db.rows.clear();
    db.fail = false;
  });
  it('comes back on the next visit for its owner only, and is gone once sent', async () => {
    expect(await saveDraft('u1', draft)).toBe(true);
    forgetDraft();
    expect(await loadDraft('u1')).toEqual(draft);
    expect(await loadDraft('u2')).toBeNull();
    await dropDraft('u1');
    expect(await loadDraft('u1')).toBeNull();
  });
  it('is not shown to the next person after signing out', async () => {
    keepDraft('u1', draft);
    expect(await loadDraft('u2')).toBeNull();
    forgetDraft();
    expect(await loadDraft('u1')).toBeNull();
  });
  it('is still there in memory when the server cannot be reached, and an empty one is not sent', async () => {
    db.fail = true;
    expect(await saveDraft('u1', draft)).toBe(false);
    expect(await loadDraft('u1')).toEqual(draft);
    db.fail = false;
    await saveDraft('u3', emptyBuyerRequestDraft({ categorySlug: 'home-care' }));
    expect(db.rows.has('u3')).toBe(false);
  });
  it('drops anything that does not look like a draft', () => {
    expect(readDraft({ categorySlug: 'home-care' })).toBeNull();
    expect(readDraft(null)).toBeNull();
  });
  it('never touches browser storage', () => {
    for (const file of ['request-draft.ts', 'request-media.ts', 'buyer-request.ts']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8')).not.toMatch(/sessionStorage|localStorage/);
    }
    expect(readFileSync(new URL('../../components/app/new-request-flow.tsx', import.meta.url), 'utf8')).not.toMatch(/sessionStorage|localStorage/);
  });
});

describe('the steps', () => {
  it('ask for photos and notes before the day, and let them be skipped', () => {
    expect(BUYER_REQUEST_STEPS.indexOf('extras')).toBe(BUYER_REQUEST_STEPS.indexOf('date') - 1);
    expect(validateBuyerStep('extras', draft)).toBeNull();
  });
  it('refuse a day that has passed', () => {
    expect(validateBuyerStep('date', { ...draft, startDate: '2020-01-01' })).toBe('That day has passed. Pick another day.');
    expect(validateBuyerStep('date', { ...draft, startDate: lagosToday() })).toBeNull();
  });
  it('offer quick days without naming one twice', () => {
    expect(quickDays('2026-12-29').map((d) => d.date)).toEqual(['2026-12-29', '2026-12-30', '2027-01-02']);
    expect(quickDays('2027-01-01').map((d) => d.label)).toEqual(['Today', 'Tomorrow', 'Next week']);
  });
  it('offer real places in Lagos, with the state filled in', () => {
    const areas = popularAreas(listGeoSeedNodes());
    expect(areas.length).toBeGreaterThan(3);
    expect(new Set(areas.map((a) => a.stateSlug)).size).toBe(1);
    expect(new Set(areas.map((a) => a.locationSlug)).size).toBe(areas.length);
  });
  it('say only true things about how far along they are', () => {
    const lines = BUYER_REQUEST_STEPS.map((_, i) => encouragement(i, BUYER_REQUEST_STEPS.length));
    expect(lines.at(-1)).toBe('Last look before it goes out.');
    expect(lines.at(-2)).toBe('Nearly there. One more question.');
    expect(lines.join(' ')).not.toMatch(/hurry|last chance|only \d|vendors are/i);
  });
});

describe('voice', () => {
  beforeEach(() => rpc.mockReset());
  const answer = (map: Record<string, unknown>) => rpc.mockImplementation(async (fn: string) => {
    const next = map[fn];
    return next instanceof Error ? { data: null, error: { message: next.message } } : { data: Array.isArray(next) ? next.shift() : next, error: null };
  });
  const speak = () => voiceToWords(new Blob(['x']), 'audio/webm', async () => undefined);
  it('waits for the words', async () => {
    answer({ request_media_start: { id: 'm1', path: 'request/m1.webm' }, request_media_submit: { ok: true }, request_voice_words: [{ status: 'scanning' }, { status: 'clean', words: 'The tap leaks' }] });
    expect(await speak()).toEqual({ ok: true, data: 'The tap leaks' });
  });
  it('says plainly when the plan has no voice, or nothing was heard', async () => {
    answer({ request_media_start: new Error('voice_not_in_plan') });
    expect(await speak()).toMatchObject({ ok: false, error: expect.stringContaining('paid plan') });
    answer({ request_media_start: { id: 'm1', path: 'p' }, request_media_submit: { ok: true }, request_voice_words: { status: 'rejected', reason: 'not_heard' } });
    expect(await speak()).toMatchObject({ ok: false, error: expect.stringContaining('type it') });
  });
  it('adds words under what was typed, and records in a type the server takes', () => {
    expect(addWords('Second floor.', ' The tap leaks ')).toBe('Second floor.\nThe tap leaks');
    expect(addWords('a'.repeat(499), 'bcd')).toHaveLength(500);
    expect(recordingType((mime) => mime === 'audio/mp4')?.mime).toBe('audio/mp4');
    expect(recordingType(() => false)).toBeNull();
  });
});
