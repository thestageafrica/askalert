import { z } from 'zod';

/** Which setting took over from each secret. The names are the ones in Usage costs and limits. */
const NOW_A_SETTING: Record<string, string> = {
  WHATSAPP_STT_DAILY_CAP: 'Voice notes turned into text for one person in a day',
  WHATSAPP_MEDIA_RETENTION_DAYS: 'WhatsApp photos and voice notes are kept for',
  WHATSAPP_MEDIA_MAX_IMAGE_BYTES: 'Largest WhatsApp image taken in',
  WHATSAPP_MEDIA_MAX_AUDIO_BYTES: 'Largest WhatsApp voice note taken in',
  WHATSAPP_MEDIA_MAX_DOCUMENT_BYTES: 'Largest WhatsApp document taken in',
  WHATSAPP_MEDIA_MAX_VIDEO_BYTES: 'Largest WhatsApp video taken in',
  WHATSAPP_MEDIA_MAX_PHOTOS: 'WhatsApp photos kept on one request',
  WHATSAPP_MEDIA_PER_HOUR: 'WhatsApp files one number can send in an hour',
};

const rowsSchema = z.array(z.object({ name: z.string() }));
export type RetiredSecret = { name: string; setting: string };

export function readRetiredSecrets(data: unknown): RetiredSecret[] {
  const rows = rowsSchema.safeParse(data);
  return rows.success ? rows.data.filter((r) => r.name in NOW_A_SETTING).map((r) => ({ name: r.name, setting: NOW_A_SETTING[r.name] ?? '' })) : [];
}
