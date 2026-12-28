import { describe, expect, it } from 'vitest';
import { chatNotice, limitNotice, usageLink } from './plan-notices';

const at = (mode: 'buyer' | 'vendor', used: number, balanceMinor: number, extraPriceMinor: number | null = 20000) =>
  limitNotice({ mode, used, limit: 10, balanceMinor, extraPriceMinor });

describe('limit messages', () => {
  for (const mode of ['buyer', 'vendor'] as const) {
    const word = mode === 'buyer' ? 'request' : 'lead';
    it(`covers each combination in ${mode} mode`, () => {
      expect(at(mode, 2, 0).kind).toBe('none');
      expect(at(mode, 8, 60000)).toMatchObject({ kind: 'covered', line: `After your plan ${word}s, each extra ${word} uses credit. You have enough for 3 more.` });
      expect(at(mode, 10, 20000).kind).toBe('covered');
      expect(at(mode, 8, 19999).kind).toBe('warn');
      expect(at(mode, 10, 19999)).toMatchObject({ kind: 'empty', line: `You have used your ${word}s. Top up or upgrade to carry on.` });
      expect(at(mode, 10, 100000, 0).kind).toBe('empty');
      expect(at(mode, 10, 0, null).kind).toBe('none');
    });
  }
});

describe('chat messages', () => {
  const chat = (used: number, balanceMinor: number, extraPriceMinor: number | null = 5) => chatNotice({ used, limit: 60, balanceMinor, extraPriceMinor });
  it('counts down until 80%, then says credit covers the rest', () => {
    expect(chat(10, 0)).toEqual({ covered: false, line: '50 of 60 chat messages left' });
    expect(chat(48, 50)).toEqual({ covered: true, line: 'After your plan chat messages, each extra chat message uses credit. You have enough for 10 more.' });
    expect(chat(60, 5).covered).toBe(true);
  });
  it('warns only when credit does not cover the next message', () => {
    expect(chat(48, 4)).toEqual({ covered: false, line: 'You are almost at your chat message limit for this month.' });
    expect(chat(60, 4)).toEqual({ covered: false, line: 'You have used your chat messages. Top up or upgrade to carry on.' });
  });
  it('claims nothing about credit while the price is unknown, and shows nothing on an unlimited plan', () => {
    expect(chat(60, 0, null).line).toBe('0 of 60 chat messages left');
    expect(chatNotice({ used: 9, limit: 100_000, balanceMinor: 0, extraPriceMinor: 5 }).line).toBeNull();
  });
});

describe('usage link', () => {
  it('shows for each side only while the switch is on', () => {
    expect(usageLink('buyer', { usage_history: true })).toBe('/app/usage/');
    expect(usageLink('vendor', { usage_history: true })).toBe('/vendor/usage/');
    expect(usageLink('buyer', {})).toBeNull();
    expect(usageLink('vendor', null)).toBeNull();
  });
});
