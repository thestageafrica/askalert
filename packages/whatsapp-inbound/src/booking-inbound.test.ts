import { describe, expect, it } from 'vitest';
import { signBookingButton } from '@askalert/channels';
import {
  handleBookingButton,
  handleBookingText,
  handleQuoteButton,
  handleQuoteText,
  type BookingApplyInput,
  type BookingApplyResult,
  type BookingInboundDeps,
} from './booking-inbound';

const SECRET = 'test-secret-not-real';
const BUYER = '11111111-1111-4111-8111-111111111111';
const VENDOR = '22222222-2222-4222-8222-222222222222';
const BOOKING = '33333333-3333-4333-8333-333333333333';
const NOW = Date.parse('2026-12-10T10:00:00Z');

function makeDeps(result: BookingApplyResult | ((i: BookingApplyInput) => BookingApplyResult)) {
  const applied: BookingApplyInput[] = [];
  const pending = new Map<string, { kind: string; payload: Record<string, unknown> }>();
  const deps: BookingInboundDeps = {
    secret: SECRET,
    siteUrl: 'https://www.askalert.com',
    nowMs: () => NOW,
    apply: async (i) => {
      applied.push(i);
      return typeof result === 'function' ? result(i) : result;
    },
    getPending: async (id) => pending.get(id) ?? null,
    setPending: async (id, kind, payload) => void pending.set(id, { kind, payload }),
    clearPending: async (id) => void pending.delete(id),
  };
  return { deps, applied, pending };
}

const token = (userId: string, action: string, version = 7) =>
  signBookingButton(SECRET, userId, { bookingId: BOOKING, action, stateVersion: version, expiresAtMs: NOW + 3600_000 });

