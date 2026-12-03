import type { TranscriptQuality } from './contract';

const NON_SPEECH =
  /\[(?:blank_audio|music|silence|inaudible|noise|sound)\]|\((?:silence|music|noise|inaudible)\)/i;

export function isSilenceText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  const stripped = trimmed.replace(new RegExp(NON_SPEECH.source, 'gi'), '').replace(/[\s.]+/g, '');
  return stripped.length === 0;
}

/**
 * Whisper does not return a real confidence score.
 * Flag low quality from the transcript and the duration only.
 */
export function assessQuality(text: string, durationSeconds: number): TranscriptQuality {
  const trimmed = text.trim();
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (NON_SPEECH.test(trimmed)) return 'low';

  let run = 1;
  for (let index = 1; index < words.length; index += 1) {
    if (words[index]?.toLowerCase() === words[index - 1]?.toLowerCase()) {
      run += 1;
      if (run >= 6) return 'low';
    } else {
      run = 1;
    }
  }

  if (durationSeconds >= 12 && words.length <= 2) return 'low';
  return 'ok';
}

/** Reject files that cannot fit inside the duration cap at 256 kbps. */
export function exceedsDurationBySize(byteLength: number, maxSeconds: number): boolean {
  const maxBytes = Math.floor(maxSeconds * (256_000 / 8));
  return byteLength > maxBytes;
}
