/**
 * Supabase-backed WhatsAppStore for process-jobs.
 * Uses a loose client shape — runtime is @supabase/supabase-js.
 */

// deno-lint-ignore-file no-explicit-any
type AnyClient = {
  from: (table: string) => any;
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;
};

export type IdentityRecord = {
  id: string;
  phoneE164: string;
  userId: string | null;
  optedInAt: string | null;
  optedOutAt: string | null;
  lastInboundAt: string | null;
  blocked: boolean;
  unreachable: boolean;
  pilotCaptureOverride: boolean;
  linkOutSentAt: string | null;
  waProfileName: string | null;
  identityState?: 'prospect' | 'buyer_capture' | 'vendor_intake' | 'linked' | 'blocked';
  freeRequestsUsed?: number;
  referralCredits?: number;
  referralCodeAttributed?: string | null;
};

const OPTIN_VERSION = 'wa_optin_v1';

type RelayUndo = { state: 'held' | 'app' | 'off'; seconds?: number };

async function hubConversationForThread(
  client: AnyClient,
  threadId: string,
): Promise<string | null> {
  const thread = await client.from('threads').select('request_id').eq('id', threadId).maybeSingle();
  const requestId = requestUuid(thread.data?.request_id);
  if (requestId) {
    const ensured = await client.rpc('conversation_ensure_buyer_concierge', {
      p_request_id: requestId,
    });
    const payload = ensured.data as { conversation_id?: string } | null;
    if (typeof payload?.conversation_id === 'string') {
      return payload.conversation_id;
    }
  }

  const binding = await client
    .from('channel_bindings')
    .select('conversation_id')
    .eq('channel', 'whatsapp')
    .eq('external_id', threadId)
    .maybeSingle();
  const bound = binding.data?.conversation_id;
  if (typeof bound === 'string' && bound.length > 0) {
    return bound;
  }

  return null;
}

async function syncThreadHubMessages(client: AnyClient, threadId: string): Promise<void> {
  try {
    await client.rpc('conversation_sync_thread_messages', { p_thread_id: threadId });
  } catch {
    // Hub sync is best-effort; WA delivery still works on thread rows.
  }
}

function requestUuid(value: unknown): string | null {
  const text = value == null ? '' : String(value);
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(text)
    ? text
    : null;
}

function asIdentity(row: Record<string, unknown>): IdentityRecord {
  return {
    id: String(row.id),
    phoneE164: String(row.phone_e164),
    userId: row.user_id ? String(row.user_id) : null,
    optedInAt: row.opted_in_at ? String(row.opted_in_at) : null,
    optedOutAt: row.opted_out_at ? String(row.opted_out_at) : null,
    lastInboundAt: row.last_inbound_at ? String(row.last_inbound_at) : null,
    blocked: Boolean(row.blocked),
    unreachable: Boolean(row.unreachable),
    pilotCaptureOverride: Boolean(row.pilot_capture_override),
    linkOutSentAt: row.link_out_sent_at ? String(row.link_out_sent_at) : null,
    waProfileName: row.wa_profile_name ? String(row.wa_profile_name) : null,
    identityState: (row.identity_state as IdentityRecord['identityState']) ?? 'prospect',
    freeRequestsUsed:
      typeof row.free_requests_used === 'number' ? row.free_requests_used : 0,
    referralCredits:
      typeof row.referral_credits === 'number' ? row.referral_credits : 0,
    referralCodeAttributed: row.referral_code_attributed
      ? String(row.referral_code_attributed)
      : null,
  };
}