describe('a button tap', () => {
  it('applies a good token once with the booking, action and version it carries', async () => {
    const { deps, applied } = makeDeps({ status: 'ok' });
    const replies = await handleBookingButton(deps, { userId: BUYER, identityId: 'i1', replyId: await token(BUYER, 'confirm_job_done') });
    expect(applied).toHaveLength(1);
    expect(applied[0]).toMatchObject({ userId: BUYER, bookingId: BOOKING, action: 'confirm_job_done', stateVersion: 7 });
    expect(replies?.[0]).toMatchObject({ kind: 'text' });
  });

  it('answers "This offer has changed" with a link, and changes nothing, for a stale button', async () => {
    const { deps } = makeDeps({ status: 'stale' });
    const replies = await handleBookingButton(deps, { userId: BUYER, identityId: 'i1', replyId: await token(BUYER, 'accept_job_price') });
    expect(replies?.[0]).toMatchObject({ kind: 'text' });
    expect((replies?.[0] as { body: string }).body).toMatch(/This offer has changed.*https:\/\/www\.askalert\.com/);
  });

  it('answers the same for a repeated tap', async () => {
    const { deps } = makeDeps({ status: 'duplicate' });
    const r = await handleBookingButton(deps, { userId: BUYER, identityId: 'i1', replyId: await token(BUYER, 'accept_job_price') });
    expect((r?.[0] as { body: string }).body).toMatch(/This offer has changed/);
  });

  it('never calls the server for a forged, forwarded or expired button', async () => {
    const { deps, applied } = makeDeps({ status: 'ok' });
    const forwarded = await handleBookingButton(deps, { userId: VENDOR, identityId: 'i2', replyId: await token(BUYER, 'accept_job_price') });
    const forged = await handleBookingButton(deps, { userId: BUYER, identityId: 'i1', replyId: 'bk1.abc.def' });
    const expired = await handleBookingButton({ ...deps, nowMs: () => NOW + 8 * 24 * 3600_000 }, { userId: BUYER, identityId: 'i1', replyId: await token(BUYER, 'accept_job_price') });
    expect(applied).toHaveLength(0);
    for (const r of [forwarded, forged, expired]) expect((r?.[0] as { body: string }).body).toMatch(/This offer has changed/);
  });

  it('ignores ids that are not booking buttons', async () => {
    const { deps } = makeDeps({ status: 'ok' });
    expect(await handleBookingButton(deps, { userId: BUYER, identityId: 'i1', replyId: 'choose:abc' })).toBeNull();
  });

  it('the pay link message says where the refund rules are, with a link to the Terms', async () => {
    const { deps } = makeDeps({ status: 'payment', payment: { payment_id: 'pay-1', amount_minor: 4000000, label: 'Job balance' } });
    const replies = (await handleBookingButton(deps, { userId: BUYER, identityId: 'i1', replyId: await token(BUYER, 'accept_job_price') })) ?? [];
    const body = replies[0]?.kind === 'cta_url' ? replies[0].body : '';
    expect(body).toContain('The refund rules are on that page, above the Pay button.');
    expect(body).toContain(`${deps.siteUrl.replace(/\/$/, '')}/terms/`);
  });

  it('the pay link message gives the totals with the processing fee', async () => {
    const { deps } = makeDeps({ status: 'payment', payment: { payment_id: 'pay-1', amount_minor: 4000000, label: 'Job balance' } });
    deps.fees = async () => ({ localTotalMinor: 4087890, internationalTotalMinor: 4217630, refundLine: 'If you are refunded, the ₦878.90 payment processing fee is not returned.' });
    const replies = (await handleBookingButton(deps, { userId: BUYER, identityId: 'i1', replyId: await token(BUYER, 'accept_job_price') })) ?? [];
    const body = replies[0]?.kind === 'cta_url' ? replies[0].body : '';
    expect(body).toContain('With the payment processing fee, the total is ₦40,878.90 for a local payment or ₦42,176.30 with an international card. If you are refunded, the ₦878.90 payment processing fee is not returned.');
  });

  it('a payment becomes a pay link for that one payment, with the amount and no phone number', async () => {
    const { deps } = makeDeps({ status: 'payment', payment: { payment_id: 'pay-1', amount_minor: 4000000, label: 'Job balance' } });
    const replies = await handleBookingButton(deps, { userId: BUYER, identityId: 'i1', replyId: await token(BUYER, 'accept_job_price') });
    expect(replies?.[0]).toMatchObject({ kind: 'cta_url', url: 'https://www.askalert.com/checkout/?id=pay-1', displayText: 'Pay now' });
    expect((replies?.[0] as { body: string }).body).toMatch(/₦40,000/);
    expect(JSON.stringify(replies)).not.toMatch(/\+234/);
  });
});

