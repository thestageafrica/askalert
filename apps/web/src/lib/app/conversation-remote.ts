import type { SupabaseClient } from '@supabase/supabase-js';
import type { AskAlertSupabase } from '@askalert/db';
import { authClient } from '../auth/supabase-auth';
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
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export async function ensureBuyerVendorConversation(
  requestId: string,
  vendorProfileId: string,
): Promise<{ conversationId: string } | { error: string }> {
  if (!webSupabaseEnabled() || !isUuid(requestId) || !isUuid(vendorProfileId)) {
    return { error: 'unavailable' };
  }
  const client = signedInClient();
  if (!client) {
    return { error: 'no_client' };
  }
  const { data, error } = await remote(client).rpc('conversation_ensure_buyer_vendor', {
    p_request_id: requestId,
    p_vendor_profile_id: vendorProfileId,
  });
  if (error) {
    return { error: error.message };
  }
  const payload = data as { conversation_id?: string } | null;
  if (!payload?.conversation_id) {
    return { error: 'no_conversation' };
  }
  return { conversationId: String(payload.conversation_id) };
}

export async function fetchConversationMessages(
  conversationId: string,
  afterSeq = 0,
): Promise<{ messages: HubMessage[] } | { error: string }> {
  const client = signedInClient();
  if (!client) {
    return { error: 'no_client' };
  }
  const { data, error } = await remote(client).rpc('conversation_get_messages', {
    p_conversation_id: conversationId,
    p_after_seq: afterSeq,
  });
  if (error) {
    return { error: error.message };
  }
  const rows = Array.isArray(data) ? data : [];
  return {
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
      };
    }),
  };
}

export async function sendConversationMessage(
  conversationId: string,
  body: string,
): Promise<{ ok: boolean; filtered?: boolean; error?: string }> {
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
    return { ok: false, error: error.message };
  }
  const payload = data as { ok?: boolean; filtered?: boolean } | null;
  return { ok: Boolean(payload?.ok ?? true), filtered: Boolean(payload?.filtered) };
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
  kind: string;
  title: string;
  categorySlug: string | null;
  requestRef: string | null;
  vendorProfileId: string | null;
  lastBody: string | null;
  lastAt: string | null;
  unread: number;
};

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
        kind: String(item.kind ?? 'buyer_concierge'),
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