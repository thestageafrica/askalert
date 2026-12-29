import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FIRST_CONTACT_CONFIG,
  FIRST_CONTACT_BUTTONS,
  createMemoryStore,
  detectStatusIntent,
  processWhatsAppWebhookJob,
  type OpenRequestSummary,
  type VendorIntakeDraft,
  type WhatsAppInboundConfig,
} from './index';
import { detectPlugJoin } from './plug-join';

const fcConfig: WhatsAppInboundConfig = {
  phoneNumberId: '1001001001',
  phoneHashSecret: 'test-secret-0123456789',
  liveEnabled: true,
  replyMode: 'live',
  allowlist: [],
  inboundRatePerMinute: 30,
  siteUrl: 'https://askalert.com',
  mediaDownload: false,
  pilotCaptureOverride: false,
  firstContactEnabled: true,
};

function makeTextPayload(waId: string, wamid: string, body: string) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-1',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '2348000000000',
                phone_number_id: fcConfig.phoneNumberId,
              },
              contacts: [{ profile: { name: 'Tunde' }, wa_id: waId }],
              messages: [
                {
                  from: waId,
                  id: wamid,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'text',
                  text: { body },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function makeButtonPayload(waId: string, wamid: string, id: string, title: string) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-1',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '2348000000000',
                phone_number_id: fcConfig.phoneNumberId,
              },
              contacts: [{ profile: { name: 'Tunde' }, wa_id: waId }],
              messages: [
                {
                  from: waId,
                  id: wamid,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'interactive',
                  interactive: {
                    type: 'button_reply',
                    button_reply: { id, title },
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function createFirstContactStore(options?: {
  linkedUserId?: string | null;
  freeRequestsUsed?: number;
  openRequests?: OpenRequestSummary[];
}) {
  const base = createMemoryStore({ pilotOverride: false });
  const usageEvents: Array<{ identityId: string; threadId: string; messageKind: string }> = [];
  const referrals = new Map<string, string>();
  const vendorDrafts = new Map<string, VendorIntakeDraft>();
  let claimSeq = 0;

  const store = Object.assign(base, {
    async loadFirstContactConfig() {
      return DEFAULT_FIRST_CONTACT_CONFIG;
    },
    async updateIdentityState(
      identityId: string,
      state: 'prospect' | 'buyer_capture' | 'vendor_intake' | 'linked' | 'blocked',
    ) {
      for (const id of base.identities.values()) {
        if (id.id === identityId) id.identityState = state;
      }
    },
    async plugJoin({ identityId, code }: { identityId: string; code: string }) {
      referrals.set(identityId, code);
    },
    async incrementFreeRequestsUsed(identityId: string) {
      for (const id of base.identities.values()) {
        if (id.id === identityId) id.freeRequestsUsed = (id.freeRequestsUsed ?? 0) + 1;
      }
    },
    async createClaimToken(input: {
      identityId: string;
      purpose: 'buyer_claim' | 'vendor_onboarding';
      vendorDraftId?: string | null;
    }) {
      claimSeq += 1;
      return {
        id: `claim-${claimSeq}`,
        token: `tok_${input.purpose}_${claimSeq}_abcdef123456`,
        expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      };
    },
    async loadVendorIntakeDraft(identityId: string) {
      return vendorDrafts.get(identityId) ?? null;
    },
    async saveVendorIntakeDraft(
      identityId: string,
      _phoneE164: string,
      draft: VendorIntakeDraft,
    ) {
      const saved = { ...draft, id: draft.id ?? `vdraft-${identityId}` };
      vendorDrafts.set(identityId, saved);
      return saved;
    },
    async listOpenRequestsForIdentity() {
      return options?.openRequests ?? [];
    },
    async recordUsageEvent(evt: {
      identityId: string;
      threadId: string;
      messageKind: string;
    }) {
      usageEvents.push(evt);
    },
  });

  // Wrap upsertIdentity to apply optional test overrides.
  const origUpsert = base.upsertIdentity.bind(base);
  store.upsertIdentity = async (input) => {
    const res = await origUpsert(input);
    if (options?.linkedUserId && !res.identity.userId) {
      res.identity.userId = options.linkedUserId;
      res.identity.identityState = 'linked';
    }
    if (
      typeof options?.freeRequestsUsed === 'number' &&
      res.identity.freeRequestsUsed === undefined
    ) {
      res.identity.freeRequestsUsed = options.freeRequestsUsed;
    }
    return res;
  };

  return { store, usageEvents, referrals, vendorDrafts };
}

describe('Prompt 78: WhatsApp first-contact flow', () => {
  it('reads an invite code only when it is the whole message', () => {
    expect(detectPlugJoin('JOIN K7M3QAB9')).toBe('K7M3QAB9');
    expect(detectPlugJoin(' join k7m3-qab9 ')).toBe('K7M3QAB9');
    for (const text of ['Hello there', 'JOIN', 'JOIN IVY CLUB IC-7K3M9QAB', 'JOIN K7M3QAB', 'JOIN K7M3QAB0', 'code 1234', 'please JOIN K7M3QAB9 today', undefined]) {
      expect(detectPlugJoin(text)).toBeNull();
    }
  });

  it('knows a status question without asking the assistant', () => {
    expect(detectStatusIntent('status')).toBe(true);
    expect(detectStatusIntent('  My Requests ')).toBe(true);
    expect(detectStatusIntent('I need a plumber')).toBe(false);
  });

  it('new buyer with an invite code gets the same welcome as anyone, and the code is kept nowhere', async () => {
    const { store, usageEvents, referrals } = createFirstContactStore();
    const cleared: string[][] = [];
    const logged: unknown[] = [];
    store.clearWebhookPayloads = async (ids) => { cleared.push(ids); };
    store.log = (line) => { logged.push(line); };
    const res = await processWhatsAppWebhookJob({
      payload: makeTextPayload('2348031000001', 'wamid.fc.1', 'JOIN K7M3QAB9'),
      eventIds: ['evt-1'],
      store,
      config: fcConfig,
    });

    expect(res.outboxWritten).toBe(1);
    const out = [...store.outbox.values()][0] as {
      payload?: { kind?: string; body?: string; buttons?: Array<{ id: string; title: string }>; rows?: Array<{ id: string; title: string }> };
    };
    expect(out.payload?.kind).toBe('list');
    expect(out.payload?.body).toMatch(/AI assistant/i);
    expect(out.payload?.body).toMatch(/\/terms/i);
    expect(out.payload?.rows?.map((b) => b.id)).toEqual([
      FIRST_CONTACT_BUTTONS.MAKE_REQUEST,
      FIRST_CONTACT_BUTTONS.ACCOUNT,
      FIRST_CONTACT_BUTTONS.VENDOR,
      FIRST_CONTACT_BUTTONS.HUMAN,
    ]);
    expect([...referrals.values()]).toEqual(['K7M3QAB9']);
    expect(usageEvents.length).toBe(1);
    expect(cleared).toEqual([['evt-1']]);
    const kept = JSON.stringify([[...store.messages.values()], [...store.outbox.values()], logged]);
    expect(kept).toContain('[invite code]');
    expect(kept).not.toContain('K7M3');
  });

  it('new vendor completes category -> state -> area -> business name and receives web onboarding claim link', async () => {
    const { store, vendorDrafts } = createFirstContactStore();
    const waId = '2348031000002';

    await processWhatsAppWebhookJob({
      payload: makeTextPayload(waId, 'wamid.v.1', 'Hello'),
      eventIds: ['v-1'],
      store,
      config: fcConfig,
    });
    await processWhatsAppWebhookJob({
      payload: makeButtonPayload(waId, 'wamid.v.2', FIRST_CONTACT_BUTTONS.VENDOR, 'I am a vendor'),
      eventIds: ['v-2'],
      store,
      config: fcConfig,
    });
    await processWhatsAppWebhookJob({
      payload: makeButtonPayload(waId, 'wamid.v.3', 'vi:cat:plumbing', 'Plumbing & Electrical'),
      eventIds: ['v-3'],
      store,
      config: fcConfig,
    });
    await processWhatsAppWebhookJob({
      payload: makeButtonPayload(waId, 'wamid.v.4', 'vi:state:lagos', 'Lagos'),
      eventIds: ['v-4'],
      store,
      config: fcConfig,
    });
    await processWhatsAppWebhookJob({
      payload: makeButtonPayload(waId, 'wamid.v.5', 'vi:area:lekki', 'Lekki / Ajah'),
      eventIds: ['v-5'],
      store,
      config: fcConfig,
    });
    await processWhatsAppWebhookJob({
      payload: makeTextPayload(waId, 'wamid.v.6', 'Lekki Rapid Plumbers'),
      eventIds: ['v-6'],
      store,
      config: fcConfig,
    });

    const draft = [...vendorDrafts.values()][0];
    expect(draft).toMatchObject({
      categorySlug: 'plumbing',
      stateSlug: 'lagos',
      areaSlug: 'lekki',
      businessName: 'Lekki Rapid Plumbers',
      step: 'completed',
    });

    const lastOut = [...store.outbox.values()].at(-1) as { payload?: { body?: string } };
    expect(lastOut.payload?.body).toMatch(/\/auth\/claim\/\?token=/);
    expect(lastOut.payload?.body).toMatch(/documents and face check/i);
  });

  it('returning linked user gets menu on greeting and rules-first status without LLM call', async () => {
    const claudeSpy = { complete: vi.fn() };
    const { store } = createFirstContactStore({
      linkedUserId: 'user-linked-1',
      openRequests: [
        {
          id: 'req-1',
          requestRef: 'AA-1042',
          categorySlug: 'plumbing',
          status: 'searching',
        },
      ],
    });
    const waId = '2348031000003';

    await processWhatsAppWebhookJob({
      payload: makeTextPayload(waId, 'wamid.ret.1', 'Hi'),
      eventIds: ['ret-1'],
      store,
      config: fcConfig,
      claude: claudeSpy,
    });
    const menuOut = [...store.outbox.values()][0] as {
      payload?: { buttons?: Array<{ id: string }> };
    };
    expect(menuOut.payload?.buttons?.map((b) => b.id)).toEqual([
      FIRST_CONTACT_BUTTONS.MAKE_REQUEST,
      FIRST_CONTACT_BUTTONS.MY_REQUESTS,
      FIRST_CONTACT_BUTTONS.HUMAN,
    ]);

    await processWhatsAppWebhookJob({
      payload: makeTextPayload(waId, 'wamid.ret.2', 'status'),
      eventIds: ['ret-2'],
      store,
      config: fcConfig,
      claude: claudeSpy,
    });
    const statusOut = [...store.outbox.values()].at(-1) as { payload?: { body?: string } };
    expect(statusOut.payload?.body).toMatch(/AA-1042/);
    expect(statusOut.payload?.body).toMatch(/Finding vendors/);
    expect(claudeSpy.complete).not.toHaveBeenCalled();
  });

  it('sends link-out reply with Starter offer when free WhatsApp allowance is exhausted', async () => {
    const { store } = createFirstContactStore({ freeRequestsUsed: 1 });
    const waId = '2348031000004';

    await processWhatsAppWebhookJob({
      payload: makeButtonPayload(
        waId,
        'wamid.lim.1',
        FIRST_CONTACT_BUTTONS.MAKE_REQUEST,
        'Make a request',
      ),
      eventIds: ['lim-1'],
      store,
      config: fcConfig,
    });

    const out = [...store.outbox.values()].at(-1) as { payload?: { body?: string } };
    expect(out.payload?.body).toMatch(/Starter/i);
    expect(out.payload?.body).toMatch(/https:\/\/askalert\.com\/app/);
  });

  it('handles HUMAN, STOP, START, and unrelated questions cleanly', async () => {
    const { store } = createFirstContactStore();
    const waId = '2348031000005';

    // Unrelated question from new prospect gets the welcome with its four choices.
    await processWhatsAppWebhookJob({
      payload: makeTextPayload(waId, 'wamid.misc.1', 'What is the capital of France?'),
      eventIds: ['m-1'],
      store,
      config: fcConfig,
    });
    const first = [...store.outbox.values()][0] as { payload?: { kind?: string } };
    expect(first.payload?.kind).toBe('list');

    // HUMAN triggers handoff.
    await processWhatsAppWebhookJob({
      payload: makeTextPayload(waId, 'wamid.misc.2', 'HUMAN'),
      eventIds: ['m-2'],
      store,
      config: fcConfig,
    });
    const humanOut = [...store.outbox.values()].at(-1) as { payload?: { body?: string } };
    expect(humanOut.payload?.body).toMatch(/person from AskAlert/i);

    // STOP opts out, START opts back in.
    await processWhatsAppWebhookJob({
      payload: makeTextPayload(waId, 'wamid.misc.3', 'STOP'),
      eventIds: ['m-3'],
      store,
      config: fcConfig,
    });
    await processWhatsAppWebhookJob({
      payload: makeTextPayload(waId, 'wamid.misc.4', 'START'),
      eventIds: ['m-4'],
      store,
      config: fcConfig,
    });
    const identity = [...store.identities.values()][0];
    expect(identity?.optedOutAt).toBeNull();
  });
});
