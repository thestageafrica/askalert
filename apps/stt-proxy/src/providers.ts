import type { SttProviderName } from './contract';

export type ProviderTranscript = {
  text: string;
  language: string | null;
  durationSeconds: number | null;
};

export type AiBinding = {
  run(model: string, input: { audio: string; language?: string }): Promise<unknown>;
};

type FetchLike = typeof fetch;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value == null) return null;
  return value as Record<string, unknown>;
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    const slice = bytes.subarray(index, index + chunk);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function parseWhisperPayload(payload: unknown): ProviderTranscript {
  const record = asRecord(payload);
  const info = asRecord(record?.transcription_info);
  const words = Array.isArray(record?.words) ? record.words : [];
  let lastEnd: number | null = null;
  for (const word of words) {
    const end = readNumber(asRecord(word)?.end);
    if (end != null) lastEnd = end;
  }
  return {
    text: readText(record?.text).trim(),
    language: readText(info?.language) || readText(record?.language) || null,
    durationSeconds: readNumber(info?.duration) ?? lastEnd,
  };
}

export async function transcribeWorkersAi(input: {
  ai: AiBinding;
  bytes: Uint8Array;
  language?: string;
}): Promise<ProviderTranscript> {
  const audio = uint8ToBase64(input.bytes);
  const payload = input.language
    ? { audio, language: input.language }
    : { audio };
  const result = await input.ai.run('@cf/openai/whisper-large-v3-turbo', payload);
  return parseWhisperPayload(result);
}

export async function transcribeOpenAi(input: {
  apiKey: string;
  bytes: Uint8Array;
  mimeType: string;
  language?: string;
  fetchImpl?: FetchLike;
}): Promise<ProviderTranscript> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const form = new FormData();
  const copy = new ArrayBuffer(input.bytes.byteLength);
  new Uint8Array(copy).set(input.bytes);
  form.set('file', new Blob([copy], { type: input.mimeType }), 'note.audio');
  form.set('model', 'whisper-1');
  form.set('response_format', 'verbose_json');
  if (input.language) form.set('language', input.language);
  const response = await fetchImpl('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${input.apiKey}` },
    body: form,
  });
  if (!response.ok) {
    throw new Error('upstream');
  }
  const body: unknown = await response.json();
  const record = asRecord(body);
  return {
    text: readText(record?.text).trim(),
    language: readText(record?.language) || null,
    durationSeconds: readNumber(record?.duration),
  };
}

export async function transcribeDeepgram(input: {
  apiKey: string;
  bytes: Uint8Array;
  mimeType: string;
  language?: string;
  fetchImpl?: FetchLike;
}): Promise<ProviderTranscript> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const params = new URLSearchParams({ model: 'nova-2', punctuate: 'true' });
  if (input.language) params.set('language', input.language);
  else params.set('detect_language', 'true');
  const copy = new ArrayBuffer(input.bytes.byteLength);
  new Uint8Array(copy).set(input.bytes);
  const response = await fetchImpl(`https://api.deepgram.com/v1/listen?${params.toString()}`, {
    method: 'POST',
    headers: {
      Authorization: `Token ${input.apiKey}`,
      'Content-Type': input.mimeType,
    },
    body: copy,
  });
  if (!response.ok) {
    throw new Error('upstream');
  }
  const body: unknown = await response.json();
  const record = asRecord(body);
  const results = asRecord(record?.results);
  const channels = Array.isArray(results?.channels) ? results.channels : [];
  const first = asRecord(channels[0]);
  const alternatives = Array.isArray(first?.alternatives) ? first.alternatives : [];
  const alternative = asRecord(alternatives[0]);
  const metadata = asRecord(record?.metadata);
  return {
    text: readText(alternative?.transcript).trim(),
    language: readText(results?.language) || readText(metadata?.language) || null,
    durationSeconds: readNumber(metadata?.duration),
  };
}

export function providerName(value: string | undefined): SttProviderName {
  if (value === 'openai' || value === 'deepgram') return value;
  return 'workers-ai';
}
