import { maskContactDetails, restoreKeptPhones, type RelayPhonePass } from '../mask-contact';
import { estimateCost, isUsernameAccountKey, type UserPlanState } from '@askalert/core';
import { buildFromOutboxPayload } from './builders';
import { mapWhatsAppError } from './errors';
import { postWhatsAppGraph, type GraphClientOptions } from './http';
import {
  decideSendGate,
  type SendGateConfig,
  type SendGateIdentity,
} from './send-gate';

export type OutboxRowClaim = {
  id: string;
  identityId: string;
  threadId: string | null;
  messageId: string | null;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  status: string;
  phoneE164: string;
  userIdKey?: string | null;
  /** The raw WhatsApp user ID, only for an account with no known number and only while sending to those is on. Never logged. */
  userId?: string | null;
  optedOutAt: string | null;
  blocked: boolean;
  unreachable: boolean;
  lastInboundAt: string | null;
};

export type OutboxStore = {
  claimBatch: (limit: number, leaseSeconds: number, workerId: string) => Promise<OutboxRowClaim[]>;
  markStatus: (
    id: string,
    status: 'sent' | 'failed' | 'skipped' | 'shadow' | 'queued',
    patch?: {
      errorCode?: string;
      providerWamid?: string;
      releaseLease?: boolean;
    },
  ) => Promise<void>;
  markIdentityUnreachable: (identityId: string) => Promise<void>;
  insertOutboundMessage?: (input: {
    threadId: string;
    wamid: string;
    body: string;
    messageId?: string | null;
  }) => Promise<void>;
  recordUsage?: (input: {
    identityId: string;
    kind: 'wa_service';
    costMinor: number;
    isTemplate: boolean;
  }) => Promise<void>;
  loadPlanState?: (identityId: string) => Promise<UserPlanState | null>;
  lookupTemplate?: (input: {
    reason: string;
    payload: Record<string, unknown>;
  }) => Promise<{
    name: string;
    languageCode: string;
    components?: Array<Record<string, unknown>>;
  } | null>;
  /** The words of a template, filled in, for a person whose 24-hour window is open. Null when a value is missing. */
  templateText?: (input: { payload: Record<string, unknown> }) => Promise<string | null>;
  recordTemplateResult?: (input: {
    templateName: string;
    ok: boolean;
    errorCode?: string;
  }) => Promise<void>;
  log: (fields: Record<string, unknown>) => void;
  /**
   * A relayed chat message was not sent to the recipient's WhatsApp (allowance used up, window closed, number not allowed).
   * The store tells the sender it is waiting in the app chat, so nothing is dropped without the sender knowing.
   */
  onRelayNotDelivered?: (input: { idempotencyKey: string; reason: string }) => Promise<void>;
  /** The Ivy Club group link of a member, read at the moment of sending. Null means it must not be sent. */
  clubGroupLink?: (input: { identityId: string; side: string }) => Promise<string | null>;
  /** Which phone numbers of a relayed chat message may pass: the database decides (paid, active booking). */
  relayPhonePass?: (input: { body: string; conversationId: string }) => Promise<RelayPhonePass>;
  /** Resolve private storage into a Graph media id before send. */
  preparePayload?: (
    row: OutboxRowClaim,
  ) => Promise<
    | { ok: true; payload: Record<string, unknown> }
    | { ok: false; errorCode: string }
  >;
  /**
   * Prompt 97: meter WhatsApp sends through consume_entitlement before Graph.
   * Return blocked=true to skip the send.
   */
  consumeEntitlement?: (input: {
    identityId: string;
    action: 'send_whatsapp_service' | 'send_whatsapp_template';
    idempotencyKey: string;
    context?: Record<string, unknown>;
  }) => Promise<{ blocked: boolean; reason?: string }>;
};

export type OutboxWorkerConfig = SendGateConfig & {
  graph: GraphClientOptions;
  leaseSeconds?: number;
  batchSize?: number;
  workerId?: string;
  markReadEnabled?: boolean;
};

