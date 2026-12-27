import { adminBrowserClient, adminSupabaseEnabled } from './supabase-browser';
import {
  mergeMessagesById,
  mergeThreadsById,
  type DeskMessage,
  type DeskThread,
} from './whatsapp-desk';

export type LiveWhatsAppThread = DeskThread & {
  identityLastInboundAt: string | null;
};

export type LiveWhatsAppMessage = DeskMessage;

type LooseClient = {
  from: (table: string) => {
    select: (columns: string, opts?: { count?: 'exact'; head?: boolean }) => {
      eq: (column: string, value: unknown) => LooseBuilder;
      in: (column: string, values: string[]) => LooseBuilder;
      gte: (column: string, value: string) => LooseBuilder;
      order: (column: string, opts: { ascending: boolean }) => LooseBuilder;
      limit: (n: number) => LooseBuilder;
      maybeSingle: () => Promise<{
        data: Record<string, unknown> | null;
        error: { message: string } | null;
        count?: number | null;
      }>;
    } & PromiseLike<{
      data: Record<string, unknown>[] | null;
      error: { message: string } | null;
      count?: number | null;
    }>;
  };
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
};

type LooseBuilder = {
  eq: (column: string, value: unknown) => LooseBuilder;
  in: (column: string, values: string[]) => LooseBuilder;
  gte: (column: string, value: string) => LooseBuilder;
  order: (column: string, opts: { ascending: boolean }) => LooseBuilder;
  limit: (n: number) => LooseBuilder;
  maybeSingle: () => Promise<{
    data: Record<string, unknown> | null;
    error: { message: string } | null;
    count?: number | null;
  }>;
} & PromiseLike<{
  data: Record<string, unknown>[] | null;
  error: { message: string } | null;
  count?: number | null;
}>;

function asClient(): LooseClient | null {
  const client = adminBrowserClient();
  return client as unknown as LooseClient | null;
}

function mapThread(row: Record<string, unknown>): LiveWhatsAppThread {
  const tagsRaw = row.tags;
  const tags = Array.isArray(tagsRaw)
    ? tagsRaw.map((t) => String(t))
    : [];
  return {
    id: String(row.id),
    requestId: String(row.request_id ?? ''),
    humanControlled: Boolean(row.human_controlled),
    needsReply: Boolean(row.needs_reply),
    deskStatus: String(row.desk_status ?? 'bot_active'),
    deskSeq: Number(row.desk_seq ?? 0),
    lastInboundAt: row.last_inbound_at ? String(row.last_inbound_at) : null,
    updatedAt: String(row.updated_at ?? ''),
    phoneLast4: String(row.phone_last4 ?? '····').padStart(4, '·').slice(-4),
    profileName: row.profile_name ? String(row.profile_name) : null,
    captureStep: row.capture_step ? String(row.capture_step) : null,
    assignedTo: row.assigned_to ? String(row.assigned_to) : null,
    tags,
    partyRole: row.party_role ? String(row.party_role) : 'buyer',
    lastMessagePreview: row.last_message_preview
      ? String(row.last_message_preview)
      : null,
    lastMessageAt: row.last_message_at ? String(row.last_message_at) : null,
    lastMessageDirection: row.last_message_direction
      ? String(row.last_message_direction)
      : null,
    unreadCount: Number(row.unread_count ?? 0),
    waitingMs: Number(row.waiting_ms ?? 0),
    lastReadSeq: Number(row.last_read_seq ?? 0),
    identityLastInboundAt: row.identity_last_inbound_at
      ? String(row.identity_last_inbound_at)
      : null,
  };
}

function mapMessage(row: Record<string, unknown>): LiveWhatsAppMessage {
  return {
    id: String(row.id),
    threadId: String(row.thread_id),
    seq: Number(row.seq ?? 0),
    senderRole: String(row.sender_role ?? 'system'),
    authorAdminId: row.author_admin_id ? String(row.author_admin_id) : null,
    direction: row.direction ? String(row.direction) : null,
    kind: row.kind ? String(row.kind) : null,
    body: String(row.body ?? ''),
    status: String(row.status ?? 'received'),
    failReason: row.fail_reason ? String(row.fail_reason) : null,
    errorCode: row.error_code ? String(row.error_code) : null,
    retryable: Boolean(row.retryable),
    channelMessageId: row.channel_message_id ? String(row.channel_message_id) : null,
    createdAt: String(row.created_at ?? ''),
    isInternal: Boolean(row.is_internal),
  };
}

