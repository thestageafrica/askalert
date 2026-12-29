import type { SupabaseClient } from '@supabase/supabase-js';
import type { AskAlertSupabase } from '@askalert/db';
import { authClient } from '../auth/supabase-auth';
import { parseChatPhotos } from './chat-photo';
import type { ChatPhoto } from './types';
import { peopleRefusal } from '../chat/chat-people';
import { webSupabaseEnabled } from '../supabase-browser';

function remote(client: AskAlertSupabase): SupabaseClient {
  return client as unknown as SupabaseClient;
}

function signedInClient(): AskAlertSupabase | null {
  return authClient();
}

export type HubMessage = {
  id: string;
  seq: number;
  sender_role: string;
  body: string;
  filtered: boolean;
  channel: string;
  created_at: string;
  photos: ChatPhoto[];
  notice: string | null;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

/** One page of messages, oldest first. beforeSeq null means the newest page. */
export async function fetchChatPage(conversationId: string, beforeSeq: number | null): Promise<{ messages: HubMessage[]; more: boolean } | { error: string }> {
  const client = signedInClient();
  if (!client) return { error: 'no_client' };
  const { data, error } = await remote(client).rpc('conversation_get_page', { p_conversation_id: conversationId, p_before_seq: beforeSeq });
  if (error) return { error: error.message };
  const page = data as { messages?: unknown; more?: unknown } | null;
  const rows = Array.isArray(page?.messages) ? page.messages : [];
  return {
    more: page?.more === true,
    messages: rows.map((row) => {
      const item = row as Record<string, unknown>;
      return {
        id: String(item.id),
        seq: Number(item.seq ?? 0),
        sender_role: String(item.sender_role ?? 'system'),
        body: String(item.body ?? ''),
        filtered: Boolean(item.filtered),
        channel: String(item.channel ?? 'app'),
        created_at: String(item.created_at ?? ''),
        photos: parseChatPhotos(item.photos),
        notice: typeof item.notice === 'string' && item.notice.length > 0 ? item.notice.slice(0, 200) : null,
      };
    }),
  };
}

/** Pins, archives or brings back one chat in this person's own list. */
export async function markChatInList(conversationId: string, mode: 'buyer' | 'vendor', mark: { pinned?: boolean; archived?: boolean }): Promise<boolean> {
  const client = signedInClient();
  if (!client) return false;
  const { error } = await remote(client).rpc('conversation_list_mark', {
    p_conversation_id: conversationId, p_mode: mode, p_pinned: mark.pinned ?? null, p_archived: mark.archived ?? null,
  });
  return !error;
}

/** What the sender reads when the chat refuses a message (payment outside AskAlert, contact details, instructions to the assistant). */
export const MESSAGE_REFUSED_COPY = "This message can't be sent. Please keep payments and contact details inside AskAlert.";

/** The refusal code the database returns in place of a message id. Everything else keeps its own handling. */
export function refusalCopy(code: unknown): string | undefined {
  return code === 'moderator_blocked' ? MESSAGE_REFUSED_COPY : undefined;
}

export async function sendConversationMessage(
  conversationId: string,
  body: string,
): Promise<{ ok: boolean; filtered?: boolean; error?: string; planBlocked?: boolean }> {
  const client = signedInClient();
  if (!client) {
    return { ok: false, error: 'no_client' };
  }
  const { data, error } = await remote(client).rpc('conversation_send', {
    p_conversation_id: conversationId,
    p_body: body,
    p_channel: 'in_app',
  });
  if (error) {
    const message = error.message ?? 'send_failed';
    const planBlocked = /plan_limit|entitlement/i.test(message);
    const closedMessage = closedChatMessage(message);
    return {
      ok: false,
      error: closedMessage ?? (planBlocked || /rate_limited/i.test(message) ? planBlockedMessage(message) : 'It did not send. Try again.'),
      planBlocked,
    };
  }
  const payload = data as { ok?: boolean; filtered?: boolean; error?: string } | null;
  const ok = Boolean(payload?.ok ?? true);
  const refused = ok ? undefined : refusalCopy(payload?.error);
  return { ok, filtered: Boolean(payload?.filtered), ...(refused ? { error: refused } : {}) };
}

/** The chat of a closed booking can be locked, read-only or limited; say which in plain words. */
function closedChatMessage(raw: string): string | null {
  const people = peopleRefusal(raw);
  if (people) return people;
  if (/chat_locked/i.test(raw)) return 'This chat is paused while an issue on the booking is being reviewed. You can still read it.';
  if (/chat_closed/i.test(raw)) return 'This chat is now read-only because the booking was closed more than 7 days ago.';
  if (/chat_restricted/i.test(raw)) {
    return 'This booking is closed. You can send the ready-made message from the booking page, or wait for the buyer to open the chat.';
  }
  return null;
}

function planBlockedMessage(raw: string): string {
  if (/rate_limited/i.test(raw)) {
    return 'You are sending too quickly. Wait a moment, then try again.';
  }
  return 'You have used your chat messages and your credit does not cover another. Top up or upgrade to carry on.';
}

export async function vendorAskQuestion(
  requestId: string,
  vendorProfileId: string,
  body: string,
): Promise<
  | { ok: true; conversationId: string; filtered?: boolean }
  | { ok: false; error: string; planBlocked?: boolean }
> {
  if (!webSupabaseEnabled() || !isUuid(requestId) || !isUuid(vendorProfileId)) {
    return { ok: false, error: 'Sign in with Supabase to ask the buyer.' };
  }
  const client = signedInClient();
  if (!client) {
    return { ok: false, error: 'Sign in to ask the buyer.' };
  }
  const { data, error } = await remote(client).rpc('vendor_ask_question', {
    p_request_id: requestId,
    p_vendor_profile_id: vendorProfileId,
    p_body: body,
  });
  if (error) {
    const message = error.message ?? 'ask_failed';
    const planBlocked = /plan_limit|entitlement|rate_limited/i.test(message);
    return { ok: false, error: planBlocked ? planBlockedMessage(message) : (closedChatMessage(message) ?? message), planBlocked };
  }
  const payload = data as {
    ok?: boolean;
    conversation_id?: string;
    error?: string;
    message?: string;
    send?: { filtered?: boolean };
  } | null;
  if (payload && payload.ok === false) {
    return {
      ok: false,
      error: refusalCopy(payload.error) ?? payload.message ?? payload.error ?? 'Could not send your question.',
      planBlocked: payload.error === 'plan_limit_reached' || payload.error === 'rate_limited',
    };
  }
  if (!payload?.conversation_id) {
    return { ok: false, error: 'Could not open the chat.' };
  }
  return {
    ok: true,
    conversationId: String(payload.conversation_id),
    filtered: Boolean(payload.send?.filtered),
  };
}

export async function reportConversationAbuse(
  conversationId: string,
  reason: string,
  messageId?: string,
): Promise<{ ok: boolean; error?: string }> {
  const client = signedInClient();
  if (!client) {
    return { ok: false, error: 'no_client' };
  }
  const { error } = await remote(client).rpc('conversation_report_abuse', {
    p_conversation_id: conversationId,
    p_reason: reason,
    p_message_id: messageId ?? null,
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function markConversationRead(conversationId: string, seq: number): Promise<void> {
  const client = signedInClient();
  if (!client) {
    return;
  }
  await remote(client).rpc('conversation_mark_read', {
    p_conversation_id: conversationId,
    p_seq: seq,
  });
}

export type HubConversationListItem = {
  id: string;
  requestId: string | null;
  bookingId: string | null;
  leadId: string | null;
  leadRef: string | null;
  kind: string;
  status: string;
  title: string;
  categorySlug: string | null;
  requestRef: string | null;
  vendorProfileId: string | null;
  lastBody: string | null;
  lastAt: string | null;
  unread: number;
};

/** Returned by hub_list_conversations(mode) — has counterpart_name instead of a parsed title. */
export type HubConversationItem = {
  id: string;
  kind: string;
  status: string;
  requestId: string | null;
  bookingId: string | null;
  leadId: string | null;
  leadRef: string | null;
  categorySlug: string | null;
  requestRef: string | null;
  counterpartName: string;
  /** Mode-scoped approved avatar URL for the peer (vendor photo / buyer photo / assistant). */
  counterpartAvatarUrl: string | null;
  vendorProfileId: string | null;
  lastBody: string | null;
  lastAt: string | null;
  unreadCount: number;
  myRole: 'buyer' | 'vendor';
  lastKind: 'image' | 'voice' | null;
  serviceSlug: string | null;
  stateChip: string | null;
  pinned: boolean;
  archived: boolean;
};

export type AssistSuggestionRow = {
  id: string;
  created_at: string;
  request_id: string | null;
  conversation_id: string;
  status: string;
  draft_body: string;
  final_body: string | null;
  skip_reason: string | null;
  amount_minor: number | null;
  model: string | null;
};

export async function listAssistSuggestions(
  conversationId: string,
  status = 'pending',
): Promise<{ suggestions: AssistSuggestionRow[] } | { error: string }> {
  const client = signedInClient();
  if (!client) {
    return { error: 'no_client' };
  }
  const { data, error } = await remote(client).rpc('buyer_list_assist_suggestions', {
    p_conversation_id: conversationId,
    p_status: status,
  });
  if (error) {
    return { error: error.message };
  }
  const payload = data as { suggestions?: unknown } | null;
  const rows = Array.isArray(payload?.suggestions) ? payload.suggestions : [];
  return {
    suggestions: rows.map((row) => {
      const item = row as Record<string, unknown>;
      return {
        id: String(item.id),
        created_at: String(item.created_at ?? ''),
        request_id: item.request_id ? String(item.request_id) : null,
        conversation_id: String(item.conversation_id),
        status: String(item.status ?? 'pending'),
        draft_body: String(item.draft_body ?? ''),
        final_body: item.final_body ? String(item.final_body) : null,
        skip_reason: item.skip_reason ? String(item.skip_reason) : null,
        amount_minor: item.amount_minor != null ? Number(item.amount_minor) : null,
        model: item.model ? String(item.model) : null,
      };
    }),
  };
}

export type AutopilotStatus = {
  active: boolean;
  control_state?: string;
  stop_reason?: string | null;
  estimated_credits?: number;
  credits_spent?: number;
  shortlist?: unknown;
  estimate?: {
    estimated_credits?: number;
    wallet_balance_minor?: number;
    message?: string;
    allowed?: boolean;
  };
};

export async function getAutopilotStatus(
  requestId: string,
): Promise<AutopilotStatus | { error: string }> {
  const client = signedInClient();
  if (!client) {
    return { error: 'no_client' };
  }
  const { data, error } = await remote(client).rpc('buyer_get_autopilot_status', {
    p_request_id: requestId,
  });
  if (error) {
    return { error: error.message };
  }
  const payload = data as AutopilotStatus & { ok?: boolean } | null;
  if (!payload?.ok && payload?.active == null) {
    return { error: 'unavailable' };
  }
  return {
    active: Boolean(payload.active),
    control_state: payload.control_state,
    stop_reason: payload.stop_reason,
    estimated_credits: payload.estimated_credits,
    credits_spent: payload.credits_spent,
    shortlist: payload.shortlist,
    estimate: payload.estimate,
  };
}

export async function estimateAutopilotCost(
  requestId: string,
): Promise<
  | {
      ok: true;
      estimated_credits: number;
      wallet_balance_minor: number;
      message: string;
      allowed: boolean;
    }
  | { error: string }
> {
  const client = signedInClient();
  if (!client) {
    return { error: 'no_client' };
  }
  const { data, error } = await remote(client).rpc('buyer_estimate_autopilot_cost', {
    p_request_id: requestId,
  });
  if (error) {
    return { error: error.message };
  }
  const payload = data as {
    ok?: boolean;
    estimated_credits?: number;
    wallet_balance_minor?: number;
    message?: string;
    allowed?: boolean;
  } | null;
  return {
    ok: true,
    estimated_credits: Number(payload?.estimated_credits ?? 0),
    wallet_balance_minor: Number(payload?.wallet_balance_minor ?? 0),
    message: String(payload?.message ?? ''),
    allowed: Boolean(payload?.allowed),
  };
}

export async function confirmAutopilot(input: {
  requestId: string;
  settings?: Record<string, unknown>;
  confirm: boolean;
}): Promise<{ ok: boolean; error?: string; needsConfirmation?: boolean; message?: string }> {
  const client = signedInClient();
  if (!client) {
    return { ok: false, error: 'no_client' };
  }
  const { data, error } = await remote(client).rpc('buyer_confirm_autopilot', {
    p_request_id: input.requestId,
    p_settings: input.settings ?? {},
    p_confirm: input.confirm,
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  const payload = data as {
    ok?: boolean;
    needs_confirmation?: boolean;
    message?: string;
    code?: string;
  } | null;
  if (!payload?.ok) {
    return { ok: false, error: payload?.message ?? payload?.code ?? 'Could not start Autopilot.' };
  }
  return {
    ok: true,
    needsConfirmation: Boolean(payload.needs_confirmation),
    message: payload.message,
  };
}

export async function controlAutopilot(input: {
  requestId: string;
  action: 'pause' | 'resume' | 'stop' | 'take_over_vendor' | 'take_over_all' | 'hand_back';
  vendorProfileId?: string;
}): Promise<{ ok: boolean; error?: string; controlState?: string; summary?: string; vendorLine?: string }> {
  const client = signedInClient();
  if (!client) {
    return { ok: false, error: 'no_client' };
  }
  const { data, error } = await remote(client).rpc('buyer_autopilot_control', {
    p_request_id: input.requestId,
    p_action: input.action,
    p_vendor_profile_id: input.vendorProfileId ?? null,
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  const payload = data as {
    ok?: boolean;
    message?: string;
    control_state?: string;
    summary?: string;
    vendor_line?: string;
  } | null;
  if (!payload?.ok) {
    return { ok: false, error: payload?.message ?? 'Could not update Autopilot.' };
  }
  return {
    ok: true,
    controlState: payload.control_state,
    summary: payload.summary,
    vendorLine: payload.vendor_line,
  };
}

export async function resolveAssistSuggestion(input: {
  suggestionId: string;
  action: 'send' | 'edit' | 'skip';
  editedBody?: string;
  skipReason?: string;
}): Promise<{ ok: boolean; error?: string; sent?: boolean }> {
  const client = signedInClient();
  if (!client) {
    return { ok: false, error: 'no_client' };
  }
  const { data, error } = await remote(client).rpc('buyer_resolve_assist_suggestion', {
    p_suggestion_id: input.suggestionId,
    p_action: input.action,
    p_edited_body: input.editedBody ?? null,
    p_skip_reason: input.skipReason ?? null,
    p_via: 'in_app',
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  const payload = data as { ok?: boolean; sent?: boolean; error?: string; message?: string } | null;
  if (!payload?.ok) {
    return {
      ok: false,
      error: payload?.message ?? payload?.error ?? 'Could not update that draft.',
    };
  }
  return { ok: true, sent: Boolean(payload.sent) };
}

export async function listConversationsForMe(): Promise<
  { conversations: HubConversationListItem[] } | { error: string }
> {
  if (!webSupabaseEnabled()) {
    return { error: 'unavailable' };
  }
  const client = signedInClient();
  if (!client) {
    return { error: 'no_client' };
  }
  const { data, error } = await remote(client).rpc('conversation_list_for_me');
  if (error) {
    return { error: error.message };
  }
  const rows = Array.isArray(data)
    ? data
    : typeof data === 'string'
      ? (JSON.parse(data) as unknown[])
      : [];
  return {
    conversations: rows.map((row) => {
      const item = row as Record<string, unknown>;
      const maxSeq = Number(item.max_seq ?? 0);
      const lastRead = Number(item.last_read_seq ?? 0);
      return {
        id: String(item.id),
        requestId: item.request_id ? String(item.request_id) : null,
        bookingId: item.booking_id ? String(item.booking_id) : null,
        leadId: item.lead_id ? String(item.lead_id) : null,
        leadRef: item.lead_ref ? String(item.lead_ref) : null,
        kind: String(item.kind ?? 'buyer_concierge'),
        status: String(item.status ?? 'open'),
        title: String(item.title ?? 'Conversation'),
        categorySlug: item.category_slug ? String(item.category_slug) : null,
        requestRef: item.request_ref ? String(item.request_ref) : null,
        vendorProfileId: item.vendor_profile_id ? String(item.vendor_profile_id) : null,
        lastBody: item.last_body ? String(item.last_body) : null,
        lastAt: item.last_at ? String(item.last_at) : null,
        unread: Math.max(0, maxSeq - lastRead),
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Mode-aware RPCs (Prompt 106B)
// ---------------------------------------------------------------------------

export async function hubListConversations(
  mode: 'buyer' | 'vendor',
): Promise<{ conversations: HubConversationItem[] } | { error: string }> {
  if (!webSupabaseEnabled()) return { error: 'unavailable' };
  const client = signedInClient();
  if (!client) return { error: 'no_client' };
  const { data, error } = await remote(client).rpc('hub_list_conversations', { p_mode: mode });
  if (error) return { error: error.message };
  const rows = Array.isArray(data)
    ? data
    : typeof data === 'string'
      ? (JSON.parse(data) as unknown[])
      : [];
  return {
    conversations: rows.map((row) => {
      const item = row as Record<string, unknown>;
      return {
        id: String(item.id),
        kind: String(item.kind ?? 'buyer_vendor'),
        status: String(item.status ?? 'open'),
        requestId: item.request_id ? String(item.request_id) : null,
        bookingId: item.booking_id ? String(item.booking_id) : null,
        leadId: item.lead_id ? String(item.lead_id) : null,
        leadRef: item.lead_ref ? String(item.lead_ref) : null,
        categorySlug: item.category_slug ? String(item.category_slug) : null,
        requestRef: item.request_ref ? String(item.request_ref) : null,
        counterpartName: String(item.counterpart_name ?? 'Conversation'),
        counterpartAvatarUrl: item.counterpart_avatar_url
          ? String(item.counterpart_avatar_url)
          : null,
        vendorProfileId: item.vendor_profile_id ? String(item.vendor_profile_id) : null,
        lastBody: item.last_body ? String(item.last_body) : null,
        lastAt: item.last_at ? String(item.last_at) : null,
        unreadCount: Number(item.unread_count ?? 0),
        myRole: (item.my_role === 'vendor' ? 'vendor' : 'buyer') as 'buyer' | 'vendor',
        lastKind: item.last_kind === 'image' || item.last_kind === 'voice' ? item.last_kind : null,
        serviceSlug: item.service_slug ? String(item.service_slug) : null,
        stateChip: item.state_chip ? String(item.state_chip) : null,
        pinned: item.pinned === true,
        archived: item.archived === true,
      };
    }),
  };
}

export async function hubUnreadTotal(mode: 'buyer' | 'vendor'): Promise<number> {
  if (!webSupabaseEnabled()) return 0;
  const client = signedInClient();
  if (!client) return 0;
  const { data, error } = await remote(client).rpc('hub_unread_total', { p_mode: mode });
  if (error) return 0;
  return Number(data ?? 0);
}

export async function hubMarkRead(
  conversationId: string,
  role: 'buyer' | 'vendor',
): Promise<void> {
  if (!webSupabaseEnabled()) return;
  const client = signedInClient();
  if (!client) return;
  await remote(client).rpc('hub_mark_read', {
    p_conversation_id: conversationId,
    p_role: role,
  });
}

