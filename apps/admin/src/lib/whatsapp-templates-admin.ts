import { adminBrowserClient, adminSupabaseEnabled } from './supabase-browser';

export type AdminTemplateRow = {
  id: string;
  name: string;
  languageCode: string;
  category: string;
  status: string;
  notificationEvent: string | null;
  audience: string;
  body: string;
  sendCount: number;
  failureCount: number;
  lastSyncedAt: string | null;
  rejectionReason: string | null;
  lintOk: boolean;
};

type LooseClient = {
  from: (table: string) => {
    select: (columns: string) => {
      order: (column: string, opts?: { ascending: boolean }) => PromiseLike<{
        data: Record<string, unknown>[] | null;
        error: { message: string } | null;
      }>;
    };
    update: (values: Record<string, unknown>) => {
      eq: (column: string, value: unknown) => PromiseLike<{ error: { message: string } | null }>;
    };
  };
  functions?: {
    invoke: (
      name: string,
      opts: { method?: string; body?: unknown },
    ) => Promise<{ data: unknown; error: { message: string } | null }>;
  };
};

const PROMO = /\b(offer|discount|sale|limited time|free gift)\b/i;

function asClient(): LooseClient | null {
  return adminBrowserClient() as unknown as LooseClient | null;
}

export async function loadWhatsAppTemplates(): Promise<AdminTemplateRow[]> {
  if (!adminSupabaseEnabled()) return [];
  const client = asClient();
  if (!client) return [];
  const { data, error } = await client
    .from('whatsapp_templates')
    .select(
      'id, name, language_code, category, status, notification_event, audience, body, send_count, failure_count, last_synced_at, rejection_reason',
    )
    .order('name');
  if (error || !data) {
    console.warn('templates load', error?.message);
    return [];
  }
  return data.map((row) => {
    const body = String(row.body ?? '');
    return {
      id: String(row.id),
      name: String(row.name),
      languageCode: String(row.language_code),
      category: String(row.category),
      status: String(row.status),
      notificationEvent: row.notification_event ? String(row.notification_event) : null,
      audience: String(row.audience),
      body,
      sendCount: Number(row.send_count ?? 0),
      failureCount: Number(row.failure_count ?? 0),
      lastSyncedAt: row.last_synced_at ? String(row.last_synced_at) : null,
      rejectionReason: row.rejection_reason ? String(row.rejection_reason) : null,
      lintOk: row.category === 'UTILITY' && !PROMO.test(body),
    };
  });
}

export async function setTemplateStatus(
  id: string,
  status: string,
): Promise<{ ok: boolean; error?: string }> {
  const client = asClient();
  if (!client) return { ok: false, error: 'supabase_unavailable' };
  const { error } = await client.from('whatsapp_templates').update({ status }).eq('id', id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
