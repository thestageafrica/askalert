/** Secrets nothing reads any more: each became a setting in Admin. Only names leave this file, never a value. */
export const RETIRED_SECRETS = [
  'WHATSAPP_STT_DAILY_CAP',
  'WHATSAPP_MEDIA_RETENTION_DAYS',
  'WHATSAPP_MEDIA_MAX_IMAGE_BYTES',
  'WHATSAPP_MEDIA_MAX_AUDIO_BYTES',
  'WHATSAPP_MEDIA_MAX_DOCUMENT_BYTES',
  'WHATSAPP_MEDIA_MAX_VIDEO_BYTES',
  'WHATSAPP_MEDIA_MAX_PHOTOS',
  'WHATSAPP_MEDIA_PER_HOUR',
] as const;

type Client = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> };

export async function reportRetiredSecrets(client: Client, read: (name: string) => string | undefined): Promise<{ ok: boolean; still_set: number }> {
  const names = RETIRED_SECRETS.filter((name) => (read(name) ?? '').trim() !== '');
  const { error } = await client.rpc('service_report_retired_secrets', { p_names: names });
  return { ok: !error, still_set: names.length };
}
