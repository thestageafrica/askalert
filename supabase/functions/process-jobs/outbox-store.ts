// deno-lint-ignore-file no-explicit-any
import { raiseJobAlert } from './job-alert.ts';
import { isUsernameAccountKey, usernameAccountKey } from './whatsapp-outbound-bundle.js';

type AnyClient = {
  from: (table: string) => any;
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
};

export function createSupabaseOutboxStore(
  client: AnyClient,
  log: (fields: Record<string, unknown>) => void,
  /** Set only while sending to username accounts is switched on. */
  openUserId?: (sealed: string) => Promise<string | null>,
) {
  // The message is already with WhatsApp or already failed: a record that does not save is said out loud, not thrown.
  const check = async (result: { error?: { message: string } | null } | undefined, code: string): Promise<void> => {
    if (result?.error) await raiseJobAlert(client, 'whatsapp_outbox', code);
  };

  return {
    async claimBatch(limit: number, leaseSeconds: number, workerId: string) {
      const { data, error } = await client.rpc('claim_whatsapp_outbox', {
        p_limit: limit,
        p_lease_seconds: leaseSeconds,
        p_worker_id: workerId,
      });
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as Array<Record<string, unknown>>;
      const ids = new Map<string, { bsuid_hash: string | null; bsuid_sealed: string | null }>();
      if (rows.length > 0) {
        const { data: known } = await client.from('whatsapp_identities').select('id, bsuid_hash, bsuid_sealed').in('id', rows.map((row) => String(row.identity_id)));
        for (const one of (known ?? []) as { id: string; bsuid_hash: string | null; bsuid_sealed: string | null }[]) ids.set(one.id, one);
      }
      return Promise.all(rows.map(async (row) => {
        const person = ids.get(String(row.identity_id));
        const userId = isUsernameAccountKey(String(row.phone_e164)) && person?.bsuid_sealed && openUserId ? await openUserId(person.bsuid_sealed) : null;
        return {
        userIdKey: person?.bsuid_hash ? usernameAccountKey(person.bsuid_hash) : null,
        userId,
        id: String(row.id),
        identityId: String(row.identity_id),
        threadId: row.thread_id ? String(row.thread_id) : null,
        messageId: row.message_id ? String(row.message_id) : null,
        idempotencyKey: String(row.idempotency_key),
        payload: (row.payload as Record<string, unknown>) ?? {},
        status: String(row.status),
        phoneE164: String(row.phone_e164),
        optedOutAt: row.opted_out_at ? String(row.opted_out_at) : null,
        blocked: Boolean(row.blocked),
        unreachable: Boolean(row.unreachable),
        lastInboundAt: row.last_inbound_at ? String(row.last_inbound_at) : null,
        };
      }));
    },

    async markStatus(
      id: string,
      status: 'sent' | 'failed' | 'skipped' | 'shadow' | 'queued',
      patch?: {
        errorCode?: string;
        providerWamid?: string;
        releaseLease?: boolean;
      },
    ) {
      const update: Record<string, unknown> = { status };
      if (patch?.errorCode) update.error_code = patch.errorCode;
      if (patch?.providerWamid) update.provider_wamid = patch.providerWamid;
      if (patch?.releaseLease) {
        update.lease_owner = null;
        update.lease_expires_at = null;
      }
      const { data: row, error } = await client
        .from('whatsapp_outbox')
        .update(update)
        .eq('id', id)
        .select('message_id')
        .maybeSingle();
      if (error) throw new Error(error.message);

      const messageId = row?.message_id ? String(row.message_id) : null;
      if (messageId) {
        const msgUpdate: Record<string, unknown> = {
          status,
          retryable: status === 'queued',
        };
        if (patch?.errorCode) {
          msgUpdate.error_code = patch.errorCode;
          msgUpdate.fail_reason =
            patch.errorCode === '131047'
              ? 'The 24-hour window has closed. Send an approved template instead.'
              : patch.errorCode === 'no_template'
                ? 'Not sent: the 24-hour window has closed and no approved template exists for this message.'
              : patch.errorCode === 'ambiguous_timeout'
                ? 'Send timed out. Do not retry automatically.'
                : patch.errorCode === '131026'
                  ? 'Message could not be delivered to this number.'
                  : `Send failed (${patch.errorCode}).`;
        }
        if (patch?.providerWamid) {
          msgUpdate.channel_message_id = patch.providerWamid;
        }
        if (status === 'sent' || status === 'shadow' || status === 'skipped') {
          msgUpdate.fail_reason = null;
          msgUpdate.retryable = false;
        }
        if (status === 'failed' && patch?.errorCode === 'ambiguous_timeout') {
          msgUpdate.retryable = false;
        }
        await check(await client.from('messages').update(msgUpdate).eq('id', messageId), 'message_status_not_saved');
      }
    },

    /** A relayed message did not reach the recipient's WhatsApp: tell the sender it waits in the app. */
    async relayPhonePass(input: { body: string; conversationId?: string; identityId?: string }) {
      const { data, error } = await client.rpc('whatsapp_relay_phone_pass', {
        p_body: input.body,
        p_conversation_id: input.conversationId ?? null,
        p_identity_id: input.identityId ?? null,
      });
      if (error) throw new Error('relay_phone_pass_failed');
      const row = data as { body?: string; kept?: string[] } | null;
      return { body: row?.body ?? input.body, kept: row?.kept ?? [] };
    },

    async clubGroupLink(input: { identityId: string; side: string }) {
      const { data, error } = await client.rpc('club_group_link_for_send', { p_identity: input.identityId, p_side: input.side });
      if (error) log({ event: 'club_link_error' });
      return !error && typeof data === 'string' && data ? data : null;
    },

    async onRelayNotDelivered(input: { idempotencyKey: string; reason: string }) {
      const { error } = await client.rpc('whatsapp_relay_skipped_notice', {
        p_idempotency_key: input.idempotencyKey,
        p_reason: input.reason,
      });
      if (error) log({ event: 'relay_skipped_notice_error', code: error.message.slice(0, 80) });
    },

    async markIdentityUnreachable(identityId: string) {
      await check(await client
        .from('whatsapp_identities')
        .update({ unreachable: true })
        .eq('id', identityId), 'unreachable_not_saved');
    },

    async insertOutboundMessage(input: {
      threadId: string;
      wamid: string;
      body: string;
      messageId?: string | null;
    }) {
      if (input.messageId) {
        await check(await client
          .from('messages')
          .update({
            status: 'sent',
            channel_message_id: input.wamid,
            fail_reason: null,
            retryable: false,
          })
          .eq('id', input.messageId), 'message_status_not_saved');
        return;
      }
      await check(await client.from('messages').insert({
        thread_id: input.threadId,
        sender_role: 'bot',
        channel: 'whatsapp',
        direction: 'out',
        channel_message_id: input.wamid,
        kind: 'text',
        body: input.body,
        status: 'sent',
      }), 'message_not_saved');
    },

    async recordUsage(input: {
      identityId: string;
      kind: 'wa_service';
      costMinor: number;
      isTemplate: boolean;
    }) {
      log({
        event: 'wa_usage',
        identityId: input.identityId.slice(0, 8),
        kind: input.kind,
        isTemplate: input.isTemplate,
        costMinor: input.costMinor,
      });
    },

    async consumeEntitlement(input: {
      identityId: string;
      action: 'send_whatsapp_service' | 'send_whatsapp_template';
      idempotencyKey: string;
      context?: Record<string, unknown>;
    }) {
      // Capture / system replies are AskAlert ops, not buyer↔vendor chat.
      // Free plan has whatsappEnabled=false; those replies must still send.
      const key = input.idempotencyKey;
      if (
        key.includes('capture:') ||
        key.includes('linkout:') ||
        key.includes('media-confirm:') ||
        key.includes('buyer-status:') ||
        // What the sender is told about their own message is never counted against their chat allowance.
        // The one free quote notice exists for a buyer with no allowance left; a payout account alert is a safety notice.
        key.includes('outbox:buyer-quote-nudge:') ||
        key.includes('outbox:vendor_alert:') ||
        key.includes('outbox:relay-') ||
        key.includes('outbox:lead-swipe:') ||
        key.includes('outbox:lead-decline:') ||
        key.includes('outbox:fallback:') ||
        key.includes('outbox:error:') ||
        key.includes('outbox:human-wait:') ||
        key.includes('outbox:rate:')
      ) {
        return { blocked: false };
      }
      // Resolve linked user (buyer or vendor) for metering; system notices without a user skip.
      const identity = await client
        .from('whatsapp_identities')
        .select('user_id')
        .eq('id', input.identityId)
        .maybeSingle();
      const userId = identity.data?.user_id ? String(identity.data.user_id) : null;
      if (!userId) {
        return { blocked: false };
      }
      const vendor = await client
        .from('vendor_profiles')
        .select('id')
        .eq('user_id', userId)
        .maybeSingle();
      const mode = vendor.data?.id ? 'vendor' : 'buyer';
      // A relayed chat message to a vendor, inside their open window, is not metered (Vendor Free included).
      if (mode === 'vendor' && key.includes('outbox:relay:')) {
        return { blocked: false };
      }
      const { data, error } = await client.rpc('consume_entitlement', {
        p_user_id: userId,
        p_mode: mode,
        p_action: input.action,
        p_context: { ...(input.context ?? {}), platform_ops: false },
        p_idempotency_key: input.idempotencyKey,
      });
      if (error) {
        log({ event: 'outbox_entitlement_error', code: error.message.slice(0, 80) });
        return { blocked: true, reason: 'entitlement_error' };
      }
      const outcome =
        data && typeof data === 'object' && 'outcome' in (data as object)
          ? String((data as { outcome?: string }).outcome)
          : 'allow';
      if (outcome === 'block') {
        return {
          blocked: true,
          reason:
            data && typeof data === 'object' && 'reason' in (data as object)
              ? String((data as { reason?: string }).reason ?? 'entitlement_blocked')
              : 'entitlement_blocked',
        };
      }
      return { blocked: false };
    },

    async lookupTemplate(input: {
      reason: string;
      payload: Record<string, unknown>;
    }) {
      const event =
        typeof input.payload.notificationEvent === 'string'
          ? input.payload.notificationEvent
          : null;
      // Fail closed: a template is only sent when the row names its event and carries real values.
      // Sample values from the registry must never reach a buyer or vendor.
      const preferredName =
        typeof input.payload.templateName === 'string'
          ? input.payload.templateName
          : event === 'lead_alert'
            ? 'askalert_vendor_lead'
            : event === 'quotes_ready'
              ? 'askalert_quotes_ready'
              : null;
      if (!preferredName || !event) {
        log({ event: 'template_event_missing', reason: input.reason });
        return null;
      }
      if (
        typeof input.payload.templateValues !== 'object' ||
        input.payload.templateValues === null
      ) {
        log({ event: 'template_values_missing', name: preferredName, reason: input.reason });
        return null;
      }

      // The live template, and the better one that waits to take over from it (whatsapp_templates.replaces).
      const { data: rows, error } = await client
        .from('whatsapp_templates')
        .select('*')
        .eq('language_code', 'en')
        .or(`name.eq.${preferredName},replaces.eq.${preferredName}`);
      const own = (rows ?? []).find((r: { name: unknown }) => r.name === preferredName);
      if (error || !own) {
        log({ event: 'template_lookup_miss', name: preferredName, reason: input.reason });
        return null;
      }

      const values = input.payload.templateValues as Record<string, unknown>;
      const { buildTemplateComponents } = await import('./template-build.ts');
      for (const data of [...(rows ?? []).filter((r: { name: unknown }) => r.name !== preferredName), own]) {
        const replacement = data !== own;
        if (String(data.status) !== 'approved') {
          if (!replacement) log({ event: 'template_not_approved', name: preferredName, status: data.status });
          continue;
        }
        // The button Meta has decides whether an id goes with it. Before the first sync that is not known, and ours is used.
        const { data: live } = await client.from('whatsapp_live_templates').select('buttons, status').eq('name', String(data.name)).eq('language', 'en').maybeSingle();
        // A replacement goes only once Meta itself has it approved: the old one still works.
        if (replacement && live?.status !== 'approved') continue;
        const built = buildTemplateComponents(
          {
            name: String(data.name),
            languageCode: String(data.language_code),
            variableNames: (data.variable_names as string[]) ?? [],
            status: 'approved',
          },
          values,
          // A link that needs an id is refused without one.
          { buttons: live?.buttons ?? data.buttons, value: input.payload.templateButtonValue },
        );
        if (built.ok) return { name: built.name, languageCode: built.languageCode, components: built.components };
        log({ event: 'template_build_failed', name: String(data.name), error: built.error });
      }
      return null;
    },

    async templateText(input: { payload: Record<string, unknown> }) {
      const { templateName, templateValues, templateButtonValue, compareUrl } = input.payload;
      if (typeof templateName !== 'string' || typeof templateValues !== 'object' || templateValues === null) return null;
      const { data, error } = await client
        .from('whatsapp_templates')
        .select('body, buttons')
        .eq('name', templateName)
        .eq('language_code', 'en')
        .maybeSingle();
      if (error || !data) {
        log({ event: 'template_lookup_miss', name: templateName, reason: 'window_open' });
        return null;
      }
      const button = (Array.isArray(data.buttons) ? data.buttons : []).find((b: { type?: unknown; url?: unknown }) => b?.type === 'url' && typeof b.url === 'string');
      const id = typeof templateButtonValue === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(templateButtonValue) ? templateButtonValue : '';
      const url = button ? String(button.url).replace('{{1}}', id) : null;
      const link = typeof compareUrl === 'string' ? compareUrl : url;
      const { templateAsText } = await import('./template-build.ts');
      return templateAsText(String(data.body ?? ''), templateValues as Record<string, unknown>, link);
    },

    async recordTemplateResult(input: {
      templateName: string;
      ok: boolean;
      errorCode?: string;
    }) {
      const { data } = await client
        .from('whatsapp_templates')
        .select('id, consecutive_template_errors, send_count, failure_count')
        .eq('name', input.templateName)
        .eq('language_code', 'en')
        .maybeSingle();
      if (!data) return;

      if (input.ok) {
        await client
          .from('whatsapp_templates')
          .update({
            send_count: Number(data.send_count ?? 0) + 1,
            consecutive_template_errors: 0,
          })
          .eq('id', data.id);
        return;
      }

      const consecutive = Number(data.consecutive_template_errors ?? 0) + 1;
      const disable =
        consecutive >= 3 &&
        ['template_error', '132000', '132001', '132012'].some(
          (code) => input.errorCode === code || input.errorCode?.includes(code),
        );
      await client
        .from('whatsapp_templates')
        .update({
          failure_count: Number(data.failure_count ?? 0) + 1,
          consecutive_template_errors: consecutive,
          ...(disable ? { status: 'disabled' } : {}),
        })
        .eq('id', data.id);
    },

    log,
  };
}
