import {
  presenceRulesFromRows,
  type FaceCheckMode,
  type PresenceRules,
} from '@askalert/db';
import { z } from 'zod';

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

type RuleRow = { category_slug: string; service_slug?: string | null; presence_checks: boolean | null };

/** The small slice of the Supabase client these screens use. */
export type VerificationRulesClient = {
  from: (table: string) => {
    select: (columns: string) => PromiseLike<{
      data: unknown;
      error: { message: string } | null;
    }>;
  };
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

const ruleRowSchema = z.object({
  category_slug: z.string(),
  service_slug: z.string().nullable().optional(),
  presence_checks: z.boolean().nullable(),
});

const settingRowSchema = z.object({
  key: z.string(),
  value: z.unknown(),
});

/** Plain-English text for the errors the database can raise. */
export function describeRuleError(message: string): string {
  if (message.includes('not_authorised') || message.includes('permission denied')) {
    return 'Your role cannot change this.';
  }
  if (message.includes('auto_not_built')) {
    return 'Automatic face matching is not built yet.';
  }
  if (message.includes('unknown_setting')) {
    return 'That setting is not known.';
  }
  return 'We could not save that. Please try again.';
}

export async function loadPresenceRules(
  client: VerificationRulesClient,
): Promise<Result<PresenceRules>> {
  const [categories, services] = await Promise.all([
    client.from('catalog_category_rules').select('category_slug, presence_checks'),
    client.from('catalog_service_rules').select('category_slug, service_slug, presence_checks'),
  ]);
  if (categories.error || services.error) {
    return { ok: false, error: 'We could not load the presence-check switches.' };
  }
  const parsedCategories = z.array(ruleRowSchema).safeParse(categories.data);
  const parsedServices = z.array(ruleRowSchema).safeParse(services.data);
  if (!parsedCategories.success || !parsedServices.success) {
    return { ok: false, error: 'The presence-check switches look wrong.' };
  }
  const categoryRows: RuleRow[] = parsedCategories.data;
  const serviceRows: RuleRow[] = parsedServices.data;
  return { ok: true, value: presenceRulesFromRows(categoryRows, serviceRows) };
}

/**
 * Save one switch. A null service slug means the whole category.
 * A null value means "use the default". Turning a switch off never deletes files.
 */
export async function savePresenceChecks(
  client: VerificationRulesClient,
  input: { categorySlug: string; serviceSlug: string | null; value: boolean | null },
): Promise<Result<null>> {
  const { error } = await client.rpc('set_presence_checks', {
    p_category: input.categorySlug,
    p_service: input.serviceSlug,
    p_value: input.value,
  });
  if (error) {
    return { ok: false, error: describeRuleError(error.message) };
  }
  return { ok: true, value: null };
}

export type VerificationSettings = {
  identityCheckEnabled: boolean;
  identityKillSwitch: boolean;
  faceCheckMode: FaceCheckMode;
};

export const DEFAULT_VERIFICATION_SETTINGS: VerificationSettings = {
  identityCheckEnabled: false,
  identityKillSwitch: false,
  faceCheckMode: 'manual',
};

/** Read the super-admin verification settings. Anything missing or odd falls back to the safe default. */
export function parseVerificationSettings(rows: unknown): VerificationSettings {
  const parsed = z.array(settingRowSchema).safeParse(rows);
  if (!parsed.success) {
    return DEFAULT_VERIFICATION_SETTINGS;
  }
  const byKey = new Map(parsed.data.map((row) => [row.key, row.value]));
  const identity = z.object({ enabled: z.boolean() }).safeParse(byKey.get('verification.identity_check_enabled'));
  const killSwitch = z.object({ enabled: z.boolean() }).safeParse(byKey.get('verification.identity_kill_switch'));
  const face = z
    .object({ mode: z.enum(['manual', 'auto']) })
    .safeParse(byKey.get('verification.face_check_mode'));
  return {
    identityCheckEnabled: identity.success ? identity.data.enabled : false,
    identityKillSwitch: killSwitch.success ? killSwitch.data.enabled : false,
    faceCheckMode: face.success ? face.data.mode : 'manual',
  };
}

export async function loadVerificationSettings(
  client: VerificationRulesClient,
): Promise<Result<VerificationSettings>> {
  const { data, error } = await client.from('app_settings').select('key, value');
  if (error) {
    return { ok: false, error: 'We could not load the verification settings.' };
  }
  return { ok: true, value: parseVerificationSettings(data) };
}

export async function saveVerificationSetting(
  client: VerificationRulesClient,
  setting:
    | { key: 'verification.identity_check_enabled'; enabled: boolean }
    | { key: 'verification.identity_kill_switch'; enabled: boolean }
    | { key: 'verification.face_check_mode'; mode: FaceCheckMode },
): Promise<Result<null>> {
  const value = 'enabled' in setting ? { enabled: setting.enabled } : { mode: setting.mode };
  const { error } = await client.rpc('set_verification_setting', {
    p_key: setting.key,
    p_value: value,
  });
  if (error) {
    return { ok: false, error: describeRuleError(error.message) };
  }
  return { ok: true, value: null };
}
