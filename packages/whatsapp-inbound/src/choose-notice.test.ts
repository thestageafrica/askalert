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