describe('answering a question a button asked', () => {
  it('asks for the price, reads a complete answer and applies it once', async () => {
    const { deps, applied, pending } = makeDeps((i) => (i.input ? { status: 'ok' } : { status: 'needs_input', prompt: 'price' }));
    const first = await handleBookingButton(deps, { userId: VENDOR, identityId: 'v1', replyId: await token(VENDOR, 'send_job_price') });
    expect((first?.[0] as { body: string }).body).toMatch(/Reply with the price/);
    expect(pending.get('v1')?.kind).toBe('booking_input');

    const done = await handleBookingText(deps, { userId: VENDOR, identityId: 'v1', text: '₦45,000, materials included, no transport', wamid: 'wamid.1' });
    expect(done?.[0]).toMatchObject({ kind: 'text' });
    const last = applied.at(-1)!;
    expect(last.input).toMatchObject({ amount_minor: 4500000, includes_materials: true, includes_transport: false });
    expect(last.tokenHash).toMatch(/:in:wamid\.1$/);
    expect(pending.has('v1')).toBe(false);
  });

  it('asks exactly one clarifying question when materials were not mentioned', async () => {
    const { deps, applied } = makeDeps((i) => (i.input ? { status: 'ok' } : { status: 'needs_input', prompt: 'price' }));
    await handleBookingButton(deps, { userId: VENDOR, identityId: 'v1', replyId: await token(VENDOR, 'send_job_price') });
    const q = await handleBookingText(deps, { userId: VENDOR, identityId: 'v1', text: '45k', wamid: 'w1' });
    expect((q?.[0] as { body: string }).body).toMatch(/include materials/);
    expect(applied.filter((a) => a.input)).toHaveLength(0);
    const q2 = await handleBookingText(deps, { userId: VENDOR, identityId: 'v1', text: 'yes', wamid: 'w2' });
    expect((q2?.[0] as { body: string }).body).toMatch(/include transport/);
    await handleBookingText(deps, { userId: VENDOR, identityId: 'v1', text: 'no', wamid: 'w3' });
    expect(applied.at(-1)!.input).toMatchObject({ amount_minor: 4500000, includes_materials: true, includes_transport: false });
  });

  it('gives up politely after three unreadable answers', async () => {
    const { deps, pending } = makeDeps({ status: 'needs_input', prompt: 'price' });
    await handleBookingButton(deps, { userId: VENDOR, identityId: 'v1', replyId: await token(VENDOR, 'send_job_price') });
    await handleBookingText(deps, { userId: VENDOR, identityId: 'v1', text: 'hmm', wamid: 'a' });
    await handleBookingText(deps, { userId: VENDOR, identityId: 'v1', text: 'hmm', wamid: 'b' });
    const last = await handleBookingText(deps, { userId: VENDOR, identityId: 'v1', text: 'hmm', wamid: 'c' });
    expect((last?.[0] as { body: string }).body).toMatch(/finish in the app/);
    expect(pending.has('v1')).toBe(false);
  });

  it('free text with no open question is left alone (it goes to chat or the agent)', async () => {
    const { deps, applied } = makeDeps({ status: 'ok' });
    expect(await handleBookingText(deps, { userId: BUYER, identityId: 'i1', text: '₦30,000 please', wamid: 'x' })).toBeNull();
    expect(applied).toHaveLength(0);
  });

  it('an old open question expires and the text goes elsewhere', async () => {
    const { deps, applied } = makeDeps({ status: 'needs_input', prompt: 'price' });
    await handleBookingButton(deps, { userId: VENDOR, identityId: 'v1', replyId: await token(VENDOR, 'send_job_price') });
    const later = { ...deps, nowMs: () => NOW + 60 * 60 * 1000 };
    expect(await handleBookingText(later, { userId: VENDOR, identityId: 'v1', text: '₦45,000', wamid: 'x' })).toBeNull();
    expect(applied.filter((a) => a.input)).toHaveLength(0);
  });
});

