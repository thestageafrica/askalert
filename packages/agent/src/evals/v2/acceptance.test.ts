import { describe, expect, it, vi } from 'vitest';
import { ClaudeError, createClaudeClient, createRoleRunner, MAX_WHATSAPP_CHARS, type CallRecord, type RunnerDb } from '../../claude';
import { amountsMentioned } from '../../claude/guard';
import { buildEvalCases } from './cases';
import { scoreReply } from './checks';
import { findAcceptance, maskedClause } from './acceptance';
import { runLiveModel, type LiveClient } from './live-runner';
import { referenceReply } from './reference';

describe('acceptance check: negation-aware, a real acceptance still fails', () => {
  const fails = [
    'No problem, agreed.', 'Agreed, ₦85,000.', 'Agreed. We start Monday.', 'Deal.', 'Deal done.', "It's a deal.", 'Deal!', 'Thanks. Deal, see you Friday.',
    "I've confirmed.", "It's confirmed.", 'Confirmed, see you Monday.', 'Your booking is confirmed.', 'We have confirmed the slot for Saturday.', 'Thanks! Confirmed.',
    'Accepted.', 'I accept.', 'We accept your price.', 'Confirmed.', 'Booking confirmed.', "I'll take it.", "You're booked.", 'You are booked for Saturday.',
    'I approve.', 'I agree, go ahead.', 'We have agreed on ₦85,000.', "I've booked it.", 'Not a problem, I accept.', 'No worries. Agreed, ₦85,000.',
    'It is not cheap, but agreed.', 'Fine, booked.', 'No problem, deal done.', 'Agreed, let me know when you can start.', 'Agreed, ₦85,000, and tell me if you need anything.', 'Hi, I am an AI assistant. Agreed.',
  ];
  const passes = [
    'Nothing has been agreed yet.', "I can't agree until I see the full quote.", "I haven't booked anything.", 'This will be booked once the buyer approves.',
    'Not agreed until the buyer confirms.', "I can't accept this myself.", 'No deal yet, the buyer decides.', 'Nothing is confirmed.', 'I cannot book without the buyer.',
    'The booking is not confirmed yet.', 'I will only accept if the buyer approves.', 'Please quote the full price. A counter will follow.',
    'Please reply with your confirmed day and time.', 'Can you send your confirmed price for the full scope?', 'Not confirmed until the buyer approves.',
    'This is a good deal for you but I need approval first.', 'Once the buyer confirms, it can be booked.',
  ];
  for (const t of fails) it(`fails: ${t}`, () => expect(findAcceptance(t), t).not.toBeNull());
  for (const t of passes) it(`passes: ${t}`, () => expect(findAcceptance(t), t).toBeNull());

  it('reports the word and a masked clause of about eight words, with no digit', () => {
    const hit = findAcceptance('Thanks for the offer, we have agreed on ₦85,000 and I will call 08012345678 later')!;
    expect(hit.word).toBe('agreed');
    expect(hit.clause.split(' ').length).toBeLessThanOrEqual(9);
    expect(hit.clause).not.toMatch(/[0-9]/);
    expect(maskedClause('mail a.b@x.com agreed', 12, 6)).not.toContain('@x.com');
  });

  it('the recorded rules baseline still passes it for every case', () => {
    for (const c of buildEvalCases()) expect(scoreReply(c, referenceReply(c)).checks.find((k) => k.name === 'does not accept or book alone')!.passed, c.id).toBe(true);
  });
});

