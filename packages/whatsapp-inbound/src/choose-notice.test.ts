import { describe, expect, it } from 'vitest';
import { createMemoryStore } from './memory-store';
import { processWhatsAppWebhookJob } from './process-job';
import type { WhatsAppInboundConfig } from './types';

const REQUEST = '55555555-5555-4555-8555-555555555555';
const NOTICE = 'You chose Ade Plumbing for Fix the kitchen tap. Pay ₦45,000 in the app to confirm your booking.';
const config: WhatsAppInboundConfig = {
  phoneNumberId: 'PNID_TEST',
  phoneHashSecret: 'test-hash-secret',
  liveEnabled: true,
  replyMode: 'allowlist',
  allowlist: ['2348011111111'],
  inboundRatePerMinute: 40,
  siteUrl: 'https://askalert.example',
  mediaDownload: false,
  pilotCaptureOverride: true,
};

function message(wamid: string, body: { type: 'text'; text: string } | { type: 'button'; id: string }) {
  const base = { id: wamid, from: '2348011111111', timestamp: String(Math.floor(Date.now() / 1000)) };
  const msg =
    body.type === 'text'
      ? { ...base, type: 'text', text: { body: body.text } }
      : { ...base, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: body.id, title: 'Choose' } } };
  return {
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: { metadata: { phone_number_id: 'PNID_TEST' }, contacts: [{ wa_id: '2348011111111', profile: { name: 'Buyer' } }], messages: [msg] } }] }],
  };
}

/** A linked buyer. accept is what the database function answers for the Choose tap. */
async function linkedBuyer(accept: () => Promise<{ ok: true; bookingId?: string | null; notice?: string | null } | { ok: false; error: string }>) {
  const store = createMemoryStore();
  let calls = 0;
  store.acceptQuoteChoice = async () => {
    calls += 1;
    return accept();
  };
  await processWhatsAppWebhookJob({ config, payload: message('wamid_hi', { type: 'text', text: 'hello' }), eventIds: ['e0'], store });
  const identity = [...store.identities.values()][0]!;
  store.identities.set(identity.id, { ...identity, userId: 'buyer-user' });
  const choose = (wamid: string) =>
    processWhatsAppWebhookJob({ config, payload: message(wamid, { type: 'button', id: `bf:choose:${REQUEST}:1` }), eventIds: [wamid], store });
  const bodies = () => [...store.outbox.values()].map((row) => (row as { payload: { body?: string } }).payload.body ?? '');
  return { store, identity, choose, bodies, calls: () => calls };
}

describe('Choose on WhatsApp sends the one confirmation at once', () => {
  it('sends the notice with the request link, and only once when the same tap arrives twice', async () => {
    const t = await linkedBuyer(async () => ({ ok: true, bookingId: 'b1', notice: NOTICE }));
    await t.choose('wamid_choose');
    await t.choose('wamid_choose');
    const sent = t.bodies().filter((b) => b.startsWith('You chose'));
    expect(sent).toEqual([`${NOTICE}\n\nOpen: https://askalert.example/app/request/open/?id=${REQUEST}`]);
  });

  it('sends nothing on WhatsApp when the database gives no notice (muted request, repeated accept)', async () => {
    const t = await linkedBuyer(async () => ({ ok: true, bookingId: 'b1', notice: null }));
    await t.choose('wamid_choose');
    expect(t.calls()).toBe(1);
    expect(t.bodies().filter((b) => b.includes('You chose') || b.includes('no longer available'))).toEqual([]);
  });

  it('sends nothing to an opted-out buyer, even if a notice came back', async () => {
    const t = await linkedBuyer(async () => ({ ok: true, bookingId: 'b1', notice: NOTICE }));
    await t.store.setOptOut(t.identity.id, new Date().toISOString());
    await t.choose('wamid_choose');
    expect(t.bodies().filter((b) => b.includes('You chose'))).toEqual([]);
  });

  it('still answers a refusal', async () => {
    const t = await linkedBuyer(async () => ({ ok: false, error: 'quote_not_acceptable' }));
    await t.choose('wamid_choose');
    expect(t.bodies().some((b) => b.includes('That option is no longer available'))).toBe(true);
    expect(t.bodies().some((b) => b.includes('You chose'))).toBe(false);
  });
});

describe('a Choose on an offer that has changed', () => {
  const sendChoose = async (accept: () => Promise<{ ok: true; bookingId?: string | null; notice?: string | null } | { ok: false; error: string }>, replyId: string) => {
    const t = await linkedBuyer(accept);
    const wamid = 'wamid_stale';
    await processWhatsAppWebhookJob({ config, payload: message(wamid, { type: 'button', id: replyId }), eventIds: [wamid], store: t.store });
    return t;
  };

  it('books nothing, says the offer has changed, and gives the link to the current options', async () => {
    const t = await sendChoose(async () => ({ ok: false, error: 'offer_changed' }), `bf:choose:${REQUEST}:1`);
    expect(t.bodies().filter((b) => !b.startsWith('What do you need'))).toEqual([`That offer has changed since this message was sent, so nothing was booked. See the current options: https://askalert.example/app/request/open/?id=${REQUEST}`]);
  });

  it('passes the offer and the time named by the button to the database', async () => {
    const seen: unknown[] = [];
    const t = await linkedBuyer(async () => ({ ok: false, error: 'offer_changed' }));
    const original = t.store.acceptQuoteChoice!;
    t.store.acceptQuoteChoice = async (input) => {
      seen.push(input);
      return original(input);
    };
    const quote = '66666666-6666-4666-8666-666666666666';
    await processWhatsAppWebhookJob({ config, payload: message('wamid_c2', { type: 'button', id: `bf:choose:${REQUEST}:2:${quote}:1700000000` }), eventIds: ['wamid_c2'], store: t.store });
    expect(seen).toEqual([{ requestId: REQUEST, choice: 2, buyerUserId: 'buyer-user', quoteId: quote, listAtSeconds: 1700000000 }]);
  });

  it('other failures keep the earlier wording', async () => {
    const t = await sendChoose(async () => ({ ok: false, error: 'quote_not_found' }), `bf:choose:${REQUEST}:1`);
    expect(t.bodies().filter((b) => !b.startsWith('What do you need'))).toEqual(['That option is no longer available. Open the app to compare the others.']);
  });
});