describe('vendor quoting on WhatsApp', () => {
  const LEAD = '44444444-4444-4444-8444-444444444444';
  const both = { status: 'ok' as const, allow_fixed: true, allow_inspection: true, fee_min_minor: 300000, fee_max_minor: 1000000, fee_default_minor: 500000 };

  function quoteDeps(options: typeof both | { status: 'error'; code: string }, sendResult: { status: string; code?: string; min_minor?: number; max_minor?: number } = { status: 'ok' }) {
    const base = makeDeps({ status: 'ok' });
    const sent: Array<Record<string, unknown>> = [];
    base.deps.quote = {
      options: async () => options,
      send: async (i) => {
        sent.push(i as unknown as Record<string, unknown>);
        return sendResult;
      },
    };
    return { ...base, sent };
  }

  it('asks Send quote or Inspection offer by buttons when both are allowed', async () => {
    const { deps } = quoteDeps(both);
    const r = await handleQuoteButton(deps, { userId: VENDOR, identityId: 'v1', replyId: `lead:quote:${LEAD}` });
    expect(r?.[0]).toMatchObject({ kind: 'buttons' });
    const buttons = (r?.[0] as { buttons: { id: string; title: string }[] }).buttons;
    expect(buttons.map((b) => b.title)).toEqual(['Send quote', 'Inspection offer']);
    expect(buttons.every((b) => b.title.length <= 20)).toBe(true);
  });

  it('skips the choice when the service allows only one type', async () => {
    const { deps, pending } = quoteDeps({ ...both, allow_fixed: false });
    const r = await handleQuoteButton(deps, { userId: VENDOR, identityId: 'v1', replyId: `lead:quote:${LEAD}` });
    expect(r?.[0]).toMatchObject({ kind: 'text' });
    expect(pending.get('v1')?.payload).toMatchObject({ type: 'inspection', leadId: LEAD });
  });

  it('refuses a type the service does not allow', async () => {
    const { deps, pending } = quoteDeps({ ...both, allow_fixed: false });
    const r = await handleQuoteButton(deps, { userId: VENDOR, identityId: 'v1', replyId: `lead:qtype:fixed:${LEAD}` });
    expect((r?.[0] as { body: string }).body).toMatch(/not available/);
    expect(pending.size).toBe(0);
  });

  it('sends a fixed-price quote parsed from one message, with the breakdown the booking reads', async () => {
    const { deps, sent } = quoteDeps(both);
    await handleQuoteButton(deps, { userId: VENDOR, identityId: 'v1', replyId: `lead:qtype:fixed:${LEAD}` });
    const r = await handleQuoteText(deps, {
      userId: VENDOR, identityId: 'v1', wamid: 'w1',
      text: '₦45,000, materials included, transport included, can start tomorrow',
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'fixed', amountMinor: 4500000, leadId: LEAD, tokenHash: `quote:${LEAD}:w1` });
    expect(sent[0]!.breakdown).toMatchObject({ includesMaterials: true, includesTransport: true, earliestAvailability: 'tomorrow' });
    expect((r?.[0] as { body: string }).body).toMatch(/Quote sent/);
    // After sending: a link to add items and a note on the web composer (the lead page until the composer ships).
    expect(r?.[1]).toMatchObject({ kind: 'cta_url', displayText: 'Add items and a note' });
    expect((r?.[1] as { url: string }).url).toContain(`/vendor/leads/?lead=${LEAD}`);
  });

  it('asks one clarifying question when materials and transport are not said, then sends', async () => {
    const { deps, sent } = quoteDeps(both);
    await handleQuoteButton(deps, { userId: VENDOR, identityId: 'v1', replyId: `lead:qtype:fixed:${LEAD}` });
    const q = await handleQuoteText(deps, { userId: VENDOR, identityId: 'v1', wamid: 'w1', text: '45k' });
    expect(sent).toHaveLength(0);
    expect((q?.[0] as { body: string }).body).toMatch(/materials and transport/);
    await handleQuoteText(deps, { userId: VENDOR, identityId: 'v1', wamid: 'w2', text: 'both' });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.breakdown).toMatchObject({ includesMaterials: true, includesTransport: true });
  });

  it('keeps the question open when the inspection fee is out of range', async () => {
    const { deps, pending } = quoteDeps(both, { status: 'error', code: 'fee_out_of_range', min_minor: 300000, max_minor: 1000000 });
    await handleQuoteButton(deps, { userId: VENDOR, identityId: 'v1', replyId: `lead:qtype:inspection:${LEAD}` });
    const r = await handleQuoteText(deps, { userId: VENDOR, identityId: 'v1', wamid: 'w1', text: '₦50,000' });
    expect((r?.[0] as { body: string }).body).toMatch(/between ₦3,000 and ₦10,000/);
    expect(pending.has('v1')).toBe(true);
  });

  it('ignores free text when no quote question is open', async () => {
    const { deps, sent } = quoteDeps(both);
    const r = await handleQuoteText(deps, { userId: VENDOR, identityId: 'v1', wamid: 'w1', text: '₦45,000' });
    expect(r).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it('reminds once about text that is not an amount, then leaves the quote step', async () => {
    const { deps, sent, pending } = quoteDeps(both);
    await handleQuoteButton(deps, { userId: VENDOR, identityId: 'v1', replyId: `lead:qtype:fixed:${LEAD}` });
    const first = await handleQuoteText(deps, { userId: VENDOR, identityId: 'v1', wamid: 'a', text: 'hello there' });
    expect((first?.[0] as { body: string }).body).not.toMatch(/app/);
    expect(pending.has('v1')).toBe(true);
    const second = await handleQuoteText(deps, { userId: VENDOR, identityId: 'v1', wamid: 'b', text: 'hello again' });
    expect((second?.[0] as { body: string }).body).toMatch(/send your quote in the app/);
    expect(sent).toHaveLength(0);
    expect(pending.size).toBe(0);
  });

  it('cancel leaves the quote step and sends nothing', async () => {
    const { deps, sent, pending } = quoteDeps(both);
    await handleQuoteButton(deps, { userId: VENDOR, identityId: 'v1', replyId: `lead:qtype:fixed:${LEAD}` });
    const r = await handleQuoteText(deps, { userId: VENDOR, identityId: 'v1', wamid: 'a', text: '  Cancel ' });
    expect((r?.[0] as { body: string }).body).toMatch(/cancelled/i);
    expect(sent).toHaveLength(0);
    expect(pending.size).toBe(0);
  });

  it('the quote step expires after 10 minutes, and not before', async () => {
    const { deps, sent } = quoteDeps(both);
    await handleQuoteButton(deps, { userId: VENDOR, identityId: 'v1', replyId: `lead:qtype:fixed:${LEAD}` });
    const late = { ...deps, nowMs: () => NOW + 11 * 60 * 1000 };
    expect(await handleQuoteText(late, { userId: VENDOR, identityId: 'v1', wamid: 'a', text: '₦45,000, both, tomorrow' })).toBeNull();
    expect(sent).toHaveLength(0);
    await handleQuoteButton(deps, { userId: VENDOR, identityId: 'v1', replyId: `lead:qtype:fixed:${LEAD}` });
    const soon = { ...deps, nowMs: () => NOW + 9 * 60 * 1000 };
    await handleQuoteText(soon, { userId: VENDOR, identityId: 'v1', wamid: 'b', text: '₦45,000, materials included, transport included, tomorrow' });
    expect(sent).toHaveLength(1);
  });
});

describe('checking in with the arrival code', () => {
  const codeDeps = () =>
    makeDeps((i) => {
      if (!i.input) return { status: 'needs_input', prompt: 'visit_code' };
      return i.input.code === '4821' ? { status: 'checked_in' } : { status: 'wrong_code', tries_left: 4 };
    });

  it('asks for the code, keeps asking after a wrong one, then checks the vendor in', async () => {
    const { deps, applied, pending } = codeDeps();
    const first = await handleBookingButton(deps, { userId: VENDOR, identityId: 'v1', replyId: await token(VENDOR, 'vendor_arrive') });
    expect((first?.[0] as { body: string }).body).toMatch(/4-digit arrival code/);

    const wrong = await handleBookingText(deps, { userId: VENDOR, identityId: 'v1', text: '1111', wamid: 'w1' });
    expect((wrong?.[0] as { body: string }).body).toMatch(/does not match. 4 tries left/);
    expect(pending.has('v1')).toBe(true);

    const right = await handleBookingText(deps, { userId: VENDOR, identityId: 'v1', text: '4821', wamid: 'w2' });
    expect((right?.[0] as { body: string }).body).toMatch(/checked in/);
    expect(applied.at(-1)!.input).toMatchObject({ code: '4821' });
    expect(pending.has('v1')).toBe(false);
  });
});

describe('the inspection offer in steps: fee, day, time, note', () => {
  const LEAD = '44444444-4444-4444-8444-444444444444';
  const opts = { status: 'ok' as const, allow_fixed: true, allow_inspection: true, fee_min_minor: 500000, fee_max_minor: 1000000, fee_default_minor: 500000 };

  function setup() {
    const base = makeDeps({ status: 'ok' });
    const sent: Array<Record<string, unknown>> = [];
    base.deps.quote = { options: async () => opts, send: async (i) => (sent.push(i as unknown as Record<string, unknown>), { status: 'ok' }) };
    return { ...base, sent };
  }
  const tap = (deps: BookingInboundDeps, replyId: string) => handleQuoteButton(deps, { userId: VENDOR, identityId: 'v1', replyId });
  const say = (deps: BookingInboundDeps, text: string, wamid = 'w') => handleQuoteText(deps, { userId: VENDOR, identityId: 'v1', wamid, text });
  const rows = (r: Awaited<ReturnType<typeof tap>>) => (r?.[0] as { rows: { id: string; title: string }[] }).rows;

  it('walks fee, day, time and a typed note, and sends the visit time with the offer', async () => {
    const { deps, sent } = setup();
    await tap(deps, `lead:qtype:inspection:${LEAD}`);
    const day = await say(deps, '₦7,000');
    expect(day?.[0]).toMatchObject({ kind: 'list' });
    expect(rows(day)).toHaveLength(7);
    expect(rows(day)[0]!.title).toMatch(/^Today, /);
    const time = await tap(deps, rows(day)[1]!.id);
    expect(time?.[0]).toMatchObject({ kind: 'list' });
    const slot = rows(time).find((r) => r.title === '10:00 AM')!;
    const note = await tap(deps, slot.id);
    expect(note?.[0]).toMatchObject({ kind: 'buttons' });
    const done = await say(deps, 'Please clear the area under the sink');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'inspection', amountMinor: 700000 });
    // Tomorrow 10:00 Lagos is 09:00 UTC. NOW is 10 Dec, so the visit is 11 Dec 09:00Z.
    expect(sent[0]!.breakdown).toMatchObject({ visitAt: '2026-12-11T09:00:00.000Z', conditions: 'Please clear the area under the sink' });
    expect((done?.[0] as { body: string }).body).toMatch(/Inspection offer sent/);
    expect(done?.some((r) => r.kind === 'cta_url')).toBe(false);
  });

  it('skips the note with the Skip button', async () => {
    const { deps, sent } = setup();
    await tap(deps, `lead:qtype:inspection:${LEAD}`);
    const day = await say(deps, '₦5,000');
    const time = await tap(deps, rows(day)[2]!.id);
    await tap(deps, rows(time)[0]!.id);
    await tap(deps, `qnote:skip:${LEAD}`);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.breakdown).toMatchObject({ conditions: '' });
  });

  it('refuses a fee outside the limits and keeps asking for the fee', async () => {
    const { deps, sent, pending } = setup();
    await tap(deps, `lead:qtype:inspection:${LEAD}`);
    const r = await say(deps, '₦15,000');
    expect((r?.[0] as { body: string }).body).toMatch(/between ₦5,000 and ₦10,000/);
    expect(sent).toHaveLength(0);
    expect(pending.get('v1')?.payload).toMatchObject({ step: 'fee' });
  });

  it('lists no past time today: at 11:00 Lagos the 8, 9 and 10 AM slots are gone', async () => {
    const { deps } = setup();
    await tap(deps, `lead:qtype:inspection:${LEAD}`);
    const day = await say(deps, '₦6,000');
    const time = await tap(deps, rows(day)[0]!.id);
    const titles = rows(time).map((r) => r.title);
    expect(titles).not.toContain('8:00 AM');
    expect(titles).not.toContain('10:00 AM');
    expect(titles[0]).toBe('12:00 PM');
  });

  it('refuses a time that has passed by the time it is tapped', async () => {
    const { deps, sent, pending } = setup();
    await tap(deps, `lead:qtype:inspection:${LEAD}`);
    const day = await say(deps, '₦6,000');
    const time = await tap(deps, rows(day)[0]!.id);
    const slot = rows(time)[0]!.id;
    // The step is still open (the vendor took long over the list), but the slot's time has gone by.
    pending.get('v1')!.payload.expiresAtMs = NOW + 4 * 60 * 60 * 1000;
    const later = { ...deps, nowMs: () => NOW + 2 * 60 * 60 * 1000 };
    const r = await tap(later, slot);
    expect((r?.[0] as { body: string }).body).toMatch(/passed/);
    expect(sent).toHaveLength(0);
    expect(pending.get('v1')?.payload).toMatchObject({ step: 'time' });
  });

  it('takes a note with a phone number only with the number removed', async () => {
    const { deps, sent } = setup();
    await tap(deps, `lead:qtype:inspection:${LEAD}`);
    const day = await say(deps, '₦6,000');
    const time = await tap(deps, rows(day)[3]!.id);
    await tap(deps, rows(time)[0]!.id);
    const r = await say(deps, 'Call me on 08012345678 before you come');
    expect(JSON.stringify(sent[0]!.breakdown)).not.toMatch(/0801234/);
    expect((r?.[0] as { body: string }).body).toMatch(/removed contact details/);
  });

  it('a fixed quote is unchanged: one typed message, then the link to add items', async () => {
    const { deps, sent } = setup();
    await tap(deps, `lead:qtype:fixed:${LEAD}`);
    const r = await say(deps, '₦45,000, materials included, transport included');
    expect(sent[0]).toMatchObject({ type: 'fixed' });
    expect(r?.[1]).toMatchObject({ kind: 'cta_url' });
  });
});

