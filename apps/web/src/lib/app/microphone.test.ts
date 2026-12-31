import { expect, it } from 'vitest';
import { MIC_WORDS, clock, isInAppBrowser, levelBars, micProblemAfter, micProblemBefore } from './microphone';

const CHROME = 'Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
const FACEBOOK = `${CHROME} [FB_IAB/FB4A;FBAV/470.0.0.0;]`;
const ok = { secure: true, canRecord: true, siteAllows: true, agent: CHROME };

it('knows before it asks when the page cannot have a microphone', () => {
  expect(micProblemBefore(ok)).toBeNull();
  expect(micProblemBefore({ ...ok, secure: false })).toBe('insecure');
  expect(micProblemBefore({ ...ok, siteAllows: false })).toBe('site');
  expect(micProblemBefore({ ...ok, canRecord: false })).toBe('unsupported');
  expect(micProblemBefore({ ...ok, canRecord: false, agent: FACEBOOK })).toBe('in_app');
});
it('gives each refusal its own reason', () => {
  const after = (name: string, permission: string | null = 'prompt', agent = CHROME) => micProblemAfter(name, permission, agent);
  expect(after('NotAllowedError')).toBe('denied');
  expect(after('NotAllowedError', 'denied')).toBe('blocked');
  expect(after('NotAllowedError', null)).toBe('denied');
  expect(after('NotAllowedError', 'denied', FACEBOOK)).toBe('in_app');
  expect(after('NotFoundError')).toBe('none');
  expect(after('NotReadableError')).toBe('busy');
  expect(after('SecurityError')).toBe('site');
  expect(after('NotSupportedError')).toBe('unsupported');
  expect(after('SomethingNew')).toBe('unknown');
  expect(new Set(Object.values(MIC_WORDS)).size).toBe(Object.keys(MIC_WORDS).length);
});
it('knows an app that shows the page inside itself', () => {
  expect(isInAppBrowser(FACEBOOK)).toBe(true);
  expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel; wv) Chrome/140.0')).toBe(true);
  expect(isInAppBrowser(CHROME)).toBe(false);
});
it('shows how loud it is and how long it runs', () => {
  expect(levelBars(new Uint8Array(70).fill(128), 7)).toEqual(Array(7).fill(0));
  const loud = new Uint8Array(70).fill(128);
  loud[0] = 255;
  expect(levelBars(loud, 7)[0]).toBe(1);
  expect([clock(0), clock(9), clock(60)]).toEqual(['0:00', '0:09', '1:00']);
});