export type DeskPollResult = {
  ok: boolean;
  cursor: number;
  messageCursor: number;
  threadCursor: number;
  threads: LiveWhatsAppThread[];
  messages: LiveWhatsAppMessage[];
  counts: {
    needsHuman: number;
    humanActive: number;
    open: number;
    unassigned: number;
  };
  error: string | null;
};

async function markWaiting(client: LooseClient, threads: LiveWhatsAppThread[]): Promise<LiveWhatsAppThread[]> {
  if (threads.length === 0) return threads;
  const { data } = await client.rpc('admin_waiting_threads', { p_thread_ids: threads.map((t) => t.id) });
  const waiting = new Set(Array.isArray(data) ? data.map(String) : []);
  return threads.map((t) => ({ ...t, waitingForAccount: waiting.has(t.id) }));
}

export async function deskPoll(input: {
  sinceMessageSeq: number;
  sinceThreadSeq?: number;
  threadId?: string | null;
  /** When true, always return the latest thread list (up to limit). */
  refreshThreadList?: boolean;
}): Promise<DeskPollResult> {
  const empty = (error: string | null): DeskPollResult => ({
    ok: false,
    cursor: input.sinceMessageSeq,
    messageCursor: input.sinceMessageSeq,
    threadCursor: input.sinceThreadSeq ?? 0,
    threads: [],
    messages: [],
    counts: { needsHuman: 0, humanActive: 0, open: 0, unassigned: 0 },
    error,
  });

  if (!adminSupabaseEnabled()) {
    return empty('Supabase is not enabled in this admin build.');
  }
  const client = asClient();
  if (!client) {
    return empty('Supabase client unavailable. Sign in again.');
  }

  const sinceThread = input.refreshThreadList ? 0 : (input.sinceThreadSeq ?? 0);

  // Prefer dual-cursor signature; fall back to legacy 3-arg if migration pending.
  let data: unknown = null;
  let error: { message: string } | null = null;
  const dual = await client.rpc('desk_poll', {
    p_since_message_seq: input.sinceMessageSeq,
    p_since_thread_seq: sinceThread,
    p_thread_id: input.threadId ?? null,
    p_thread_list_limit: 40,
  });
  if (dual.error && /could not find|does not exist|function/i.test(dual.error.message)) {
    const legacy = await client.rpc('desk_poll', {
      p_since_seq: input.sinceMessageSeq,
      p_thread_id: input.threadId ?? null,
      p_thread_list_limit: 40,
    });
    data = legacy.data;
    error = legacy.error;
  } else {
    data = dual.data;
    error = dual.error;
  }

  if (error) {
    return empty(error.message);
  }

  const payload = (data ?? {}) as Record<string, unknown>;
  const threadsRaw = Array.isArray(payload.threads) ? payload.threads : [];
  const messagesRaw = Array.isArray(payload.messages) ? payload.messages : [];
  const countsRaw = (payload.counts ?? {}) as Record<string, unknown>;
  const messageCursor = Number(
    payload.messageCursor ?? payload.cursor ?? input.sinceMessageSeq,
  );
  const threadCursor = Number(payload.threadCursor ?? input.sinceThreadSeq ?? 0);

  return {
    ok: true,
    cursor: messageCursor,
    messageCursor,
    threadCursor,
    threads: await markWaiting(client, threadsRaw.map((row) => mapThread(row as Record<string, unknown>))),
    messages: messagesRaw.map((row) => mapMessage(row as Record<string, unknown>)),
    counts: {
      needsHuman: Number(countsRaw.needsHuman ?? 0),
      humanActive: Number(countsRaw.humanActive ?? 0),
      open: Number(countsRaw.open ?? 0),
      unassigned: Number(countsRaw.unassigned ?? 0),
    },
    error: null,
  };
}

export async function loadThreadMessages(input: {
  threadId: string;
  limit?: number;
  beforeSeq?: number | null;
}): Promise<{ messages: LiveWhatsAppMessage[]; error: string | null }> {
  const client = asClient();
  if (!client) return { messages: [], error: 'supabase_unavailable' };
  const { data, error } = await client.rpc('desk_thread_messages', {
    p_thread_id: input.threadId,
    p_limit: input.limit ?? 50,
    p_before_seq: input.beforeSeq ?? null,
  });
  if (error) return { messages: [], error: error.message };
  const payload = (data ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(payload.messages) ? payload.messages : [];
  return {
    messages: rows.map((row) => mapMessage(row as Record<string, unknown>)),
    error: null,
  };
}

export async function loadApprovedTemplates(): Promise<
  Array<{ id: string; name: string; body: string }>
> {
  const client = asClient();
  if (!client) return [];
  const { data, error } = await client
    .from('whatsapp_templates')
    .select('id, name, body, status')
    .eq('status', 'approved')
    .order('name', { ascending: true });
  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    body: String(row.body ?? ''),
  }));
}

