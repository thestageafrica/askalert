import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hmacHex } from './crypto';
import { DedupeStore } from './dedupe';
import type { EdgeWebhookEnv } from './env';
import {
  paystackChargeSuccessPayload,
  whatsappFailedStatusPayload,
  whatsappMessagePayload,
  whatsappStatusOnlyPayload,
} from './fixtures';
import { handleRequest, workerLimits } from './index';
import { filterWhatsAppPayload } from './whatsapp';
import { MAX_PAYMENT_BYTES, MAX_WHATSAPP_BYTES } from '../../../supabase/functions/_shared/webhook-guard';

const env: EdgeWebhookEnv = {
  WHATSAPP_VERIFY_TOKEN: 'verify-token-test',
  WHATSAPP_APP_SECRET: 'whatsapp-app-secret',
  PAYSTACK_SECRET: 'paystack-secret',
  FLW_SECRET_HASH: 'flutterwave-secret-hash',
  WEBHOOK_SHARED_SECRET: 'shared-secret',
  SUPABASE_FUNCTION_URL: 'https://example.functions.supabase.co/webhooks',
  SERVICE_NAME: 'askalert-edge-webhooks-test',
};

describe('WhatsApp filter', () => {
  it('drops status-only sent/delivered/read payloads', () => {
    const dedupe = new DedupeStore();
    const filtered = filterWhatsAppPayload(whatsappStatusOnlyPayload, dedupe);
    expect(filtered.keptMessages).toBe(0);
    expect(filtered.keptFailedStatuses).toBe(0);
    expect(filtered.droppedStatuses).toBe(3);
    expect(filtered.events).toHaveLength(0);
  });

  it('keeps incoming messages', () => {
    const dedupe = new DedupeStore();
    const filtered = filterWhatsAppPayload(whatsappMessagePayload, dedupe);
    expect(filtered.keptMessages).toBe(1);
    expect(filtered.events[0]?.id).toBe('wamid.MESSAGE_1');
  });

  it('keeps failed statuses', () => {
    const dedupe = new DedupeStore();
    const filtered = filterWhatsAppPayload(whatsappFailedStatusPayload, dedupe);
    expect(filtered.keptFailedStatuses).toBe(1);
    expect(filtered.droppedStatuses).toBe(0);
  });

  it('deduplicates by message id', () => {
    const dedupe = new DedupeStore();
    const first = filterWhatsAppPayload(whatsappMessagePayload, dedupe);
    const second = filterWhatsAppPayload(whatsappMessagePayload, dedupe);
    expect(first.keptMessages).toBe(1);
    expect(second.keptMessages).toBe(0);
    expect(second.duplicates).toBe(1);
  });
});

