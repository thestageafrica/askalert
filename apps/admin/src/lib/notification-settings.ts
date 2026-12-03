import { z } from 'zod';
import { describeRuleError, type VerificationRulesClient } from './verification-rules';

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const VENDOR_STATUS_EMAIL_KEY = 'notifications.vendor_status_email';

const switchSchema = z.object({ enabled: z.boolean() });
const settingRowSchema = z.object({ key: z.string(), value: z.unknown() });

/** Off unless the saved value clearly says on. Anything missing or odd means off. */
export function parseVendorStatusEmail(rows: unknown): boolean {
  const parsed = z.array(settingRowSchema).safeParse(rows);
  if (!parsed.success) {
    return false;
  }
  const row = parsed.data.find((item) => item.key === VENDOR_STATUS_EMAIL_KEY);
  const value = switchSchema.safeParse(row?.value);
  return value.success ? value.data.enabled : false;
}

export async function loadVendorStatusEmail(client: VerificationRulesClient): Promise<Result<boolean>> {
  const { data, error } = await client.from('app_settings').select('key, value');
  if (error) {
    return { ok: false, error: 'We could not load the email setting.' };
  }
  return { ok: true, value: parseVendorStatusEmail(data) };
}

/** Super admin only. The database checks the role. */
export async function saveVendorStatusEmail(
  client: VerificationRulesClient,
  enabled: boolean,
): Promise<Result<null>> {
  const { error } = await client.rpc('set_notification_setting', {
    p_key: VENDOR_STATUS_EMAIL_KEY,
    p_value: { enabled },
  });
  if (error) {
    return { ok: false, error: describeRuleError(error.message) };
  }
  return { ok: true, value: null };
}