/** The server's refusal of a role that may only read, in the words used elsewhere. */
export const deskError = (message: string): string => (/read_only/.test(message) ? 'Ask a super admin' : message);

export async function takeoverHubConversationForThread(threadId: string): Promise<void> {
  const client = asClient();
  if (!client) return;
  const { data, error } = await client
    .from('channel_bindings')
    .select('conversation_id')
    .eq('thread_id', threadId)
    .limit(1)
    .maybeSingle();
  if (error || !data?.conversation_id) return;
  await client.rpc('conversation_takeover', {
    p_conversation_id: String(data.conversation_id),
  });
}

export async function takeoverWhatsAppThread(input: {
  threadId: string;
  controlled: boolean;
  replyBody?: string;
}): Promise<{ ok: boolean; error?: string; messageId?: string }> {
  const client = asClient();
  if (!client) return { ok: false, error: 'supabase_unavailable' };
  const { data, error } = await client.rpc('admin_whatsapp_takeover', {
    p_thread_id: input.threadId,
    p_controlled: input.controlled,
    p_reply_body: input.replyBody ?? null,
  });
  if (error) return { ok: false, error: deskError(error.message) };
  const payload = data as { ok?: boolean; message_id?: string } | null;
  const result = {
    ok: Boolean(payload?.ok ?? true),
    messageId: payload?.message_id ? String(payload.message_id) : undefined,
  };
  if (result.ok && input.controlled) {
    await takeoverHubConversationForThread(input.threadId);
  }
  return result;
}

export async function replyWhatsAppThread(input: {
  threadId: string;
  body: string;
}): Promise<{ ok: boolean; error?: string; messageId?: string }> {
  const client = asClient();
  if (!client) return { ok: false, error: 'supabase_unavailable' };
  const { data, error } = await client.rpc('admin_whatsapp_reply', {
    p_thread_id: input.threadId,
    p_body: input.body,
  });
  if (error) return { ok: false, error: deskError(error.message) };
  const payload = data as { ok?: boolean; message_id?: string } | null;
  return {
    ok: Boolean(payload?.ok ?? true),
    messageId: payload?.message_id ? String(payload.message_id) : undefined,
  };
}

export type WhatsAppHealthSnapshot = {
  ok: boolean;
  ops?: {
    lastWebhookAt?: string | null;
    outboxFailed24h?: number;
    outboxSent24h?: number;
    deadLetterCount?: number;
  };
  error?: string;
};

export async function loadWhatsAppOpsSummary(): Promise<WhatsAppHealthSnapshot> {
  if (!adminSupabaseEnabled()) {
    return { ok: false, error: 'supabase_disabled' };
  }
  const client = asClient();
  if (!client) return { ok: false, error: 'supabase_unavailable' };

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const [webhook, failed, sent, dead] = await Promise.all([
    client
      .from('webhook_events')
      .select('received_at')
      .eq('source', 'whatsapp')
      .order('received_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    client
      .from('whatsapp_outbox')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'failed')
      .gte('created_at', since),
    client
      .from('whatsapp_outbox')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'sent')
      .gte('created_at', since),
    client.from('job_dead_letters').select('id', { count: 'exact', head: true }),
  ]);

  return {
    ok: true,
    ops: {
      lastWebhookAt: webhook.data?.received_at
        ? String(webhook.data.received_at)
        : null,
      outboxFailed24h: failed.count ?? 0,
      outboxSent24h: sent.count ?? 0,
      deadLetterCount: dead.count ?? 0,
    },
  };
}

export async function assignWhatsAppThread(input: {
  threadId: string;
  assigneeId?: string | null;
}): Promise<{ ok: boolean; error?: string; assignedTo?: string }> {
  const client = asClient();
  if (!client) return { ok: false, error: 'supabase_unavailable' };
  const { data, error } = await client.rpc('admin_whatsapp_assign', {
    p_thread_id: input.threadId,
    p_assignee: input.assigneeId ?? null,
  });
  if (error) return { ok: false, error: deskError(error.message) };
  const payload = data as { ok?: boolean; assigned_to?: string } | null;
  return {
    ok: Boolean(payload?.ok ?? true),
    assignedTo: payload?.assigned_to ? String(payload.assigned_to) : undefined,
  };
}