describe('handleRequest', () => {
  let dedupe: DedupeStore;
  let forwarded: Array<{ url: string; init?: RequestInit }>;

  beforeEach(() => {
    dedupe = new DedupeStore();
    forwarded = [];
  });

  const fetchImpl: typeof fetch = vi.fn(async (input, init) => {
    // A report to the security log is not the message going through.
    if (!String(init?.body).startsWith('{"source":"security"')) forwarded.push({ url: String(input), init });
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;

  it('answers Meta verification challenge', async () => {
    const url =
      'https://hooks.example/whatsapp?hub.mode=subscribe&hub.verify_token=verify-token-test&hub.challenge=12345';
    const response = await handleRequest(new Request(url, { method: 'GET' }), env, {
      dedupe,
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('12345');
  });

  it('rejects WhatsApp posts with an invalid signature', async () => {
    const body = JSON.stringify(whatsappMessagePayload);
    const response = await handleRequest(
      new Request('https://hooks.example/whatsapp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=deadbeef' },
        body,
      }),
      env,
      { dedupe, fetchImpl },
    );
    expect(response.status).toBe(401);
    expect(forwarded).toHaveLength(0);
  });

  it('forwards a valid WhatsApp message payload', async () => {
    const body = JSON.stringify(whatsappMessagePayload);
    const digest = await hmacHex('SHA-256', env.WHATSAPP_APP_SECRET, body);
    const response = await handleRequest(
      new Request('https://hooks.example/whatsapp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${digest}` },
        body,
      }),
      env,
      { dedupe, fetchImpl },
    );
    expect(response.status).toBe(200);
    const json = (await response.json()) as { forwarded: number };
    expect(json.forwarded).toBe(1);
    expect(forwarded).toHaveLength(1);
    expect(forwarded[0]?.url).toBe(env.SUPABASE_FUNCTION_URL);
  });

  it('returns 200 and does not forward status-only payloads', async () => {
    const body = JSON.stringify(whatsappStatusOnlyPayload);
    const digest = await hmacHex('SHA-256', env.WHATSAPP_APP_SECRET, body);
    const response = await handleRequest(
      new Request('https://hooks.example/whatsapp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${digest}` },
        body,
      }),
      env,
      { dedupe, fetchImpl },
    );
    expect(response.status).toBe(200);
    const json = (await response.json()) as { forwarded: number };
    expect(json.forwarded).toBe(0);
    expect(forwarded).toHaveLength(0);
  });

  it('does not forward duplicate WhatsApp messages', async () => {
    const body = JSON.stringify(whatsappMessagePayload);
    const digest = await hmacHex('SHA-256', env.WHATSAPP_APP_SECRET, body);
    const headers = { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${digest}` };

    const first = await handleRequest(
      new Request('https://hooks.example/whatsapp', { method: 'POST', headers, body }),
      env,
      { dedupe, fetchImpl },
    );
    const second = await handleRequest(
      new Request('https://hooks.example/whatsapp', { method: 'POST', headers, body }),
      env,
      { dedupe, fetchImpl },
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(((await second.json()) as { forwarded: number }).forwarded).toBe(0);
    expect(forwarded).toHaveLength(1);
  });

  it('rejects Paystack posts with an invalid signature', async () => {
    const body = JSON.stringify(paystackChargeSuccessPayload);
    const response = await handleRequest(
      new Request('https://hooks.example/paystack', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-paystack-signature': 'nope' },
        body,
      }),
      env,
      { dedupe, fetchImpl },
    );
    expect(response.status).toBe(401);
    expect(forwarded).toHaveLength(0);
  });

  it('forwards a valid Paystack event', async () => {
    const body = JSON.stringify(paystackChargeSuccessPayload);
    const digest = await hmacHex('SHA-512', env.PAYSTACK_SECRET, body);
    const response = await handleRequest(
      new Request('https://hooks.example/paystack', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-paystack-signature': digest },
        body,
      }),
      env,
      { dedupe, fetchImpl },
    );
    expect(response.status).toBe(200);
    expect(forwarded).toHaveLength(1);
  });

  it('rejects Flutterwave posts with an invalid verif-hash', async () => {
    const body = JSON.stringify({
      event: 'charge.completed',
      data: { id: 1, status: 'successful', tx_ref: 'tx' },
    });
    const response = await handleRequest(
      new Request('https://hooks.example/flutterwave', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'verif-hash': 'nope' },
        body,
      }),
      env,
      { dedupe, fetchImpl },
    );
    expect(response.status).toBe(401);
    expect(forwarded).toHaveLength(0);
  });

  it('forwards a valid Flutterwave charge.completed event', async () => {
    const body = JSON.stringify({
      event: 'charge.completed',
      data: { id: 1, status: 'successful', tx_ref: 'tx' },
    });
    const response = await handleRequest(
      new Request('https://hooks.example/flutterwave', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'verif-hash': env.FLW_SECRET_HASH },
        body,
      }),
      env,
      { dedupe, fetchImpl },
    );
    expect(response.status).toBe(200);
    expect(forwarded).toHaveLength(1);
  });

  it('answers 502 when the event did not get through, and lets the retry through', async () => {
    const down = (async () => new Response('down', { status: 500 })) as typeof fetch;
    const flw = JSON.stringify({ event: 'charge.completed', data: { id: 2, status: 'successful', tx_ref: 'tx' } });
    const payment = await handleRequest(
      new Request('https://hooks.example/flutterwave', { method: 'POST', headers: { 'content-type': 'application/json', 'verif-hash': env.FLW_SECRET_HASH }, body: flw }),
      env,
      { dedupe, fetchImpl: down },
    );
    expect(payment.status).toBe(502);

    const body = JSON.stringify(whatsappMessagePayload);
    const headers = { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${await hmacHex('SHA-256', env.WHATSAPP_APP_SECRET, body)}` };
    const first = await handleRequest(new Request('https://hooks.example/whatsapp', { method: 'POST', headers, body }), env, {
      dedupe,
      fetchImpl: down,
    });
    const retry = await handleRequest(new Request('https://hooks.example/whatsapp', { method: 'POST', headers, body }), env, {
      dedupe,
      fetchImpl,
    });
    expect(first.status).toBe(502);
    expect(retry.status).toBe(200);
    expect(forwarded).toHaveLength(1);
  });
});

