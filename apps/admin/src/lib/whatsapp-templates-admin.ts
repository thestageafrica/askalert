import {
  lintTemplateContent,
  parseGraphPhoneHealth,
  renderTemplateText,
  type GraphPhoneHealth,
  type WindowOverride,
} from '@askalert/channels';
import { adminBrowserClient, adminSupabaseEnabled, adminSupabaseEnv } from './supabase-browser';

export type AdminTemplateRow = {
  id: string;
  name: string;
  languageCode: string;
  category: string;
  status: string;
  notificationEvent: string | null;
  audience: string;
  body: string;
  variableNames: string[];
  exampleValues: Record<string, string>;
  sendCount: number;
  failureCount: number;
  lastSyncedAt: string | null;
  rejectionReason: string | null;
  lintOk: boolean;
  lintErrors: string[];
};

export type AdminTemplateHealth = {
  total: number;
  approved: number;
  rejected: number;
  pending_or_draft: number;
  disabled_or_paused: number;
  unused_templates: string[];
};

export type ProcessHealthSnapshot = {
  ok: boolean;
  phoneHealth: GraphPhoneHealth;
  rollout: {
    liveEnabled: boolean;
    replyMode: string;
    allowlistCount: number;
  };
  ops: {
    lastWebhookAt: string | null;
    outboxFailed24h: number;
    outboxSent24h: number;
    deadLetterCount: number;
  };
  error: string | null;
};

export type TemplateTestSendResult = {
  ok: boolean;
  mode?: 'free_form' | 'template';
  renderedText: string;
  simulatedLastInboundAt?: string;
  estimatedCostMinor: number;
  currency: 'NGN';
  deliveryStatus: string;
  providerWamid?: string | null;
  reason?: string;
  error?: string;
};

export const ROLLOUT_CHECKLIST = [
  { id: 'system_user_token', label: 'System-user token (not temporary dashboard token)' },
  { id: 'phone_number_id', label: 'WHATSAPP_PHONE_NUMBER_ID matches the live number' },
  { id: 'allowlist_test_only', label: 'Allowlist contains only test phones' },
  { id: 'capture_request_row', label: 'Full capture creates a request row with request_source=whatsapp' },
  { id: 'stale_button_expired', label: 'Stale button tap returns "expired"' },
  { id: 'human_takeover', label: 'HUMAN pauses bot; admin take-over works' },
  { id: 'stop_start_optout', label: 'STOP / START opt-out works' },
  { id: 'templates_approved', label: 'Templates approved in WhatsApp Manager and synced' },
  { id: 'runbook_secrets_reviewed', label: 'RUNBOOK_WHATSAPP.md and DEPLOY.md secrets table reviewed' },
] as const;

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
  auth: {
    getSession: () => Promise<{ data: { session: { access_token: string } | null } }>;
  };
};

function asClient(): LooseClient | null {
  return adminBrowserClient() as unknown as LooseClient | null;
}

/**
 * Builds the function base URL and request headers for process-jobs calls.
 * Returns null when the public Supabase URL or the signed-in access token is missing.
 */
export function buildProcessJobsRequest(
  env: Record<string, string | undefined>,
  accessToken: string | null | undefined,
): { url: string; headers: Record<string, string> } | null {
  const rawUrl = env.NEXT_PUBLIC_SUPABASE_URL;
  if (!rawUrl || !accessToken) return null;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return {
    url: rawUrl.replace(/\/$/, ''),
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(anonKey ? { apikey: anonKey } : {}),
      'Content-Type': 'application/json',
    },
  };
}

async function getAdminAuthHeaders(): Promise<{ url: string; headers: Record<string, string> } | null> {
  const client = asClient();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return buildProcessJobsRequest(
    adminSupabaseEnv(),
    data.session?.access_token ?? null,
  );
}