export function createSupabaseWhatsAppStore(
  client: AnyClient,
  log: (fields: Record<string, unknown>) => void,
) {
  /** Sends to another person and starts the seconds to cancel in one step. A database without migration 521 sends as before. */
  const relayWithUndo = async (way: 'reply' | 'ask' | 'lead', args: Record<string, unknown>, before: () => ReturnType<AnyClient['rpc']>): ReturnType<AnyClient['rpc']> => {
    const answer = await client.rpc('whatsapp_relay_with_undo', { p_way: way, p_args: args });
    return answer.error && ['PGRST202', '42883'].includes(answer.error.code ?? '') ? before() : answer;
  };

  const leases = new Map<string, string>();
  return {
    /**
     * Holds the number while its message is processed. A lease, not a session lock, so it works behind a connection pool.
     * A second message from the same number waits for the first; if it cannot get the lease the job is retried.
     */
    async lockIdentity(identityId: string) {
      const token = crypto.randomUUID();
      for (let attempt = 0; attempt < 80; attempt += 1) {
        const { data, error } = await client.rpc('lock_whatsapp_identity', { p_identity_id: identityId, p_token: token });
        if (error) {
          log({ event: 'identity_lock_unavailable', code: error.code ?? 'unknown' });
          return;
        }
        if (data !== false) {
          leases.set(identityId, token);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      throw new Error('identity_busy');
    },

    async unlockIdentity(identityId: string) {
      const token = leases.get(identityId);
      if (!token) return;
      leases.delete(identityId);
      await client.rpc('unlock_whatsapp_identity', { p_identity_id: identityId, p_token: token });
    },

    async hiOpensWindow(identityId: string) {
      const { data, error } = await client.rpc('whatsapp_hi_opens_window', { p_identity_id: identityId });
      return !error && data === true;
    },

    async windowReminder(identityId: string, action: 'keep' | 'stop') {
      const { data, error } = await client.rpc('whatsapp_window_reminder_tap', { p_identity_id: identityId, p_action: action });
      if (error) log({ event: 'window_reminder_error', code: error.code ?? 'unknown' });
      return typeof data?.body === 'string' ? data.body : null;
    },

    async channelInvite(identityId: string) {
      const { data, error } = await client.rpc('channel_whatsapp_invite', { p_identity_id: identityId });
      // An invitation is never a reason to fail somebody's request.
      if (error) log({ event: 'channel_invite_failed' });
      return typeof data === 'string' && data ? data : null;
    },

    async useWindowCode(input: { identityId: string; code: string; wamid: string }) {
      const { data, error } = await client.rpc('whatsapp_window_code_use', { p_identity_id: input.identityId, p_code: input.code, p_wamid: input.wamid });
      if (error) {
        log({ event: 'window_code_error', code: error.code ?? 'unknown' });
        return { outcome: 'expired' as const };
      }
      return data as { outcome: 'opened' | 'expired' | 'again'; body?: string };
    },

    async accountCheck(identityId: string) {
      const { data, error } = await client.rpc('account_whatsapp_check', { p_identity: identityId });
      if (error) {
        // The database refuses a stopped account's chat and request by itself, so a failed read lets nothing through.
        log({ event: 'account_check_error', code: error.code ?? 'unknown' });
        return null;
      }
      return data as { state: 'suspended' | 'banned'; notice?: string } | null;
    },

    async clubJoin(input: { senderPhoneE164: string; code: string; wamid: string; identityId: string | null }) {
      const { data, error } = await client.rpc('club_join_from_whatsapp', {
        p_phone: input.senderPhoneE164,
        p_code: input.code,
        p_wamid: input.wamid,
        p_identity: input.identityId,
      });
      if (error) {
        log({ event: 'club_join_error', code: error.code ?? 'unknown' });
        return { outcome: 'error' as const };
      }
      return data as {
        outcome: 'joined' | 'already_processed' | 'not_found' | 'rate_limited' | 'club_off' | 'number_taken' | 'other_number' | 'error';
        side?: 'import' | 'export';
        link?: boolean;
      };
    },

    async completePhoneVerification(input: {
      senderPhoneE164: string;
      code: string;
      wamid: string;
      identityId: string | null;
      acceptSenderNumber?: boolean;
    }) {
      const { data, error } = await client.rpc('complete_phone_verification_from_whatsapp', {
        p_sender_phone: input.senderPhoneE164,
        p_code: input.code,
        p_wamid: input.wamid,
        p_identity_id: input.identityId,
        p_accept_sender_number: input.acceptSenderNumber ?? false,
      });
      if (error) {
        log({ event: 'phone_verify_rpc_error', code: error.code ?? 'unknown' });
        return { outcome: 'not_found' as const };
      }
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        outcome: String(row.outcome ?? 'not_found') as
          | 'verified'
          | 'already_processed'
          | 'not_found'
          | 'expired'
          | 'too_many_attempts'
          | 'number_mismatch'
          | 'already_verified_elsewhere'
          | 'rate_limited'
          | 'invalid_phone',
        senderAvailable: row.sender_available === true,
        mergedRequests: typeof row.merged_requests === 'number' ? row.merged_requests : 0,
        vendorLinked: row.vendor_linked === true,
      };
    },

    async loadFirstContactConfig() {
      const { data } = await client.rpc('get_whatsapp_first_contact_settings');
      const row = (data ?? {}) as { allowance?: number; texts?: Record<string, string> };
      return {
        newUserFreeRequests: typeof row.allowance === 'number' ? row.allowance : 1,
        includeEarnCredits: false,
        texts: {
          welcome_body:
            row.texts?.welcome_body ??
            "Welcome to AskAlert. I am AskAlert's AI assistant. Tell me what you need and I will find trusted vendors and gather quotes for you.",
          welcome_footer:
            row.texts?.welcome_footer ??
            'Terms: {{site_url}}/terms • Privacy: {{site_url}}/privacy',
          returning_menu_body:
            row.texts?.returning_menu_body ??
            'Welcome back to AskAlert. How can I help today?',
          link_out_body:
            row.texts?.link_out_body ??
            'You have used your free WhatsApp request allowance. Sign in on AskAlert or start the Starter plan to continue on WhatsApp: {{site_url}}/app',
          claim_offer_body:
            row.texts?.claim_offer_body ??
            'Create your AskAlert account to track quotes and keep your number verified: {{claim_url}}',
          vendor_intro_body:
            row.texts?.vendor_intro_body ??
            'Great! Let us get your vendor draft started. Which service category fits your business best?',
          vendor_complete_body:
            row.texts?.vendor_complete_body ??
            'Your vendor draft is saved. Finish your documents and face check on the web (approval is reviewed by our team): {{claim_url}}',
          status_empty_body:
            row.texts?.status_empty_body ??
            'You have no open requests right now. Tap New request or tell me what you need.',
          unrelated_fallback_body:
            row.texts?.unrelated_fallback_body ??
            'I help match you with trusted local vendors in Lagos. Tap a button below or tell me what service you need.',
        },
      };
    },

    async updateIdentityState(
      identityId: string,
      state: 'prospect' | 'buyer_capture' | 'vendor_intake' | 'linked' | 'blocked',
    ) {
      await client
        .from('whatsapp_identities')
        .update({ identity_state: state })
        .eq('id', identityId);
    },

    async plugJoin(input: { identityId: string; code: string }) {
      const { error } = await client.rpc('plug_join_from_whatsapp', { p_identity: input.identityId, p_code: input.code });
      if (error) log({ event: 'plug_join_error', code: error.code ?? 'unknown' });
    },

    async incrementFreeRequestsUsed(identityId: string) {
      const existing = await client
        .from('whatsapp_identities')
        .select('free_requests_used')
        .eq('id', identityId)
        .maybeSingle();
      const next = (Number(existing.data?.free_requests_used ?? 0) || 0) + 1;
      await client
        .from('whatsapp_identities')
        .update({ free_requests_used: next })
        .eq('id', identityId);
    },

    async createClaimToken(input: {
      identityId: string;
      purpose: 'buyer_claim' | 'vendor_onboarding';
      vendorDraftId?: string | null;
    }) {
      const { data, error } = await client.rpc('create_whatsapp_claim_token', {
        p_identity_id: input.identityId,
        p_purpose: input.purpose,
        p_vendor_draft_id: input.vendorDraftId ?? null,
      });
      if (error || !data || typeof data !== 'object') {
        log({ event: 'claim_token_error', code: error?.code ?? 'unknown' });
        return null;
      }
      const row = data as { id?: string; token?: string; expires_at?: string };
      if (!row.id || !row.token || !row.expires_at) return null;
      return { id: row.id, token: row.token, expiresAt: row.expires_at };
    },

    async loadVendorIntakeDraft(identityId: string) {
      const { data } = await client
        .from('vendor_intake_drafts')
        .select('*')
        .eq('whatsapp_identity_id', identityId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!data) return null;
      return {
        id: String(data.id),
        categorySlug: data.category_slug ? String(data.category_slug) : null,
        stateSlug: data.state_slug ? String(data.state_slug) : null,
        areaSlug: data.area_slug ? String(data.area_slug) : null,
        businessName: data.business_name ? String(data.business_name) : null,
        step: String(data.step ?? 'category') as
          | 'category'
          | 'state'
          | 'area'
          | 'business_name'
          | 'completed',
      };
    },

    async saveVendorIntakeDraft(
      identityId: string,
      phoneE164: string,
      draft: {
        id?: string;
        categorySlug: string | null;
        stateSlug: string | null;
        areaSlug: string | null;
        businessName: string | null;
        step: 'category' | 'state' | 'area' | 'business_name' | 'completed';
      },
    ) {
      if (draft.id) {
        await client
          .from('vendor_intake_drafts')
          .update({
            category_slug: draft.categorySlug,
            state_slug: draft.stateSlug,
            area_slug: draft.areaSlug,
            business_name: draft.businessName,
            step: draft.step,
          })
          .eq('id', draft.id);
        return draft;
      }
      const inserted = await client
        .from('vendor_intake_drafts')
        .insert({
          whatsapp_identity_id: identityId,
          phone_e164: phoneE164,
          category_slug: draft.categorySlug,
          state_slug: draft.stateSlug,
          area_slug: draft.areaSlug,
          business_name: draft.businessName,
          step: draft.step,
        })
        .select('id')
        .single();
      return { ...draft, id: inserted.data?.id ? String(inserted.data.id) : undefined };
    },

    async listOpenRequestsForIdentity(input: {
      identityId: string;
      userId: string | null;
    }) {
      const query = client
        .from('requests')
        .select('id, request_ref, category_slug, area_slug, status')
        .not('status', 'in', '(completed,cancelled,expired,closed)')
        .order('created_at', { ascending: false })
        .limit(5);
      const res = input.userId
        ? await query.or(`buyer_user_id.eq.${input.userId},whatsapp_identity_id.eq.${input.identityId}`)
        : await query.eq('whatsapp_identity_id', input.identityId);
      const rows = (res.data ?? []) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        id: String(r.id),
        requestRef: String(r.request_ref ?? String(r.id).slice(0, 8)),
        categorySlug: String(r.category_slug ?? 'service'),
        areaSlug: r.area_slug ? String(r.area_slug) : null,
        status: String(r.status ?? 'open'),
      }));
    },

    async acceptQuoteChoice(input: {
      requestId: string;
      choice: number;
      buyerUserId: string;
      quoteId?: string | null;
      listAtSeconds?: number | null;
    }) {
      const { data, error } = await client.rpc('service_buyer_accept_quote_choice', {
        p_request_id: input.requestId,
        p_choice: input.choice,
        p_buyer_user_id: input.buyerUserId,
        p_quote_id: input.quoteId ?? null,
        p_list_at_s: input.listAtSeconds ?? null,
      });
      if (error) {
        return { ok: false as const, error: error.message };
      }
      // The database refuses an offer that is no longer the current open one; nothing was booked.
      if (data && typeof data === 'object' && (data as { ok?: unknown }).ok === false) {
        const reason = (data as { reason?: unknown }).reason;
        return { ok: false as const, error: typeof reason === 'string' ? reason : 'offer_changed' };
      }
      const bookingId =
        data && typeof data === 'object' && 'booking_id' in data
          ? ((data as { booking_id?: string | null }).booking_id ?? null)
          : null;
      const notice =
        data && typeof data === 'object' && typeof (data as { notice?: unknown }).notice === 'string'
          ? (data as { notice: string }).notice
          : null;
      return { ok: true as const, bookingId, notice };
    },

    async getPendingAction(identityId: string) {
      const { data, error } = await client.rpc('whatsapp_pending_get', {
        p_identity_id: identityId,
      });
      if (error || !data || typeof data !== 'object') {
        return null;
      }
      const row = data as { ok?: boolean; kind?: string; payload?: Record<string, unknown> };
      if (!row.ok || !row.kind) {
        return null;
      }
      return { kind: row.kind, payload: row.payload ?? {} };
    },

    async setPendingAction(
      identityId: string,
      kind: string,
      payload: Record<string, unknown>,
      ttlMinutes?: number,
    ) {
      const { error } = await client.rpc('whatsapp_pending_set', {
        p_identity_id: identityId,
        p_kind: kind,
        p_payload: payload,
        p_ttl_minutes: ttlMinutes ?? 30,
      });
      if (error) {
        // A refused pending state must not look like success: the next message would get no answer.
        throw new Error('pending_set_failed');
      }
    },

    async clearPendingAction(identityId: string) {
      await client.rpc('whatsapp_pending_clear', { p_identity_id: identityId });
    },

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

    async chatMediaCheck(input: { identityId: string; kind: 'image' | 'voice'; wamid: string; contextWamid: string | null; conversationId: string | null }) {
      const { data, error } = await client.rpc('whatsapp_media_check', {
        p_identity_id: input.identityId,
        p_kind: input.kind,
        p_ref: input.wamid,
        p_context_wamid: input.contextWamid,
        p_conversation_id: input.conversationId,
      });
      if (error) {
        log({ event: 'chat_media_check_error', code: error.code ?? 'unknown' });
        throw new Error('chat_media_check_failed');
      }
      const row = (data ?? {}) as {
        status?: string; role?: 'buyer' | 'vendor'; conversation_id?: string; allowed?: boolean; reason?: string | null;
        units?: number; max_seconds?: number; voice_allowed?: boolean; options?: { conversation_id?: string; title?: string }[];
      };
      return {
        status: (row.status ?? 'none') as 'target' | 'ask' | 'lead' | 'closed' | 'none' | 'duplicate' | 'human_controlled',
        role: row.role,
        conversationId: row.conversation_id,
        allowed: row.allowed,
        reason: row.reason ?? undefined,
        units: row.units,
        maxSeconds: row.max_seconds,
        voiceAllowed: row.voice_allowed,
        options: row.options?.filter((o) => o.conversation_id).map((o) => ({ conversationId: String(o.conversation_id), title: String(o.title ?? '') })),
      };
    },

    async chatWord(identityId: string, word: 'block' | 'unblock' | 'report', contextWamid: string | null) {
      const { data, error } = await client.rpc('whatsapp_chat_word', { p_identity_id: identityId, p_word: word, p_context_wamid: contextWamid });
      if (error) {
        log({ event: 'chat_word_error', code: error.code ?? 'unknown' });
        throw new Error('chat_word_failed');
      }
      return data as 'blocked' | 'already' | 'unblocked' | 'not_blocked' | 'reported' | 'limit' | 'pick' | 'none';
    },

    async relayReply(input: { identityId: string; body: string; contextWamid?: string | null; conversationId?: string | null }) {
      const { data, error } = await relayWithUndo('reply', {
        identity_id: input.identityId, body: input.body, context_wamid: input.contextWamid ?? null, conversation_id: input.conversationId ?? null,
      }, () => client.rpc('whatsapp_relay_inbound', {
        p_identity_id: input.identityId,
        p_body: input.body,
        p_context_wamid: input.contextWamid ?? null,
        p_conversation_id: input.conversationId ?? null,
      }));
      if (error) {
        // A system failure must not look like "nothing to do": throw, so the job retries and then dead-letters.
        log({ event: 'relay_reply_error', code: error.code ?? 'unknown' });
        throw new Error('relay_rpc_failed');
      }
      const row = data as {
        status?: string;
        role?: string;
        filtered?: boolean;
        is_vendor?: boolean;
        lead_id?: string;
        conversation_id?: string;
        message_id?: string;
        delivery?: string;
        title?: string;
        error?: string;
        options?: { conversation_id?: string; title?: string }[];
        undo?: RelayUndo;
      } | null;
      return {
        status: (row?.status ?? 'none') as 'sent' | 'refused' | 'failed' | 'closed' | 'none' | 'lead' | 'ask' | 'human_controlled',
        ...(row?.lead_id ? { leadId: row.lead_id } : {}),
        ...(row?.conversation_id ? { conversationId: row.conversation_id } : {}),
        ...(row?.message_id ? { messageId: row.message_id } : {}),
        ...(row?.undo ? { undo: row.undo } : {}),
        ...(row?.delivery ? { delivery: row.delivery as 'whatsapp' | 'app' | 'review' } : {}),
        ...(row?.title ? { title: row.title } : {}),
        ...(row?.error ? { error: row.error } : {}),
        ...(row?.options
          ? {
              options: row.options
                .filter((o) => o.conversation_id)
                .map((o) => ({ conversationId: String(o.conversation_id), title: String(o.title ?? '') })),
            }
          : {}),
        role: row?.role as 'buyer' | 'vendor' | undefined,
        filtered: Boolean(row?.filtered),
        isVendor: Boolean(row?.is_vendor),
      };
    },

    async chatTitle(input: { identityId: string; conversationId: string }) {
      const { data, error } = await client.rpc('whatsapp_chat_title_for', {
        p_identity_id: input.identityId,
        p_conversation_id: input.conversationId,
      });
      return !error && typeof data === 'string' && data ? data : null;
    },

    async isVendorMessage(identityId: string, wamid: string) {
      const { data } = await client
        .from('whatsapp_outbox')
        .select('idempotency_key')
        .eq('identity_id', identityId)
        .eq('provider_wamid', wamid)
        .maybeSingle();
      return /^(relay|vendor-lead):/.test(String(data?.idempotency_key ?? ''));
    },

    async cancelRelay(input: { identityId: string; messageId: string }) {
      const { data, error } = await client.rpc('whatsapp_relay_cancel', {
        p_identity_id: input.identityId,
        p_message_id: input.messageId,
      });
      if (error) {
        log({ event: 'relay_cancel_error', code: error.code ?? 'unknown' });
        throw new Error('relay_cancel_failed');
      }
      return data as 'cancelled' | 'withdrawn' | 'already' | 'delivered' | 'sent' | 'too_late' | 'not_found';
    },

    async leadForWamid(identityId: string, wamid: string) {
      const { data } = await client
        .from('whatsapp_outbox')
        .select('payload')
        .eq('identity_id', identityId)
        .eq('provider_wamid', wamid)
        .maybeSingle();
      const id = (data?.payload as Record<string, unknown> | null | undefined)?.leadId;
      return typeof id === 'string' ? id : null;
    },

    async leadLabel(input: { identityId: string; leadId: string }) {
      const { data, error } = await client.rpc('whatsapp_lead_label_for', {
        p_identity_id: input.identityId,
        p_lead_id: input.leadId,
      });
      if (error || !data || typeof data !== 'object') return null;
      const row = data as { party?: string | null; title?: string | null };
      return { party: row.party ?? null, title: row.title ?? null };
    },

    async isVendorIdentity(identityId: string) {
      const link = await client.from('vendor_whatsapp_links').select('identity_id').eq('identity_id', identityId).limit(1);
      if ((link.data ?? []).length > 0) return true;
      const wi = await client.from('whatsapp_identities').select('user_id').eq('id', identityId).maybeSingle();
      const userId = wi.data?.user_id ? String(wi.data.user_id) : null;
      if (!userId) return false;
      const vp = await client.from('vendor_profiles').select('id').eq('user_id', userId).limit(1);
      return (vp.data ?? []).length > 0;
    },

    async expireHumanHold(threadId: string, hours: number) {
      const { data, error } = await client.rpc('whatsapp_expire_human_hold', { p_thread_id: threadId, p_hours: hours });
      return !error && data === true;
    },

    async chatParty(input: { identityId: string; conversationId: string }) {
      const { data, error } = await client.rpc('whatsapp_chat_party_for', {
        p_identity_id: input.identityId,
        p_conversation_id: input.conversationId,
      });
      return !error && typeof data === 'string' && data ? data : null;
    },

    async flowYields(identityId: string) {
      const { data, error } = await client.rpc('whatsapp_flow_yields', { p_identity_id: identityId });
      return !error && data === true;
    },

    async setActiveChat(input: { identityId: string; conversationId: string; source: 'reply_tap' | 'swipe' | 'pick' }) {
      await client.rpc('whatsapp_set_active_chat', {
        p_identity_id: input.identityId,
        p_conversation_id: input.conversationId,
        p_source: input.source,
      });
    },

    async recordOutcome(input: {
      identityId: string | null;
      messageId?: string | null;
      outcome: string;
      route?: string | null;
      conversationId?: string | null;
      errorCode?: string | null;
    }) {
      await client.rpc('whatsapp_record_inbound_outcome', {
        p_identity_id: input.identityId,
        p_message_id: input.messageId ?? null,
        p_outcome: input.outcome,
        p_route: input.route ?? null,
        p_conversation_id: input.conversationId ?? null,
        p_error_code: input.errorCode ?? null,
      });
    },

    async declineLead(input: { identityId: string; leadId: string }) {
      const { data, error } = await client.rpc('whatsapp_vendor_decline_lead', {
        p_identity_id: input.identityId,
        p_lead_id: input.leadId,
      });
      if (error) {
        log({ event: 'lead_decline_error', code: error.code ?? 'unknown' });
        return { status: 'failed' as const };
      }
      const status = (data as { status?: string } | null)?.status;
      return { status: status === 'declined' ? ('declined' as const) : ('closed' as const) };
    },

    async isRelayRefused(body: string) {
      const { data, error } = await client.rpc('relay_text_refused', { p_body: body });
      if (error) log({ event: 'relay_precheck_error', code: error.code ?? 'unknown' });
      return data === true;
    },

    async relayAskMessage(input: {
      requestId: string;
      vendorProfileId: string;
      body: string;
      senderRole: 'buyer' | 'vendor';
    }) {
      const { data, error } = await relayWithUndo('ask', {
        request_id: input.requestId, vendor_profile_id: input.vendorProfileId, body: input.body, sender_role: input.senderRole,
      }, () => client.rpc('service_relay_ask_message', {
        p_request_id: input.requestId,
        p_vendor_profile_id: input.vendorProfileId,
        p_body: input.body,
        p_sender_role: input.senderRole,
        p_channel: 'whatsapp',
      }));
      if (error) {
        return { ok: false as const, error: error.message, message: error.message };
      }
      const row = data as {
        ok?: boolean;
        conversation_id?: string;
        send?: { filtered?: boolean; message_id?: string };
        undo?: RelayUndo;
        error?: string;
        message?: string;
      } | null;
      if (!row?.ok || !row.conversation_id) {
        return {
          ok: false as const,
          error: row?.error ?? 'relay_failed',
          message: row?.message ?? 'Could not relay that message.',
        };
      }
      return {
        ok: true as const,
        conversationId: String(row.conversation_id),
        filtered: Boolean(row.send?.filtered),
        ...(row.send?.message_id ? { messageId: String(row.send.message_id) } : {}),
        ...(row.undo ? { undo: row.undo } : {}),
      };
    },

    async resolveAssistSuggestion(input: {
      suggestionId: string;
      action: 'send' | 'edit' | 'skip';
      editedBody?: string | null;
      skipReason?: string | null;
    }) {
      const { data, error } = await client.rpc('buyer_resolve_assist_suggestion', {
        p_suggestion_id: input.suggestionId,
        p_action: input.action,
        p_edited_body: input.editedBody ?? null,
        p_skip_reason: input.skipReason ?? null,
        p_via: 'whatsapp',
      });
      if (error) {
        return { ok: false as const, error: error.message, message: error.message };
      }
      const row = data as {
        ok?: boolean;
        sent?: boolean;
        body?: string;
        error?: string;
        message?: string;
      } | null;
      if (!row?.ok) {
        return {
          ok: false as const,
          error: row?.error ?? 'resolve_failed',
          message: row?.message ?? row?.error ?? 'Could not update that draft.',
        };
      }
      return {
        ok: true as const,
        sent: Boolean(row.sent),
        body: typeof row.body === 'string' ? row.body : undefined,
      };
    },

    async resolveQuoteVendor(input: { requestId: string; quoteId: string }) {
      const { data, error } = await client
        .from('quotes')
        .select('vendor_profile_id')
        .eq('id', input.quoteId)
        .eq('request_id', input.requestId)
        .maybeSingle();
      if (error || !data?.vendor_profile_id) {
        return null;
      }
      return { vendorProfileId: String(data.vendor_profile_id) };
    },

    async resolveLeadContext(input: { leadId?: string | null; identityId: string }) {
      if (input.leadId) {
        const { data } = await client
          .from('vendor_leads')
          .select('id, request_id, vendor_profile_id')
          .eq('id', input.leadId)
          .maybeSingle();
        if (data?.request_id && data.vendor_profile_id) {
          return {
            leadId: String(data.id),
            requestId: String(data.request_id),
            vendorProfileId: String(data.vendor_profile_id),
          };
        }
      }
      const { data: link } = await client
        .from('vendor_whatsapp_links')
        .select('vendor_profile_id')
        .eq('identity_id', input.identityId)
        .maybeSingle();
      if (!link?.vendor_profile_id) {
        return null;
      }
      const { data: lead } = await client
        .from('vendor_leads')
        .select('id, request_id, vendor_profile_id')
        .eq('vendor_profile_id', link.vendor_profile_id)
        .in('status', ['pending_send', 'sent', 'viewed', 'questioned', 'quoted'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!lead?.request_id) {
        return null;
      }
      return {
        leadId: String(lead.id),
        requestId: String(lead.request_id),
        vendorProfileId: String(lead.vendor_profile_id),
      };
    },

    async listOpenVendorLeads(identityId: string) {
      const { data: link } = await client
        .from('vendor_whatsapp_links')
        .select('vendor_profile_id')
        .eq('identity_id', identityId)
        .maybeSingle();
      if (!link?.vendor_profile_id) {
        return [];
      }
      const { data } = await client
        .from('vendor_leads')
        .select('id, request_id, lead_ref, payload')
        .eq('vendor_profile_id', link.vendor_profile_id)
        .in('status', ['pending_send', 'sent', 'viewed', 'questioned', 'quoted'])
        .order('created_at', { ascending: false })
        .limit(5);
      return (data ?? []).map((row: Record<string, unknown>, index: number) => {
        const payload = (row.payload ?? {}) as Record<string, unknown>;
        const summary =
          typeof payload.summary === 'string' ? payload.summary : String(row.lead_ref ?? '');
        return {
          leadId: String(row.id),
          requestId: String(row.request_id),
          label: summary.slice(0, 20) || `Lead ${index + 1}`,
        };
      });
    },

    async routeVendorInbound(input: {
      identityId: string;
      body: string;
      leadId?: string | null;
      requestId?: string | null;
    }) {
      const context: Record<string, unknown> = {};
      if (input.leadId) context.lead_id = input.leadId;
      if (input.requestId) context.request_id = input.requestId;
      const { data, error } = await relayWithUndo('lead', { identity_id: input.identityId, body: input.body, context }, () => client.rpc('conversation_route_vendor_inbound', {
        p_identity_id: input.identityId,
        p_body: input.body,
        p_context: context,
      }));
      if (error || !data || typeof data !== 'object') {
        return { status: 'unrouted' as const, reason: error?.message ?? 'rpc_failed' };
      }
      const row = data as {
        status?: string;
        conversation_id?: string;
        options?: Array<{ lead_id: string; label?: string; lead_ref?: string }>;
        prompt?: string;
        reason?: string;
      };
      if (row.status === 'ambiguous') {
        return {
          status: 'ambiguous' as const,
          options: row.options ?? [],
          prompt: row.prompt,
        };
      }
      if (row.status === 'attached') {
        const { message: sent, undo, undo_message_id: messageId } = data as {
          message?: { ok?: boolean; error?: string; send?: { filtered?: boolean } }; undo?: RelayUndo; undo_message_id?: string;
        };
        return {
          status: 'attached' as const,
          conversationId: row.conversation_id,
          refused: sent?.ok === false && sent.error === 'moderator_blocked',
          filtered: Boolean(sent?.send?.filtered),
          ...(undo && messageId ? { undo, messageId } : {}),
        };
      }
      return { status: 'unrouted' as const, reason: row.reason };
    },

    async recordUsageEvent(input: {
      identityId: string;
      threadId: string;
      messageKind: string;
    }) {
      await client.from('whatsapp_usage_events').insert({
        whatsapp_identity_id: input.identityId,
        thread_id: input.threadId,
        message_kind: input.messageKind,
      });
    },

    async upsertIdentity(input: {
      phoneE164: string;
      phoneHash: string | null;
      userIdHash: string | null;
      userIdSealed: string | null;
      waProfileName?: string;
      inboundAt: string;
    }) {
      const { data, error } = await client.rpc('whatsapp_identity_ensure', {
        p_phone_e164: input.phoneE164,
        p_phone_hash: input.phoneHash,
        p_profile_name: input.waProfileName ?? null,
        p_inbound_at: input.inboundAt,
        p_consent_version: OPTIN_VERSION,
        p_bsuid_hash: input.userIdHash,
        p_bsuid_sealed: input.userIdSealed,
      });
      const row = (data ?? null) as { identity?: Record<string, unknown>; created?: boolean } | null;
      if (error || !row?.identity) throw new Error(error?.message ?? 'identity_ensure_failed');
      return { identity: asIdentity(row.identity), created: row.created === true };
    },

    async senderKey(userIdHash: string) {
      const { data, error } = await client.rpc('whatsapp_sender_key', { p_bsuid_hash: userIdHash });
      if (error) throw new Error(error.message);
      return typeof data === 'string' ? data : null;
    },

    async ensureBuyer(identityId: string, displayName: string) {
      const { data, error } = await client.rpc('whatsapp_buyer_ensure', {
        p_identity_id: identityId,
        p_display_name: displayName || '',
      });
      if (error || typeof data !== 'string') throw new Error(error?.message ?? 'buyer_ensure_failed');
      return data;
    },

    async recordConsent(identityId: string) {
      await client.from('whatsapp_identity_consents').upsert(
        {
          identity_id: identityId,
          type: 'whatsapp_optin',
          version: OPTIN_VERSION,
          granted: true,
          granted_at: new Date().toISOString(),
          source: 'inbound_message',
        },
        { onConflict: 'identity_id,type,version' },
      );

      await client
        .from('whatsapp_identities')
        .update({
          opted_in_at: new Date().toISOString(),
          consent_version: OPTIN_VERSION,
        })
        .eq('id', identityId)
        .is('opted_in_at', null);
    },

    async setOptOut(identityId: string, at: string) {
      await client.from('whatsapp_identities').update({ opted_out_at: at }).eq('id', identityId);
    },

    async setOptIn(identityId: string, at: string) {
      await client
        .from('whatsapp_identities')
        .update({ opted_in_at: at, opted_out_at: null })
        .eq('id', identityId);
    },

    async findOrCreateThread(identityId: string) {
      const existing = await client
        .from('threads')
        .select('id, human_controlled, human_controlled_by, party_role, request_id')
        .eq('whatsapp_identity_id', identityId)
        .eq('channel', 'whatsapp')
        .eq('status', 'open')
        .maybeSingle();
      if (existing.data?.id) {
        return {
          id: String(existing.data.id),
          humanControlled: Boolean(existing.data.human_controlled),
          staffHeld: Boolean(existing.data.human_controlled && existing.data.human_controlled_by && existing.data.party_role !== 'vendor'),
          requestId: requestUuid(existing.data.request_id),
        };
      }

      const inserted = await client
        .from('threads')
        .insert({
          request_id: `wa-pending:${identityId}`,
          channel: 'whatsapp',
          whatsapp_identity_id: identityId,
          status: 'open',
          human_controlled: false,
        })
        .select('id, human_controlled')
        .single();
      if (inserted.error) {
        const again = await client
          .from('threads')
          .select('id, human_controlled, human_controlled_by, party_role, request_id')
          .eq('whatsapp_identity_id', identityId)
          .eq('channel', 'whatsapp')
          .eq('status', 'open')
          .maybeSingle();
        if (again.data?.id) {
          return {
            id: String(again.data.id),
            humanControlled: Boolean(again.data.human_controlled),
            staffHeld: Boolean(again.data.human_controlled && again.data.human_controlled_by && again.data.party_role !== 'vendor'),
            requestId: requestUuid(again.data.request_id),
          };
        }
        throw new Error(inserted.error.message);
      }
      return {
        id: String(inserted.data.id),
        humanControlled: Boolean(inserted.data.human_controlled),
        requestId: null,
      };
    },

    async setHumanControlled(
      threadId: string,
      controlled: boolean,
      adminUserId?: string | null,
    ) {
      await client
        .from('threads')
        .update({
          human_controlled: controlled,
          human_controlled_at: controlled ? new Date().toISOString() : null,
          human_controlled_by: controlled ? adminUserId ?? null : null,
          desk_status: controlled ? 'needs_human' : 'bot_active',
          needs_reply: controlled,
          updated_at: new Date().toISOString(),
        })
        .eq('id', threadId);

      await client.from('whatsapp_admin_actions').insert({
        thread_id: threadId,
        admin_user_id: adminUserId ?? null,
        action: controlled ? 'human_takeover' : 'bot_resume',
        meta: {},
      });
    },

    async markThreadInbound(input: {
      threadId: string;
      inboundAt: string;
      humanControlled: boolean;
    }) {
      await client
        .from('threads')
        .update({
          last_inbound_at: input.inboundAt,
          needs_reply: input.humanControlled ? true : false,
          desk_status: input.humanControlled ? 'needs_human' : 'bot_active',
          updated_at: new Date().toISOString(),
        })
        .eq('id', input.threadId);
    },

    async notifyHumanHandoff(input: { threadId: string; identityId: string }) {
      await client.from('whatsapp_admin_actions').insert({
        thread_id: input.threadId,
        action: 'human_requested',
        meta: { identity_id: input.identityId },
      });
      log({ event: 'human_handoff', threadId: input.threadId });
    },

    async createRequestStub(input: {
      categorySlug: string;
      areaSlug: string;
      whatsappBuyerId: string;
      whatsappIdentityId: string;
      buyerUserId: string | null;
      threadId: string;
    }) {
      let buyerUserId = input.buyerUserId;
      if (!buyerUserId) {
        const linked = await client
          .from('whatsapp_identities')
          .select('user_id')
          .eq('id', input.whatsappIdentityId)
          .maybeSingle();
        if (linked.data?.user_id) {
          buyerUserId = String(linked.data.user_id);
        }
      }

      const idempotencyKey = `wa-stub:${input.threadId}:${input.categorySlug}:${input.areaSlug}`;
      const created = await client.rpc('request_create_stub', {
        p_channel: 'whatsapp',
        p_buyer_user_id: buyerUserId,
        p_whatsapp_buyer_id: input.whatsappBuyerId,
        p_whatsapp_identity_id: input.whatsappIdentityId,
        p_category_slug: input.categorySlug,
        p_area_slug: input.areaSlug,
        p_idempotency_key: idempotencyKey,
      });

      const result = created.data as { request_id?: unknown; request_ref?: unknown } | null;
      if (created.error || typeof result?.request_id !== 'string') {
        log({ event: 'create_stub_failed', code: created.error?.message?.slice(0, 80) ?? 'no_result' });
        return { ok: false as const };
      }

      await client
        .from('threads')
        .update({ request_id: result.request_id })
        .eq('id', input.threadId);

      return {
        ok: true as const,
        request: {
          id: result.request_id,
          requestRef: typeof result.request_ref === 'string' ? result.request_ref : '',
          summary: `${input.categorySlug} request (pending service details)`,
        },
      };
    },

    async agentModes() {
      // Any failure counts as off.
      const [assist, autopilot] = await Promise.all([
        client.rpc('assist_enabled'),
        client.rpc('autopilot_enabled'),
      ]);
      return {
        assist: !assist.error && assist.data === true,
        autopilot: !autopilot.error && autopilot.data === true,
      };
    },

    async createRequestFromCapture(input: {
      draft: {
        categorySlug: string | null;
        typeSlug: string | null;
        items: Array<{ serviceSlug: string; quantity: number | null }>;
        startDate: string | null;
        stateSlug: string | null;
        locationSlug: string | null;
        budgetMaxMinor: number | null;
        involvement: 'match' | 'relay' | 'assist' | 'autopilot' | null;
      };
      whatsappBuyerId: string;
      whatsappIdentityId: string;
      buyerUserId: string | null;
      threadId: string;
      savedRequestId?: string | null;
    }) {
      const { buildCreateRequestRow, canCreateStub } = await import('./create-request.ts');

      // The same service the app uses. It checks the payload against the published catalog, writes
      // the request, its items, its mission and its events, and dedupes a repeat ask.
      const row = buildCreateRequestRow({
        draft: input.draft,
        whatsappBuyerId: input.whatsappBuyerId,
        whatsappIdentityId: input.whatsappIdentityId,
        buyerUserId: input.buyerUserId,
      });
      if (!row) {
        // Category and area are known but something is missing. A number with no account keeps what there is, waiting;
        // for a linked account nothing is saved until the answer completes it.
        if (canCreateStub(input.draft)) {
          let linkedUser = input.buyerUserId;
          if (!linkedUser) {
            const identity = await client.from('whatsapp_identities').select('user_id').eq('id', input.whatsappIdentityId).maybeSingle();
            linkedUser = identity.data?.user_id ? String(identity.data.user_id) : null;
          }
          if (linkedUser || input.savedRequestId) {
            return {
              ok: true as const,
              needsClarification: true,
              request: { id: input.savedRequestId ?? '', requestRef: '', summary: '' },
            };
          }
          const stubResult = await this.createRequestStub({
            categorySlug: input.draft.categorySlug!,
            areaSlug: input.draft.locationSlug!,
            whatsappBuyerId: input.whatsappBuyerId,
            whatsappIdentityId: input.whatsappIdentityId,
            buyerUserId: null,
            threadId: input.threadId,
          });
          if (stubResult.ok) {
            return { ok: true as const, needsClarification: true, waiting: true, request: stubResult.request };
          }
        }
        return { ok: false as const, code: 'incomplete_draft' };
      }

      // One confirm tap per draft: same draft on the same thread replays.
      // Do not key only on threadId — buyers start a new ask on the same chat.
      const draftFingerprint = [
        input.draft.categorySlug ?? '',
        input.draft.typeSlug ?? '',
        input.draft.startDate ?? '',
        input.draft.locationSlug ?? '',
        input.draft.involvement ?? '',
        JSON.stringify(input.draft.items ?? []),
        String(input.draft.budgetMaxMinor ?? ''),
      ].join('|');
      const idempotencyKey = `wa-capture:${input.threadId}:${draftFingerprint}`;
      let buyerUserId = input.buyerUserId;
      if (!buyerUserId) {
        const linked = await client
          .from('whatsapp_identities')
          .select('user_id')
          .eq('id', input.whatsappIdentityId)
          .maybeSingle();
        if (linked.data?.user_id) {
          buyerUserId = String(linked.data.user_id);
        }
      }
      const created = await client.rpc('request_create', {
        p_channel: 'whatsapp',
        p_buyer_user_id: buyerUserId,
        p_whatsapp_buyer_id: input.whatsappBuyerId,
        p_whatsapp_identity_id: input.whatsappIdentityId,
        // A change to a saved request must not be answered with an earlier save of the same words.
        p_payload: input.savedRequestId ? { ...row.needPayload, waitingRequestId: input.savedRequestId } : row.needPayload,
        p_idempotency_key: input.savedRequestId ? null : idempotencyKey,
      });

      const result = created.data as { request_id?: unknown; request_ref?: unknown; waiting?: unknown } | null;
      if (created.error || typeof result?.request_id !== 'string') {
        const raw = created.error?.message ?? 'no_result';
        const code = raw.includes('plan_limit_reached')
          ? 'plan_limit_reached'
          : raw.includes('date_in_past')
            ? 'date_in_past'
            : raw.includes('feature_paused')
            ? 'feature_paused'
            : raw.slice(0, 80);
        log({ event: 'create_request_failed', code });
        return { ok: false as const, code };
      }

      await client
        .from('threads')
        .update({ request_id: result.request_id })
        .eq('id', input.threadId);

      // Prompt 84: open buyer hub chat and bind this WhatsApp thread + prior messages.
      try {
        await client.rpc('conversation_ensure_buyer_concierge', {
          p_request_id: result.request_id,
        });
        await client.rpc('conversation_attach_thread_message', {
          p_thread_id: input.threadId,
          p_message_id: null,
          p_identity_id: input.whatsappIdentityId,
        });
      } catch {
        log({ event: 'hub_attach_failed', threadId: input.threadId });
      }

      return {
        ok: true as const,
        waiting: result.waiting === true,
        request: {
          id: result.request_id,
          requestRef: typeof result.request_ref === 'string' ? result.request_ref : row.requestRef,
          summary: row.needPayload.summary,
        },
      };
    },

    async pendingWaitingConfirm(identityId: string) {
      const { data } = await client
        .from('requests')
        .select('id')
        .eq('whatsapp_identity_id', identityId)
        .eq('status', 'waiting_for_account')
        .not('waiting_asked_at', 'is', null)
        .not('buyer_user_id', 'is', null)
        .order('waiting_asked_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      return data?.id ? String(data.id) : null;
    },

    async confirmWaiting(input: { requestId: string; identityId: string; send: boolean }) {
      const { data, error } = await client.rpc('request_confirm_waiting', {
        p_request_id: input.requestId,
        p_identity_id: input.identityId,
        p_send: input.send,
      });
      const row = (data ?? {}) as { ok?: boolean; reason?: string; request_ref?: string };
      if (error) return { ok: false, reason: 'error' };
      return { ok: row.ok === true, reason: row.reason, requestRef: row.request_ref };
    },

    async persistCatalogGaps(input: {
      gaps: Array<{ term: string }>;
      identityId: string;
    }) {
      for (const gap of input.gaps) {
        await client.rpc('upsert_catalog_gap', {
          p_term: gap.term,
          p_suggestions: [],
          p_source: 'whatsapp',
          p_identity_id: input.identityId,
        });
      }
    },

    async markInboundVendorMode(wamid: string) {
      await client.from('messages').update({ party_mode: 'vendor' }).eq('channel_message_id', wamid);
    },

    async insertInboundMessage(input: {
      threadId: string;
      wamid: string;
      kind: string;
      body: string | null;
      mediaRef: Record<string, unknown> | null;
      metaTimestamp: string;
      filtered: boolean;
    }) {
      const hubConversationId = await hubConversationForThread(client, input.threadId);
      const inserted = await client
        .from('messages')
        .insert({
          thread_id: input.threadId,
          conversation_id: hubConversationId,
          sender_role: 'buyer',
          channel: 'whatsapp',
          direction: 'in',
          channel_message_id: input.wamid,
          kind: input.kind,
          body: input.body,
          media: input.mediaRef,
          meta_timestamp: input.metaTimestamp,
          filtered: input.filtered,
          status: 'received',
        })
        .select('id')
        .single();

      if (inserted.error) {
        if (inserted.error.code === '23505') {
          const existing = await client
            .from('messages')
            .select('id')
            .eq('channel_message_id', input.wamid)
            .maybeSingle();
          return { id: String(existing.data?.id ?? ''), inserted: false };
        }
        throw new Error(inserted.error.message);
      }

      const messageId = String(inserted.data.id);
      // Best-effort hub attach when the thread already maps to a request / binding.
      try {
        await client.rpc('conversation_attach_thread_message', {
          p_thread_id: input.threadId,
          p_message_id: messageId,
          p_identity_id: null,
        });
      } catch {
        // No conversation yet (pre-request capture) is expected.
      }
      if (!hubConversationId) {
        await syncThreadHubMessages(client, input.threadId);
      }

      // Prompt 85: rules-first concierge for status questions on a bound hub chat.
      const body = (input.body ?? '').trim();
      if (
        body &&
        /(any\s+update|status|how\s+far|my\s+request|quotes?|plumber|progress)/i.test(body)
      ) {
        try {
          const bound = await client
            .from('channel_bindings')
            .select('conversation_id')
            .eq('channel', 'whatsapp')
            .eq('external_id', input.threadId)
            .maybeSingle();
          const conversationId = bound.data?.conversation_id
            ? String(bound.data.conversation_id)
            : null;
          if (conversationId) {
            await client.rpc('agent_hub_concierge_turn', {
              p_conversation_id: conversationId,
              p_question: body,
              p_send: true,
            });
          }
        } catch {
          // Kill switch / takeover / unbound — leave capture flow alone.
        }
      }

      return { id: messageId, inserted: true };
    },

    async updateMessageBody(messageId: string, body: string) {
      const { error } = await client.from('messages').update({ body }).eq('id', messageId);
      if (error) {
        log({ event: 'message_body_update_failed' });
      }
    },

    async loadConversationState(threadId: string) {
      const { data } = await client
        .from('conversation_state')
        .select('state, schema_version, updated_at')
        .eq('thread_id', threadId)
        .maybeSingle();
      if (!data) return { session: null, schemaVersion: 1 };
      return {
        session: data.state ?? null,
        schemaVersion: Number(data.schema_version ?? 1),
        updatedAt: data.updated_at ? String(data.updated_at) : null,
      };
    },

    async saveConversationState(input: {
      threadId: string;
      session: unknown;
      draft: unknown;
      schemaVersion: number;
      expiresAt: string;
    }) {
      await client.from('conversation_state').upsert(
        {
          thread_id: input.threadId,
          state: input.session,
          draft: input.draft,
          schema_version: input.schemaVersion,
          expires_at: input.expiresAt,
        },
        { onConflict: 'thread_id' },
      );
    },

    async enqueueOutbox(input: {
      identityId: string;
      threadId: string;
      idempotencyKey: string;
      payload: Record<string, unknown>;
      status: 'queued' | 'shadow' | 'skipped';
    }) {
      const body =
        typeof input.payload.body === 'string'
          ? input.payload.body
          : typeof (input.payload as { text?: { body?: string } }).text?.body === 'string'
            ? (input.payload as { text: { body: string } }).text.body
            : '';

      let messageId: string | null = null;
      if (body) {
        const msgStatus =
          input.status === 'shadow'
            ? 'shadow'
            : input.status === 'skipped'
              ? 'skipped'
              : 'queued';
        const hubConversationId = await hubConversationForThread(client, input.threadId);
        const insertedMsg = await client
          .from('messages')
          .insert({
            thread_id: input.threadId,
            conversation_id: hubConversationId,
            sender_role: 'bot',
            party_mode: input.payload.party_mode === 'vendor' ? 'vendor' : null,
            channel: 'whatsapp',
            direction: 'out',
            kind: typeof input.payload.kind === 'string' ? input.payload.kind : 'text',
            body: String(body).slice(0, 4096),
            status: msgStatus,
            channel_message_id: `pending:${input.idempotencyKey}`,
          })
          .select('id')
          .single();
        if (!insertedMsg.error && insertedMsg.data?.id) {
          messageId = String(insertedMsg.data.id);
        }
        await syncThreadHubMessages(client, input.threadId);
      }

      const { error } = await client.from('whatsapp_outbox').insert({
        identity_id: input.identityId,
        thread_id: input.threadId,
        message_id: messageId,
        idempotency_key: input.idempotencyKey,
        payload: input.payload,
        status: input.status,
      });
      if (error) {
        if (error.code === '23505') return { inserted: false };
        throw new Error(error.message);
      }
      return { inserted: true };
    },

    async recordStatusEvent(event: {
      wamid: string;
      status: string;
      timestamp: number;
      errorCode?: string;
      errorTitle?: string;
    }) {
      const { error } = await client.from('message_status_events').insert({
        wamid: event.wamid,
        status: event.status,
        event_timestamp: new Date(event.timestamp * 1000).toISOString(),
        error_code: event.errorCode ?? null,
        error_title: event.errorTitle ?? null,
      });
      if (error) {
        if (error.code === '23505') return { inserted: false };
        throw new Error(error.message);
      }
      return { inserted: true };
    },

    async bumpInboundRate(identityId: string, limit: number) {
      const bucket = new Date();
      bucket.setUTCSeconds(0, 0);
      const bucketIso = bucket.toISOString();

      const existing = await client
        .from('whatsapp_inbound_rate')
        .select('*')
        .eq('identity_id', identityId)
        .eq('bucket_minute', bucketIso)
        .maybeSingle();

      if (!existing.data) {
        await client.from('whatsapp_inbound_rate').insert({
          identity_id: identityId,
          bucket_minute: bucketIso,
          message_count: 1,
          notice_sent: false,
        });
        return { allowed: true, noticeNeeded: false };
      }

      const nextCount = Number(existing.data.message_count) + 1;
      if (nextCount > limit) {
        const noticeNeeded = !existing.data.notice_sent;
        await client
          .from('whatsapp_inbound_rate')
          .update({ message_count: nextCount, notice_sent: true })
          .eq('identity_id', identityId)
          .eq('bucket_minute', bucketIso);
        return { allowed: false, noticeNeeded };
      }

      await client
        .from('whatsapp_inbound_rate')
        .update({ message_count: nextCount })
        .eq('identity_id', identityId)
        .eq('bucket_minute', bucketIso);
      return { allowed: true, noticeNeeded: false };
    },

    async markLinkOutSent(identityId: string, at: string) {
      await client
        .from('whatsapp_identities')
        .update({ link_out_sent_at: at })
        .eq('id', identityId);
    },

    async loadPlanState(userId: string | null) {
      if (!userId) return null;
      const { data, error } = await client.rpc('get_plan_state_for_user', {
        p_user_id: userId,
        p_mode: 'buyer',
      });
      if (error || !data || typeof data !== 'object') {
        log({
          event: 'load_plan_state_failed',
          code: error?.message?.slice(0, 80) ?? 'empty',
        });
        return null;
      }
      const row = data as Record<string, unknown>;
      const usage = (row.usage ?? {}) as Record<string, unknown>;
      const endsAt = typeof row.endsAt === 'string' ? row.endsAt : null;
      const startsAt = typeof row.startsAt === 'string' ? row.startsAt : null;
      if (!endsAt || !startsAt || typeof row.planId !== 'string') {
        return null;
      }
      return {
        userId: String(row.userId ?? userId),
        audience: 'buyer' as const,
        planId: String(row.planId),
        planVersion: Number(row.planVersion ?? 1) || 1,
        status: String(row.status ?? 'active') as 'active' | 'expired' | 'cancelled',
        startsAt,
        endsAt,
        usage: {
          requests: Number(usage.requests ?? 0) || 0,
          vendorContacts: Number(usage.vendorContacts ?? 0) || 0,
          relayedMessages: Number(usage.relayedMessages ?? 0) || 0,
          aiSuggestions: Number(usage.aiSuggestions ?? 0) || 0,
          whatsappMessages: Number(usage.whatsappMessages ?? 0) || 0,
          leadAlerts: Number(usage.leadAlerts ?? 0) || 0,
          chatMessages: Number(usage.chatMessages ?? 0) || 0,
        },
        bonusLeadAlerts: Number(row.bonusLeadAlerts ?? 0) || 0,
      };
    },

    async recordRefusedContact(input: { reason: 'reply_mode_off' | 'not_allowlisted'; stopPhone: string | null; stopUserIdHash?: string | null }) {
      const { error } = await client.rpc('whatsapp_record_refused', { p_reason: input.reason, p_stop_phone: input.stopPhone, p_stop_bsuid_hash: input.stopUserIdHash ?? null });
      if (error) log({ event: 'refused_count_failed', code: error.code ?? 'unknown' });
    },

    async clearWebhookPayloads(eventIds: string[]) {
      const { error } = await client.rpc('whatsapp_clear_webhook_payloads', { p_event_ids: eventIds });
      if (error) log({ event: 'webhook_payload_clear_failed', code: error.code ?? 'unknown' });
    },

    async markWebhookProcessed(eventIds: string[], errorCode?: string) {
      for (const id of eventIds) {
        await client
          .from('webhook_events')
          .update({
            processed_at: new Date().toISOString(),
            last_error_code: errorCode ?? null,
            attempts: 1,
          })
          .eq('id', id);
      }
    },

    log,
  };
}