describe('inspection fee limits on WhatsApp are the limits the web uses, area tier included', () => {
  const LEAD = '44444444-4444-4444-8444-444444444444';
  // What booking_wa_quote_options returns for a lead in a premium area: the tier range, not the service's 5,000 to 10,000.
  const tier = { status: 'ok' as const, allow_fixed: true, allow_inspection: true, fee_min_minor: 900000, fee_max_minor: 2000000, fee_default_minor: 900000 };
  const WEB_WORDS = 'The inspection fee must be between ₦9,000 and ₦20,000.';

  function setup(sendResult: { status: string; code?: string; min_minor?: number; max_minor?: number } = { status: 'ok' }) {
    const base = makeDeps({ status: 'ok' });
    base.deps.quote = { options: async () => tier, send: async () => sendResult };
    return base;
  }
  const tap = (deps: BookingInboundDeps, replyId: string) => handleQuoteButton(deps, { userId: VENDOR, identityId: 'v1', replyId });
  const say = (deps: BookingInboundDeps, text: string) => handleQuoteText(deps, { userId: VENDOR, identityId: 'v1', wamid: 'w', text });
  const body = (r: Awaited<ReturnType<typeof say>>) => (r?.[0] as { body: string }).body;

  it('the prompt shows the effective range for the lead', async () => {
    const { deps } = setup();
    const prompt = await tap(deps, `lead:qtype:inspection:${LEAD}`);
    expect(body(prompt)).toContain('between ₦9,000 and ₦20,000');
    expect(body(prompt)).not.toContain('₦5,000');
  });

  it('a fee inside the tier range (above the service range) is accepted', async () => {
    const { deps, pending } = setup();
    await tap(deps, `lead:qtype:inspection:${LEAD}`);
    const r = await say(deps, '₦15,000');
    expect(r?.[0]).toMatchObject({ kind: 'list' });
    expect(pending.get('v1')?.payload).toMatchObject({ step: 'day', feeMinor: 1500000 });
  });

  it('a fee above the tier range is refused in the words the web uses', async () => {
    const { deps, pending } = setup();
    await tap(deps, `lead:qtype:inspection:${LEAD}`);
    expect(body(await say(deps, '₦25,000'))).toBe(WEB_WORDS);
    expect(pending.get('v1')?.payload).toMatchObject({ step: 'fee' });
  });

  it('the server refusing the fee gives the same words', async () => {
    const { deps } = setup({ status: 'error', code: 'fee_out_of_range', min_minor: 900000, max_minor: 2000000 });
    await tap(deps, `lead:qtype:inspection:${LEAD}`);
    expect(body(await say(deps, '₦25,000'))).toBe(WEB_WORDS);
  });
});