export async function loadWhatsAppTemplates(): Promise<AdminTemplateRow[]> {
  if (!adminSupabaseEnabled()) return [];
  const client = asClient();
  if (!client) return [];
  const { data, error } = await client
    .from('whatsapp_templates')
    .select(
      'id, name, language_code, category, status, notification_event, audience, body, variable_names, example_values, send_count, failure_count, last_synced_at, rejection_reason',
    )
    .order('name');
  if (error || !data) {
    console.warn('templates load', error?.message);
    return [];
  }
  return data.map((row) => {
    const body = String(row.body ?? '');
    const category = String(row.category ?? 'UTILITY');
    const lint = lintTemplateContent({ category, body });
    const rawVars = Array.isArray(row.variable_names) ? row.variable_names : [];
    const rawExamples =
      row.example_values && typeof row.example_values === 'object'
        ? (row.example_values as Record<string, unknown>)
        : {};
    const exampleValues: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawExamples)) {
      exampleValues[k] = String(v ?? '');
    }
    return {
      id: String(row.id),
      name: String(row.name),
      languageCode: String(row.language_code),
      category,
      status: String(row.status),
      notificationEvent: row.notification_event ? String(row.notification_event) : null,
      audience: String(row.audience),
      body,
      variableNames: rawVars.map((v) => String(v)),
      exampleValues,
      sendCount: Number(row.send_count ?? 0),
      failureCount: Number(row.failure_count ?? 0),
      lastSyncedAt: row.last_synced_at ? String(row.last_synced_at) : null,
      rejectionReason: row.rejection_reason ? String(row.rejection_reason) : null,
      lintOk: lint.ok,
      lintErrors: lint.errors,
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

export async function loadTemplateHealthSummary(): Promise<AdminTemplateHealth | null> {
  if (!adminSupabaseEnabled()) return null;
  const client = adminBrowserClient();
  if (!client) return null;
  const { data, error } = await (
    client as unknown as {
      rpc: (
        fn: string,
      ) => Promise<{ data: AdminTemplateHealth | null; error: { message: string } | null }>;
    }
  ).rpc('admin_template_health_summary');
  if (error || !data) return null;
  return data;
}

export function parseProcessHealthResponse(payload: unknown): ProcessHealthSnapshot {
  const obj =
    payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const healthRaw =
    obj.health && typeof obj.health === 'object'
      ? (obj.health as Record<string, unknown>)
      : {};
  const phoneHealth = parseGraphPhoneHealth({
    quality_rating: healthRaw.qualityRating ?? healthRaw.quality_rating,
    messaging_limit_tier: healthRaw.messagingLimitTier ?? healthRaw.messaging_limit_tier,
    verified_name: healthRaw.verifiedName ?? healthRaw.verified_name,
    display_phone_number: healthRaw.displayPhoneNumber ?? healthRaw.display_phone_number,
  });
  const rolloutRaw =
    obj.rollout && typeof obj.rollout === 'object'
      ? (obj.rollout as Record<string, unknown>)
      : {};
  const opsRaw =
    obj.ops && typeof obj.ops === 'object'
      ? (obj.ops as Record<string, unknown>)
      : {};

  return {
    ok: Boolean(obj.ok),
    phoneHealth,
    rollout: {
      liveEnabled: Boolean(rolloutRaw.liveEnabled),
      replyMode: String(rolloutRaw.replyMode ?? 'shadow'),
      allowlistCount: Number(rolloutRaw.allowlistCount ?? 0),
    },
    ops: {
      lastWebhookAt: opsRaw.lastWebhookAt ? String(opsRaw.lastWebhookAt) : null,
      outboxFailed24h: Number(opsRaw.outboxFailed24h ?? 0),
      outboxSent24h: Number(opsRaw.outboxSent24h ?? 0),
      deadLetterCount: Number(opsRaw.deadLetterCount ?? 0),
    },
    error: obj.error ? String(obj.error) : null,
  };
}

export async function loadWhatsAppProcessHealth(): Promise<ProcessHealthSnapshot | null> {
  if (!adminSupabaseEnabled()) return null;
  const ctx = await getAdminAuthHeaders();
  if (!ctx) return null;
  try {
    const res = await fetch(`${ctx.url}/functions/v1/process-jobs?health=1`, {
      method: 'GET',
      headers: ctx.headers,
    });
    const body = (await res.json().catch(() => null)) as unknown;
    return parseProcessHealthResponse(body);
  } catch {
    return null;
  }
}

export async function syncWhatsAppTemplatesNow(): Promise<{
  ok: boolean;
  updated?: number;
  error?: string;
}> {
  if (!adminSupabaseEnabled()) return { ok: false, error: 'supabase_unavailable' };
  const ctx = await getAdminAuthHeaders();
  if (!ctx) return { ok: false, error: 'not_signed_in' };
  try {
    const res = await fetch(`${ctx.url}/functions/v1/process-jobs?sync_templates=1`, {
      method: 'POST',
      headers: ctx.headers,
    });
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      updated?: number;
      error?: string;
    } | null;
    if (!res.ok || !body?.ok) {
      return { ok: false, error: body?.error ?? `http_${res.status}` };
    }
    return { ok: true, updated: Number(body.updated ?? 0) };
  } catch {
    return { ok: false, error: 'network_error' };
  }
}

export async function sendTemplateTest(input: {
  templateName: string;
  toPhoneE164: string;
  variables: Record<string, string>;
  windowOverride: WindowOverride;
  marketingOptIn?: boolean;
}): Promise<TemplateTestSendResult> {
  const fallbackRendered = '';
  if (!adminSupabaseEnabled()) {
    return {
      ok: false,
      renderedText: fallbackRendered,
      estimatedCostMinor: 0,
      currency: 'NGN',
      deliveryStatus: 'unavailable',
      error: 'supabase_unavailable',
    };
  }
  const ctx = await getAdminAuthHeaders();
  if (!ctx) {
    return {
      ok: false,
      renderedText: fallbackRendered,
      estimatedCostMinor: 0,
      currency: 'NGN',
      deliveryStatus: 'unauthorized',
      error: 'not_signed_in',
    };
  }
  try {
    const res = await fetch(`${ctx.url}/functions/v1/process-jobs?test_send=1`, {
      method: 'POST',
      headers: ctx.headers,
      body: JSON.stringify(input),
    });
    const body = (await res.json().catch(() => null)) as Partial<TemplateTestSendResult> | null;
    if (!body) {
      return {
        ok: false,
        renderedText: fallbackRendered,
        estimatedCostMinor: 0,
        currency: 'NGN',
        deliveryStatus: 'failed',
        error: `http_${res.status}`,
      };
    }
    return {
      ok: Boolean(body.ok),
      mode: body.mode,
      renderedText: String(body.renderedText ?? ''),
      simulatedLastInboundAt: body.simulatedLastInboundAt,
      estimatedCostMinor: Number(body.estimatedCostMinor ?? 0),
      currency: 'NGN',
      deliveryStatus: String(body.deliveryStatus ?? (body.ok ? 'sent' : 'failed')),
      providerWamid: body.providerWamid ?? null,
      reason: body.reason,
      error: body.error,
    };
  } catch {
    return {
      ok: false,
      renderedText: fallbackRendered,
      estimatedCostMinor: 0,
      currency: 'NGN',
      deliveryStatus: 'failed',
      error: 'network_error',
    };
  }
}

export function renderTemplatePreview(
  body: string,
  variables: Record<string, string>,
): string {
  return renderTemplateText(body, variables);
}

export function formatKoboNgn(minor: number): string {
  const naira = minor / 100;
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(naira);
}
