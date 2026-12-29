import { describe, expect, it, vi } from 'vitest';
import { CLUB_CODE_STORED_AS, clubJoinReply, detectClubJoinCode, type ClubJoinResult } from './club-join';
import { createMemoryStore } from './memory-store';
import { processWhatsAppWebhookJob, type WhatsAppInboundConfig } from './process-job';

const config = {
  replyMode: 'live', allowlist: [], phoneHashSecret: 'test-secret', inboundRatePerMinute: 30, siteUrl: 'https://askalert.test', mediaDownload: false, pilotCaptureOverride: false,
} as WhatsAppInboundConfig;
const payload = (id: string, body: string) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'waba-1', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { display_phone_number: '2348000000000', phone_number_id: 'pn-1' },
    contacts: [{ wa_id: '2348031112222', profile: { name: 'Tunde' } }],
    messages: [{ id, from: '2348031112222', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body } }],
  } }] }],
});

async function run(result: ClubJoinResult, over: Partial<WhatsAppInboundConfig> = {}) {
  const store = createMemoryStore();
  const kept: string[] = [];
  const queued: Record<string, unknown>[] = [];
  const logs: string[] = [];
  store.clubJoin = vi.fn(async () => result);
  store.clearWebhookPayloads = vi.fn(async () => {});
  store.recordRefusedContact = vi.fn(async () => {});
  store.log = (fields) => void logs.push(JSON.stringify(fields));
  const insert = store.insertInboundMessage.bind(store);
  store.insertInboundMessage = async (input) => { kept.push(String(input.body)); return insert(input); };
  const enqueue = store.enqueueOutbox.bind(store);
  store.enqueueOutbox = async (input) => { queued.push(input.payload); return enqueue(input); };
  await processWhatsAppWebhookJob({ config: { ...config, ...over }, payload: payload('wamid.1', 'JOIN IVY CLUB IC-7K3M9QAB'), eventIds: ['e1'], store });
  return { store, kept, queued, logs };
}

describe('joining the club by WhatsApp code', () => {
  it('reads the code in any case and spacing, and nothing else', () => {
    for (const text of ['JOIN IVY CLUB IC-7K3M9QAB', 'join ic 7k3m9qab', 'Hello, Join club: IC7K3M9QAB please']) expect(detectClubJoinCode(text)).toBe('7K3M9QAB');
    for (const text of ['JOIN the club', 'IC-7K3M9QAB', 'VERIFY AA-7K3M9Q', undefined]) expect(detectClubJoinCode(text)).toBeNull();
  });

  it('answers with a place for the link, keeps no code, and clears the stored webhook', async () => {
    const t = await run({ outcome: 'joined', side: 'export', link: true });
    expect(t.store.clubJoin).toHaveBeenCalledWith(expect.objectContaining({ code: '7K3M9QAB', senderPhoneE164: '+2348031112222' }));
    expect(t.kept).toEqual([CLUB_CODE_STORED_AS]);
    expect(t.queued).toHaveLength(1);
    expect(t.queued[0]).toMatchObject({ clubGroupLink: 'export', serviceWindowOnly: true });
    expect(String(t.queued[0]?.body)).toContain('[group link]');
    expect(JSON.stringify([t.kept, t.queued, t.logs])).not.toMatch(/7K3M9QAB|chat\.whatsapp\.com/);
    expect(t.store.clearWebhookPayloads).toHaveBeenCalledWith(['e1']);
  });

  it('a number that may not be answered can join, and gets no reply and no record', async () => {
    const t = await run({ outcome: 'joined', side: 'import', link: true }, { replyMode: 'allowlist' });
    expect(t.store.clubJoin).toHaveBeenCalledTimes(1);
    expect([t.kept, t.queued]).toEqual([[], []]);
  });

  it('says what went wrong in plain words', () => {
    expect(clubJoinReply({ outcome: 'not_found' })?.body).toBe('That code has expired or was already used. Open the club page to get a new one.');
    expect(clubJoinReply({ outcome: 'joined', side: 'import', link: false })).toEqual({ body: 'You have joined Ivy Club (Import). Your group link will arrive soon.' });
    expect(clubJoinReply({ outcome: 'already_processed' })).toBeNull();
  });
});
