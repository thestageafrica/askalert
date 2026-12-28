/**
 * ADAPTER, NOT CONNECTED. Assist and Autopilot do not read photos or voice notes. The switches `assist_reads_images` and
 * `assist_reads_voice` are off, and turning one on changes nothing until a reader is written here and the consent wording in
 * docs/LEGAL_WORDING_NEEDED.md is approved.
 */
export interface AssistMediaReader {
  /** What the assistant may use. Never the file, and never contact details. */
  read(input: { attachmentId: string; kind: 'image' | 'voice' }): Promise<{ summary: string } | null>;
}

export type AssistMediaSwitches = { assistReadsImages: boolean; assistReadsVoice: boolean; consentGiven: boolean };

/** The reader for one file, or null: the switch is off, the person has not agreed, or no reader exists. */
export function assistMediaReader(
  kind: 'image' | 'voice',
  switches: AssistMediaSwitches,
  reader: AssistMediaReader | null = null,
): AssistMediaReader | null {
  const on = kind === 'image' ? switches.assistReadsImages : switches.assistReadsVoice;
  return on && switches.consentGiven ? reader : null;
}
