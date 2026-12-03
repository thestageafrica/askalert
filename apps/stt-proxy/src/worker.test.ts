import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bearerMatches } from './contract';
import { handleSttRequest, resetSttLimitsForTests, type SttEnv } from './index';
import { assessQuality, isSilenceText } from './quality';

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures');
const tinyAudio = new Uint8Array(readFileSync(join(fixtureDir, 'tiny.ogg')));

function env(patch?: Partial<SttEnv>): SttEnv {
  return {
    ASKALERT_STT_KEY: 'test-key',
    STT_PROVIDER: 'workers-ai',
    STT_MIN_BYTES: '100',
    STT_MAX_BYTES: '5000',
    STT_MAX_SECONDS: '120',
    STT_DAILY_SECONDS: '1000',
    STT_RATE_PER_MINUTE: '5',
    AI: {
      async run() {
        return {
          text: 'I need a plumber in Lekki Phase 1',
          transcription_info: { language: 'en', duration: 4.2 },
        };
      },
    },
    ...patch,
  };
}

function post(init?: { key?: string; type?: string; body?: Uint8Array; length?: string }): Request {
  const headers = new Headers({
    authorization: `Bearer ${init?.key ?? 'test-key'}`,
    'content-type': init?.type ?? 'audio/ogg',
  });
  if (init?.length) headers.set('content-length', init.length);
  const body = init?.body ?? tinyAudio;
  return new Request('https://askalert-stt.test/', {
    method: 'POST',
    headers,
    body: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
  });
}

describe('speech-to-text contract', () => {
  it('compares bearer tokens in constant time and rejects a mismatch', () => {
    expect(bearerMatches('test-key', 'test-key')).toBe(true);
    expect(bearerMatches('test-key', 'other-key')).toBe(false);
    expect(bearerMatches('test-key', '')).toBe(false);
  });

  it('returns text and quality from the fixture audio', async () => {
    resetSttLimitsForTests();
    const response = await handleSttRequest(post(), env());
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      version: number;
      text: string;
      quality: string;
      confidence: null;
      language: string;
      duration_seconds: number;
      provider: string;
    };
    expect(body.version).toBe(1);
    expect(body.text).toContain('plumber');
    expect(body.quality).toBe('ok');
    expect(body.confidence).toBeNull();
    expect(body.language).toBe('en');
    expect(body.duration_seconds).toBe(4.2);
    expect(body.provider).toBe('workers-ai');
  });

  it('health does not include secrets', async () => {
    const response = await handleSttRequest(
      new Request('https://askalert-stt.test/health'),
      env(),
    );
    const body = (await response.json()) as { ok: boolean };
    expect(response.status).toBe(200);
    expect(body).toEqual({ ok: true, version: 1 });
    expect(JSON.stringify(body)).not.toContain('test-key');
  });

  it('rejects a bad key, a huge file, a tiny file, and the wrong type', async () => {
    resetSttLimitsForTests();
    const denied = await handleSttRequest(post({ key: 'nope' }), env());
    expect(denied.status).toBe(401);
    expect(await denied.json()).toEqual({ error_code: 'unauthorized' });

    const huge = await handleSttRequest(post(), env({ STT_MAX_BYTES: '50' }));
    expect(huge.status).toBe(413);
    expect(await huge.json()).toEqual({ error_code: 'too_long' });

    const tiny = await handleSttRequest(
      post({ body: tinyAudio.slice(0, 20) }),
      env({ STT_MIN_BYTES: '800' }),
    );
    expect(tiny.status).toBe(400);
    expect(await tiny.json()).toEqual({ error_code: 'too_short' });

    const wrong = await handleSttRequest(post({ type: 'text/plain' }), env());
    expect(wrong.status).toBe(415);
    expect(await wrong.json()).toEqual({ error_code: 'unsupported_type' });
  });

  it('returns a non-2xx code when the model fails, and silence when there is no speech', async () => {
    resetSttLimitsForTests();
    const failed = await handleSttRequest(
      post(),
      env({
        AI: {
          async run() {
            throw new Error('model down');
          },
        },
      }),
    );
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({ error_code: 'upstream' });

    const quiet = await handleSttRequest(
      post(),
      env({
        AI: {
          async run() {
            return { text: '[BLANK_AUDIO]', transcription_info: { language: 'en', duration: 2 } };
          },
        },
      }),
    );
    expect(quiet.status).toBe(422);
    expect(await quiet.json()).toEqual({ error_code: 'silence' });
  });

  it('flags repeated tokens and a short transcript on a long note as low quality', async () => {
    resetSttLimitsForTests();
    const repeated = await handleSttRequest(
      post(),
      env({
        AI: {
          async run() {
            return {
              text: 'hello hello hello hello hello hello there',
              transcription_info: { language: 'en', duration: 6 },
            };
          },
        },
      }),
    );
    const repeatedBody = (await repeated.json()) as { quality: string; confidence: null };
    expect(repeated.status).toBe(200);
    expect(repeatedBody.quality).toBe('low');
    expect(repeatedBody.confidence).toBeNull();

    const short = await handleSttRequest(
      post(),
      env({
        AI: {
          async run() {
            return { text: 'yes', transcription_info: { language: 'yo', duration: 20 } };
          },
        },
      }),
    );
    expect(((await short.json()) as { quality: string }).quality).toBe('low');
  });

  it('stops a caller after the rate limit', async () => {
    resetSttLimitsForTests();
    const active = env({ STT_RATE_PER_MINUTE: '2' });
    expect((await handleSttRequest(post(), active)).status).toBe(200);
    expect((await handleSttRequest(post(), active)).status).toBe(200);
    const blocked = await handleSttRequest(post(), active);
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ error_code: 'rate_limited' });
  });

  it('does not open CORS', async () => {
    const response = await handleSttRequest(
      new Request('https://askalert-stt.test/', { method: 'OPTIONS' }),
      env(),
    );
    expect(response.status).toBe(405);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('quality heuristics', () => {
  it('treats blank markers as silence and repeated words as low quality', () => {
    expect(isSilenceText('')).toBe(true);
    expect(isSilenceText('[BLANK_AUDIO]')).toBe(true);
    expect(isSilenceText('plumber in Lekki')).toBe(false);
    expect(assessQuality('ok ok ok ok ok ok please', 4)).toBe('low');
    expect(assessQuality('I need a plumber in Lekki Phase 1', 4)).toBe('ok');
  });
});