describe('webhook hardening', () => {
  let forwarded: Array<{ body: string }>;
  const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
    // A report to the security log is not the message going through.
    if (!String(init?.body).startsWith('{"source":"security"')) forwarded.push({ body: String(init?.body) });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  beforeEach(() => {
    forwarded = [];
  });

  const flw = (body: string, headers: Record<string, string> = {}, limits = workerLimits()) =>
    handleRequest(
      new Request('https://hooks.example/flutterwave', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'verif-hash': env.FLW_SECRET_HASH, ...headers },
        body,
      }),
      env,
      { fetchImpl, limits },
    );

  it('refuses an oversized body and a wrong content type before anything is forwarded', async () => {
    expect((await flw(JSON.stringify({ event: 'charge.completed', pad: 'x'.repeat(MAX_PAYMENT_BYTES) }))).status).toBe(413);
    expect((await flw('{}', { 'content-type': 'text/plain' })).status).toBe(415);
    const big = 'x'.repeat(MAX_WHATSAPP_BYTES + 1);
    const meta = await handleRequest(
      new Request('https://hooks.example/whatsapp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: big }),
      env,
      { fetchImpl, limits: workerLimits() },
    );
    expect(meta.status).toBe(413);
    expect(forwarded).toHaveLength(0);
  });

  it('tells the security log about a wrong signature, with the address and never the message', async () => {
    const sent: { url: string; body: string }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => { sent.push({ url, body: String(init.body) }); return new Response('{}'); }) as unknown as typeof fetch;
    const late: Promise<unknown>[] = [];
    const call = (later?: (work: Promise<unknown>) => void) => handleRequest(new Request('https://hooks.test/flutterwave', { method: 'POST', headers: { 'content-type': 'application/json', 'verif-hash': 'wrong', 'cf-connecting-ip': '102.89.0.9' }, body: '{"secret":"text"}' }), env, { fetchImpl, limits: workerLimits(), later });
    expect((await call()).status).toBe(401);
    expect(sent).toEqual([{ url: env.SUPABASE_FUNCTION_URL, body: JSON.stringify({ source: 'security', from: 'flutterwave', ip: '102.89.0.9' }) }]);
    expect((await call((work) => late.push(work))).status).toBe(401);
    expect(late).toHaveLength(1);
  });

  it('cuts off an address that keeps sending bad signatures', async () => {
    const limits = workerLimits();
    for (let i = 0; i < 20; i += 1) expect((await flw('{}', { 'verif-hash': 'wrong' }, limits)).status).toBe(401);
    expect((await flw('{}', { 'verif-hash': 'wrong' }, limits)).status).toBe(429);
    expect(forwarded).toHaveLength(0);
  });

  it('sends a refund message that has no event name on to the refund check', async () => {
    const response = await flw(JSON.stringify({ id: 75923, AmountRefunded: 100, status: 'completed', FlwRef: 'x' }));
    expect(response.status).toBe(200);
    expect(forwarded).toHaveLength(1);
    expect((JSON.parse(forwarded[0]!.body) as { event: string }).event).toBe('refund.unnamed');
  });

  it('still drops a nameless message that is not a refund', async () => {
    expect((await flw(JSON.stringify({ id: 1, status: 'successful', tx_ref: 'tx' }))).status).toBe(200);
    expect(forwarded).toHaveLength(0);
  });

  it('never writes a payload to the log', async () => {
    const lines: string[] = [];
    const spies = (['log', 'error'] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a) => void lines.push(a.join(' '))));
    await flw(JSON.stringify({ event: 'charge.completed Ada ada@example.test', data: { id: 3, customer: 'Ada Obi' } }));
    await flw(JSON.stringify({ event: 'charge.completed', data: { id: 4, customer: 'Ada Obi' } }));
    spies.forEach((spy) => spy.mockRestore());
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain('Ada Obi');
    expect(lines.join('\n')).not.toContain('@');
  });
});
