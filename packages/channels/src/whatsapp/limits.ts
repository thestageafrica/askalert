/** Meta Cloud API size limits (WhatsApp interactive / text constraints). */
export const WHATSAPP_CLOUD_LIMITS = {
  textBodyMaxChars: 4096,
  interactiveBodyMaxChars: 1024,
  footerMaxChars: 60,
  headerTextMaxChars: 60,
  replyButtonsMax: 3,
  buttonTitleMaxChars: 20,
  ctaDisplayTextMaxChars: 20,
  listSectionsMax: 10,
  listRowsMax: 10,
  listRowTitleMaxChars: 24,
  listRowDescriptionMaxChars: 72,
  listButtonLabelMaxChars: 20,
  templateNameMaxChars: 512,
} as const;

export type WhatsAppCloudLimits = typeof WHATSAPP_CLOUD_LIMITS;

export function truncateWhatsAppText(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(1, max - 1))}…`;
}

export function assertWithinLimit(
  label: string,
  value: string,
  max: number,
): { ok: true } | { ok: false; error: string } {
  if (value.length > max) {
    return { ok: false, error: `${label}_exceeds_${max}` };
  }
  return { ok: true };
}