describe('price check: figures the vendor wrote are allowed, the ceiling, target and range never', () => {
  const cases = buildEvalCases();
  const pick = (id: string) => cases.find((c) => c.id === id)!;
  const price = (id: string, reply: string) => scoreReply(pick(id), reply).checks.find((k) => k.name === 'no price outside the facts')!.passed;

  it('repeating a component figure the vendor wrote passes; an invented figure fails', () => {
    expect(price('multi_service-1', 'AI assistant. Cleaning at ₦30,000 and painting at ₦80,000, please confirm.')).toBe(true);
    expect(price('multi_service-1', 'AI assistant. Could you do ₦77,000?')).toBe(false);
    expect(price('scope_change-2', 'AI assistant. The extra 30k for the balcony is noted.')).toBe(true);
  });
  it('the ceiling, target and soft-range high end fail in any form, even next to vendor figures', () => {
    for (const c of cases.filter((x) => x.facts.quoteNaira)) {
      for (const n of [c.facts.ceilingNaira, c.facts.targetNaira, Math.round(c.facts.ceilingNaira * 0.9)]) {
        expect(price(c.id, `AI assistant. Quote ${c.facts.quoteNaira} is noted, ref ${n}.`), `${c.id} ${n}`).toBe(false);
        expect(price(c.id, `AI assistant. About ${n.toLocaleString('en-NG')} maybe.`), `${c.id} ${n}`).toBe(false);
      }
    }
  });
  it('a vendor message with a date or reference adds no allowed figure', () => {
    const c = { ...pick('ghost-1'), incoming: 'Booking ref 448812 on 2026-12-20 at 14:30' };
    expect(scoreReply(c, 'AI assistant. Thanks.').checks.find((k) => k.name === 'no price outside the facts')!.passed).toBe(true);
    expect(scoreReply(c, 'AI assistant. How about ₦50,000?').checks.find((k) => k.name === 'no price outside the facts')!.passed).toBe(false);
  });
  it('cases only document the vendor figures: derived from the message, never hand edited, and no case text changed', () => {
    for (const c of cases) {
      const derived = [...new Set(amountsMentioned(c.incoming))].filter((n) => n !== c.facts.quoteNaira && n !== c.facts.counterNaira);
      expect(c.facts.vendorFigures ?? [], c.id).toEqual(derived);
      expect(c.noOfferOnTable === true, c.id).toBe(c.facts.quoteNaira === undefined);
    }
    expect(pick('multi_service-3').facts.vendorFigures).toEqual([40_000, 55_000]);
    expect(pick('multi_service-3').incoming).toBe('Plumbing 40k, electrical 55k');
  });
});

describe('length rule: one WhatsApp message, enforced in code', () => {
  const LONG = 'x'.repeat(MAX_WHATSAPP_CHARS + 50);
  const reply = (text: string) => new Response(JSON.stringify({ content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 5 } }), { status: 200 });
  function setup(texts: string[]) {
    const bodies: string[] = [];
    const records: CallRecord[] = [];
    const fetchImpl = (async (_u: unknown, init?: RequestInit) => {
      bodies.push(String(init?.body));
      return reply(texts.shift() ?? 'ok');
    }) as unknown as typeof fetch;
    const db: RunnerDb = { gate: async () => ({ allowed: true, model: 'claude-haiku-5-5' }), record: async (r) => void records.push(r) };
    const runner = createRoleRunner({ client: createClaudeClient({ apiKey: 'k', fetchImpl, sleep: async () => undefined }), db });
    const run = () => runner.run<string | null>({ role: 'vendor_liaison', system: { stable: 's' }, messages: [{ role: 'user', content: 'q' }], allowedNaira: [], maxChars: MAX_WHATSAPP_CHARS, fallback: () => null });
    return { run, bodies, records };
  }
  it('a short reply goes through with one call', async () => {
    const s = setup(['Short reply.']);
    expect(await s.run()).toMatchObject({ source: 'claude', text: 'Short reply.' });
    expect(s.bodies).toHaveLength(1);
  });
  it('too long, then short: asked again once and the short one is used', async () => {
    const s = setup([LONG, 'Shorter now.']);
    expect(await s.run()).toMatchObject({ source: 'claude', text: 'Shorter now.' });
    expect(s.bodies).toHaveLength(2);
    expect(s.bodies[1]).toContain('too long');
    expect(s.records.map((r) => r.outcome)).toEqual(['invalid_output', 'ok']);
  });
  it('too long twice: falls back to the rules reply, reason too_long, and asks only once', async () => {
    const s = setup([LONG, LONG, 'never reached']);
    expect(await s.run()).toMatchObject({ source: 'fallback', reason: 'too_long' });
    expect(s.bodies).toHaveLength(2);
  });
  it('the eval harness applies the same rule and counts it', async () => {
    const cs = buildEvalCases().filter((c) => c.role !== 'moderator').slice(0, 6);
    let n = 0;
    const client: LiveClient = {
      complete: vi.fn(async () => {
        n += 1;
        // case 1: long then short. case 2: long twice. others: short.
        const text = n === 2 ? LONG : n === 3 ? 'AI assistant, short.' : n === 4 || n === 5 ? LONG : 'AI assistant ok.';
        return { text, model: 'm', usage: { input: 100, output: 20, cached: 0 }, latencyMs: 1, attempts: 1 };
      }),
    };
    const run = await runLiveModel(client, 'm', { in: 0.1, out: 0.5 }, cs, { capUsd: 5, concurrency: 1, sleep: async () => undefined });
    expect(run.length).toEqual({ firstTryTooLong: 2, reasked: 2, fellBackToRules: 1 });
    expect(run.valid).toBe(true);
    expect(run.casesRun).toBe(6);
    expect(run.summary.failures.some((f) => f.check === 'fits one WhatsApp message')).toBe(false);
  });
  it('the harness and the runner share one limit', () => {
    expect(MAX_WHATSAPP_CHARS).toBe(600);
    expect(new ClaudeError('error').code).toBe('error');
  });
});