export async function resolveWhatsAppThread(input: {
  threadId: string;
  resolved?: boolean;
}): Promise<{ ok: boolean; error?: string; resolved?: boolean }> {
  const client = asClient();
  if (!client) return { ok: false, error: 'supabase_unavailable' };
  const { data, error } = await client.rpc('admin_whatsapp_resolve', {
    p_thread_id: input.threadId,
    p_resolved: input.resolved ?? true,
  });
  if (error) return { ok: false, error: deskError(error.message) };
  const payload = data as { ok?: boolean; resolved?: boolean } | null;
  return {
    ok: Boolean(payload?.ok ?? true),
    resolved: payload?.resolved,
  };
}

export async function noteWhatsAppThread(input: {
  threadId: string;
  body: string;
}): Promise<{ ok: boolean; error?: string; messageId?: string }> {
  const client = asClient();
  if (!client) return { ok: false, error: 'supabase_unavailable' };
  const { data, error } = await client.rpc('admin_whatsapp_note', {
    p_thread_id: input.threadId,
    p_body: input.body,
  });
  if (error) return { ok: false, error: deskError(error.message) };
  const payload = data as { ok?: boolean; message_id?: string } | null;
  return {
    ok: Boolean(payload?.ok ?? true),
    messageId: payload?.message_id ? String(payload.message_id) : undefined,
  };
}

export async function setWhatsAppTags(input: {
  threadId: string;
  tags: string[];
}): Promise<{ ok: boolean; error?: string; tags?: string[] }> {
  const client = asClient();
  if (!client) return { ok: false, error: 'supabase_unavailable' };
  const { data, error } = await client.rpc('admin_whatsapp_set_tags', {
    p_thread_id: input.threadId,
    p_tags: input.tags,
  });
  if (error) return { ok: false, error: deskError(error.message) };
  const payload = data as { ok?: boolean; tags?: string[] } | null;
  const tagsRaw = payload?.tags;
  return {
    ok: Boolean(payload?.ok ?? true),
    tags: Array.isArray(tagsRaw) ? tagsRaw.map((t) => String(t)) : undefined,
  };
}

export async function markWhatsAppThreadRead(input: {
  threadId: string;
  lastReadSeq?: number | null;
}): Promise<{ ok: boolean; error?: string; lastReadSeq?: number }> {
  const client = asClient();
  if (!client) return { ok: false, error: 'supabase_unavailable' };
  const { data, error } = await client.rpc('admin_whatsapp_mark_read', {
    p_thread_id: input.threadId,
    p_last_read_seq: input.lastReadSeq ?? null,
  });
  if (error) return { ok: false, error: deskError(error.message) };
  const payload = data as { ok?: boolean; last_read_seq?: number } | null;
  return {
    ok: Boolean(payload?.ok ?? true),
    lastReadSeq:
      payload?.last_read_seq != null ? Number(payload.last_read_seq) : undefined,
  };
}

export type CannedReplyRow = {
  id: string;
  title: string;
  body: string;
  category: string;
  shortcut: string | null;
};

export async function listCannedReplies(): Promise<{
  replies: CannedReplyRow[];
  error: string | null;
}> {
  const client = asClient();
  if (!client) return { replies: [], error: 'supabase_unavailable' };
  const { data, error } = await client
    .from('canned_replies')
    .select('id, title, body, category, shortcut')
    .order('category', { ascending: true })
    .order('title', { ascending: true });
  if (error) return { replies: [], error: error.message };
  if (!data) return { replies: [], error: null };
  return {
    replies: data.map((row) => ({
      id: String(row.id),
      title: String(row.title),
      body: String(row.body ?? ''),
      category: String(row.category ?? 'general'),
      shortcut: row.shortcut ? String(row.shortcut) : null,
    })),
    error: null,
  };
}

export function applyDeskPoll(
  current: {
    threads: LiveWhatsAppThread[];
    messages: LiveWhatsAppMessage[];
    cursor: number;
  },
  poll: DeskPollResult,
  openThreadId: string | null,
  opts?: { replaceThreads?: boolean },
): {
  threads: LiveWhatsAppThread[];
  messages: LiveWhatsAppMessage[];
  cursor: number;
} {
  return {
    threads: opts?.replaceThreads
      ? (poll.threads as LiveWhatsAppThread[])
      : (mergeThreadsById(current.threads, poll.threads) as LiveWhatsAppThread[]),
    messages:
      openThreadId && poll.messages.length > 0
        ? mergeMessagesById(
            current.messages.filter((m) => m.threadId === openThreadId),
            poll.messages,
          )
        : current.messages,
    cursor: Math.max(current.cursor, poll.messageCursor, poll.cursor),
  };
}
