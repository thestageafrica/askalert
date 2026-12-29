import { isUsernameAccountKey, usernameAccountKey } from '@askalert/core';
import { describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from './memory-store';
import { parseWhatsAppWebhook } from './parse';
import { processWhatsAppWebhookJob } from './process-job';
import type { WhatsAppInboundConfig } from './types';
import { allowlistKeys, hashWhatsAppUserId, openWhatsAppUserId, sealWhatsAppUserId } from './user-id';

// Made-up sample payloads, shaped as Meta's page "Business-scoped user IDs" describes. Not real accounts.
const USER_ID = 'NG.13491208655302741918';
const NUMBER = '2348031112222';
const payload = (sender: { number?: string; userId?: string }, message: Record<string, unknown> = { type: 'text', text: { body: 'hi' } }) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'waba-1', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { display_phone_number: '2348000000000', phone_number_id: 'pn-1' },
    contacts: [{ ...(sender.number ? { wa_id: sender.number } : {}), ...(sender.userId ? { user_id: sender.userId } : {}), profile: { name: 'Tunde', username: 'tunde.sample' } }],
    messages: [{ id: 'wamid.1', ...(sender.number ? { from: sender.number } : {}), ...(sender.userId ? { from_user_id: sender.userId } : {}), timestamp: '1798500000', ...message }],
  } }] }],
});
const events = (body: unknown) => {
  const parsed = parseWhatsAppWebhook(body, 'pn-1');
  return parsed.ok ? parsed.inbound : [];
};
const config = {
  phoneNumberId: 'pn-1', replyMode: 'live', allowlist: [], phoneHashSecret: 'test-secret', liveEnabled: true, inboundRatePerMinute: 30,
  siteUrl: 'https://askalert.test', mediaDownload: false, pilotCaptureOverride: false,
} as WhatsAppInboundConfig;

async function run(sender: { number?: string; userId?: string }, over: Partial<WhatsAppInboundConfig> = {}) {
  const store = createMemoryStore();
  const upsert = vi.spyOn(store, 'upsertIdentity');
  const refused = vi.fn(async () => undefined);
  store.recordRefusedContact = refused;
  const logs: string[] = [];
  store.log = (fields) => void logs.push(JSON.stringify(fields));
  await processWhatsAppWebhookJob({ config: { ...config, ...over }, payload: payload(sender), eventIds: ['e1'], store });
  return { upsert, refused, logs };
}

describe('reading the sender', () => {
  it('takes a number, a user ID, or both, and never the username', () => {
    expect(events(payload({ number: NUMBER }))[0]).toMatchObject({ waId: NUMBER, profileName: 'Tunde' });
    expect(events(payload({ number: NUMBER }))[0]).not.toHaveProperty('userId');
    expect(events(payload({ userId: USER_ID }))[0]).toMatchObject({ waId: '', userId: USER_ID, profileName: 'Tunde' });
    expect(events(payload({ number: NUMBER, userId: USER_ID }))[0]).toMatchObject({ waId: NUMBER, userId: USER_ID });
    expect(JSON.stringify(events(payload({ number: NUMBER, userId: USER_ID })))).not.toContain('tunde.sample');
  });
  it('skips a number-change notice and a message with no sender', () => {
    expect(events(payload({ number: NUMBER }, { type: 'system', system: { type: 'user_changed_user_id' } }))).toEqual([]);
    expect(events(payload({}))).toEqual([]);
  });
});

describe('who the sender is', () => {
  it('has a hash for each thing known, and a key that is not a phone number when there is no number', async () => {
    const hash = await hashWhatsAppUserId(USER_ID, config.phoneHashSecret);
    const hidden = (await run({ userId: USER_ID })).upsert.mock.calls[0]![0];
    expect(hidden).toMatchObject({ phoneE164: usernameAccountKey(hash), phoneHash: null, userIdHash: hash });
    expect(isUsernameAccountKey(hidden.phoneE164)).toBe(true);
    expect(hidden.phoneE164).toMatch(/^\+999\d{12}$/);
    expect(JSON.stringify(hidden)).not.toContain(USER_ID.slice(3));
    expect((await run({ number: NUMBER, userId: USER_ID })).upsert.mock.calls[0]![0]).toMatchObject({ phoneE164: `+${NUMBER}`, userIdHash: hash });
    expect((await run({ number: NUMBER })).upsert.mock.calls[0]![0]).toMatchObject({ phoneE164: `+${NUMBER}`, userIdHash: null, userIdSealed: null });
  });
  it('is on the pilot list by number or by ID, and otherwise leaves nothing', async () => {
    const allowlist = await allowlistKeys([`+${NUMBER}`, USER_ID], config.phoneHashSecret);
    for (const sender of [{ number: NUMBER }, { userId: USER_ID }, { number: '2348090000000', userId: USER_ID }]) {
      expect((await run(sender, { replyMode: 'allowlist', allowlist })).upsert).toHaveBeenCalledOnce();
    }
    const other = await run({ userId: 'NG.99999999999999999999' }, { replyMode: 'allowlist', allowlist });
    expect(other.upsert).not.toHaveBeenCalled();
    expect(other.refused).toHaveBeenCalledOnce();
    expect(other.logs.join()).not.toContain('99999999999999999999');
  });
});

describe('the sealed ID', () => {
  it('opens only with the same secret, and is different each time', async () => {
    const sealed = await sealWhatsAppUserId(USER_ID, 'one');
    expect(sealed).not.toContain(USER_ID.slice(3));
    expect(await sealWhatsAppUserId(USER_ID, 'one')).not.toBe(sealed);
    expect(await openWhatsAppUserId(sealed, 'one')).toBe(USER_ID);
    expect(await openWhatsAppUserId(sealed, 'two')).toBeNull();
    expect(await openWhatsAppUserId('nonsense', 'one')).toBeNull();
  });
});