export type OutboxWorkerResult = {
  claimed: number;
  sent: number;
  shadow: number;
  skipped: number;
  failed: number;
};

function bodyFromPayload(payload: Record<string, unknown>): string {
  if (typeof payload.caption === 'string' && (payload.kind === 'image' || payload.kind === 'document')) {
    return payload.caption;
  }
  if (typeof payload.body === 'string') return payload.body;
  return '';
}

/**
 * Drain whatsapp_outbox with lease + at-most-once send semantics.
 */
export async function processWhatsAppOutboxBatch(
  store: OutboxStore,
  config: OutboxWorkerConfig,
): Promise<OutboxWorkerResult> {
  const workerId = config.workerId ?? `wa-outbox-${crypto.randomUUID().slice(0, 8)}`;
  const batchSize = config.batchSize ?? 10;
  const leaseSeconds = config.leaseSeconds ?? 60;
  const rows = await store.claimBatch(batchSize, leaseSeconds, workerId);

  const result: OutboxWorkerResult = {
    claimed: rows.length,
    sent: 0,
    shadow: 0,
    skipped: 0,
    failed: 0,
  };

  for (const row of rows) {
    const identity: SendGateIdentity = {
      phoneE164: row.phoneE164,
      userIdKey: row.userIdKey,
      optedOutAt: row.optedOutAt,
      blocked: row.blocked,
      unreachable: row.unreachable,
      lastInboundAt: row.lastInboundAt,
    };

    const tellSender = async (reason: string): Promise<void> => {
      if (!row.idempotencyKey.startsWith('relay:') || !store.onRelayNotDelivered) return;
      try {
        await store.onRelayNotDelivered({ idempotencyKey: row.idempotencyKey, reason });
      } catch {
        store.log({ event: 'relay_not_delivered_notice_failed', id: row.id });
      }
    };

    const planState = store.loadPlanState ? await store.loadPlanState(row.identityId) : null;
    const rawBody = bodyFromPayload(row.payload);
    let phones: RelayPhonePass = { body: rawBody, kept: [] };
    const conversationId = row.payload.conversationId;
    if (row.idempotencyKey.startsWith('relay:') && typeof conversationId === 'string' && store.relayPhonePass) {
      try {
        phones = await store.relayPhonePass({ body: rawBody, conversationId });
      } catch {
        // Unknown means not allowed: every number is masked.
        store.log({ event: 'relay_phone_pass_failed', id: row.id });
      }
    }
    let gate = decideSendGate({
      config,
      identity,
      body: phones.body,
      planState,
      skipEntitlement: true,
      // STOP is saved before its answer is sent. That answer, and nothing else, may still go.
      allowOptedOut: row.payload.optOutConfirmation === true && row.idempotencyKey.startsWith('optout:'),
    });

    if (gate.action === 'skip') {
      await store.markStatus(row.id, 'skipped', {
        errorCode: gate.reason,
        releaseLease: true,
      });
      result.skipped += 1;
      store.log({ event: 'outbox_skipped', reason: gate.reason, id: row.id });
      await tellSender(gate.reason);
      continue;
    }

    // A message allowed only inside the 24-hour window: never a template, and not metered.
    const serviceWindowOnly = row.payload.serviceWindowOnly === true;
    if (serviceWindowOnly && gate.action === 'require_template') {
      await store.markStatus(row.id, 'skipped', {
        errorCode: 'window_closed_service_only',
        releaseLease: true,
      });
      result.skipped += 1;
      store.log({ event: 'outbox_skipped', reason: 'window_closed_service_only', id: row.id });
      await tellSender('window_closed');
      continue;
    }

    const payloadKind = String(row.payload.kind ?? 'text');
    if (
      gate.action === 'require_template' &&
      (payloadKind === 'image' || payloadKind === 'document')
    ) {
      await store.markStatus(row.id, 'failed', {
        errorCode: '131047',
        releaseLease: true,
      });
      result.failed += 1;
      store.log({ event: 'outbox_media_window_closed', id: row.id });
      continue;
    }

    if (gate.action === 'require_template') {
      const template = store.lookupTemplate
        ? await store.lookupTemplate({ reason: gate.reason, payload: row.payload })
        : null;
      if (!template) {
        // Not sent, and nothing else will send it: a failure with its reason, counted in Admin.
        await store.markStatus(row.id, 'failed', {
          errorCode: 'no_template',
          releaseLease: true,
        });
        result.failed += 1;
        store.log({ event: 'outbox_no_template', id: row.id });
        await tellSender('window_closed');
        continue;
      }
      row.payload = {
        kind: 'template',
        name: template.name,
        languageCode: template.languageCode,
        ...(template.components ? { components: template.components } : {}),
      };
    }

    // Queued as a template, but the person has written since (or the alert is always a template): the same words go as text.
    if (gate.action === 'send' && row.payload.kind === 'template' && typeof row.payload.name !== 'string') {
      const text = (await store.templateText?.({ payload: row.payload })) ?? null;
      if (!text) {
        await store.markStatus(row.id, 'skipped', { errorCode: 'template_text_unavailable', releaseLease: true });
        result.skipped += 1;
        store.log({ event: 'outbox_skipped', reason: 'template_text_unavailable', id: row.id });
        await tellSender('template_text_unavailable');
        continue;
      }
      gate = { ...gate, body: maskContactDetails(text).text };
      row.payload = { ...row.payload, kind: 'text' };
    }

    if (gate.action === 'shadow') {
      await store.markStatus(row.id, 'shadow', { releaseLease: true });
      result.shadow += 1;
      continue;
    }

    const recipient = isUsernameAccountKey(row.phoneE164) ? row.userId : row.phoneE164;
    if (!recipient) {
      await store.markStatus(row.id, 'skipped', { errorCode: 'username_send_off', releaseLease: true });
      result.skipped += 1;
      store.log({ event: 'outbox_skipped', reason: 'username_send_off', id: row.id });
      await tellSender('username_send_off');
      continue;
    }

    const sendBody = gate.action === 'send' || gate.action === 'require_template'
      ? gate.action === 'send'
        ? restoreKeptPhones(gate.body, phones.kept)
        : bodyFromPayload(row.payload)
      : rawBody;

    // Apply masked body into text payloads before build
    if (gate.action === 'send' && (row.payload.kind === 'text' || row.payload.kind === 'cta_url')) {
      row.payload = { ...row.payload, body: sendBody };
    }
    if (
      gate.action === 'send' &&
      (row.payload.kind === 'image' || row.payload.kind === 'document')
    ) {
      row.payload = { ...row.payload, caption: sendBody };
    }

    if (store.preparePayload && (row.payload.kind === 'image' || row.payload.kind === 'document')) {
      const prepared = await store.preparePayload(row);
      if (!prepared.ok) {
        await store.markStatus(row.id, 'failed', {
          errorCode: prepared.errorCode,
          releaseLease: true,
        });
        result.failed += 1;
        store.log({ event: 'outbox_media_prepare_failed', id: row.id, code: prepared.errorCode });
        continue;
      }
      row.payload = prepared.payload;
    }

    // The group link is put in here and nowhere else: the queue, the chat record and the logs keep only its place.
    let toSend = row.payload;
    if (typeof row.payload.clubGroupLink === 'string') {
      const link = gate.action === 'send' ? ((await store.clubGroupLink?.({ identityId: row.identityId, side: row.payload.clubGroupLink })) ?? null) : null;
      if (!link) {
        await store.markStatus(row.id, 'skipped', { errorCode: 'club_link_unavailable', releaseLease: true });
        result.skipped += 1;
        store.log({ event: 'outbox_skipped', reason: 'club_link_unavailable', id: row.id });
        continue;
      }
      toSend = { ...row.payload, body: String(row.payload.body ?? '').replace('[group link]', () => link) };
    }

    const built = buildFromOutboxPayload(recipient, toSend);
    if (!built.ok) {
      await store.markStatus(row.id, 'failed', {
        errorCode: built.error,
        releaseLease: true,
      });
      result.failed += 1;
      continue;
    }

    // An answer to a message the person just sent is never metered; only the relayed human message itself can be.
    if (store.consumeEntitlement && !serviceWindowOnly && row.payload.replyToInbound !== true) {
      const isTemplate = String(row.payload.kind ?? '') === 'template';
      const metered = await store.consumeEntitlement({
        identityId: row.identityId,
        action: isTemplate ? 'send_whatsapp_template' : 'send_whatsapp_service',
        idempotencyKey: `outbox:${row.idempotencyKey}`,
        context: { kind: isTemplate ? 'template' : 'service', outbox_id: row.id },
      });
      if (metered.blocked) {
        await store.markStatus(row.id, 'skipped', {
          errorCode: metered.reason ?? 'entitlement_blocked',
          releaseLease: true,
        });
        result.skipped += 1;
        store.log({
          event: 'outbox_entitlement_blocked',
          id: row.id,
          reason: metered.reason,
        });
        await tellSender(metered.reason ?? 'entitlement_blocked');
        continue;
      }
    }

    const graphResult = await postWhatsAppGraph(config.graph, built.payload);
    if (!graphResult.ok) {
      if (graphResult.ambiguousTimeout) {
        // At-most-once: do not retry; leave failed for status reconciliation.
        await store.markStatus(row.id, 'failed', {
          errorCode: 'ambiguous_timeout',
          releaseLease: true,
        });
        result.failed += 1;
        continue;
      }
      const mapped = graphResult.error;
      if (mapped.markUnreachable) {
        await store.markIdentityUnreachable(row.identityId);
      }
      if (
        store.recordTemplateResult &&
        row.payload.kind === 'template' &&
        typeof row.payload.name === 'string'
      ) {
        await store.recordTemplateResult({
          templateName: row.payload.name,
          ok: false,
          errorCode: mapped.type,
        });
      }
      await store.markStatus(row.id, mapped.retry ? 'queued' : 'failed', {
        // Meta's own number is kept when we do not know it, so staff can look it up.
        errorCode: mapped.type === 'unknown_provider_error' && mapped.code !== null ? `${mapped.type}_${mapped.code}` : mapped.type,
        releaseLease: true,
      });
      if (mapped.retry) {
        // re-queued via status queued
      } else {
        result.failed += 1;
      }
      store.log({ event: 'outbox_send_failed', code: mapped.type, id: row.id });
      continue;
    }

    if (
      store.recordTemplateResult &&
      row.payload.kind === 'template' &&
      typeof row.payload.name === 'string'
    ) {
      await store.recordTemplateResult({
        templateName: row.payload.name,
        ok: true,
      });
    }

    await store.markStatus(row.id, 'sent', {
      providerWamid: graphResult.wamid,
      releaseLease: true,
    });

    if (graphResult.wamid && row.threadId && store.insertOutboundMessage) {
      await store.insertOutboundMessage({
        threadId: row.threadId,
        wamid: graphResult.wamid,
        // The delivery log never keeps a phone number.
        body: phones.kept.length ? maskContactDetails(sendBody).text : sendBody,
        messageId: row.messageId,
      });
    }

    if (store.recordUsage) {
      const isTemplate = row.payload.kind === 'template';
      const costMinor = estimateCost({
        type: isTemplate ? 'wa_template' : 'wa_service',
        units: 1,
      });
      await store.recordUsage({
        identityId: row.identityId,
        kind: 'wa_service',
        costMinor,
        isTemplate,
      });
    }

    result.sent += 1;
  }

  return result;
}

export function reactToStatusEvent(input: {
  status: string;
  errorCode?: string;
}): {
  markUnreachable: boolean;
  mappedType: string;
  retry: boolean;
} {
  if (input.status !== 'failed') {
    return { markUnreachable: false, mappedType: input.status, retry: false };
  }
  const mapped = mapWhatsAppError(input.errorCode);
  return {
    markUnreachable: mapped.markUnreachable,
    mappedType: mapped.type,
    retry: mapped.retry,
  };
}
