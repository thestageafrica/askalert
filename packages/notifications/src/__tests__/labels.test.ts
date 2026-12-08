import { describe, it, expect } from 'vitest';
import {
  meterLabel,
  planLabel,
  joinList,
  formatNaira,
  formatDate,
  renderTemplate,
} from '../labels';

describe('meterLabel', () => {
  it('maps known codes', () => {
    expect(meterLabel('lead_alert')).toBe('Lead Alerts');
    expect(meterLabel('chat_message')).toBe('Messages');
    expect(meterLabel('stt_minute')).toBe('Voice Minutes');
  });
  it('falls back gracefully for unknown codes', () => {
    expect(meterLabel('some_code')).toBe('some code');
  });
});

describe('planLabel', () => {
  it('maps known codes', () => {
    expect(planLabel('free')).toBe('Free');
    expect(planLabel('starter')).toBe('Starter');
    expect(planLabel('pro')).toBe('Pro');
  });
});

describe('joinList', () => {
  it('handles empty', () => expect(joinList([])).toBe(''));
  it('handles one item', () => expect(joinList(['Lead Alerts'])).toBe('Lead Alerts'));
  it('handles two items', () =>
    expect(joinList(['Lead Alerts', 'Messages'])).toBe('Lead Alerts and Messages'));
  it('handles three items', () =>
    expect(joinList(['A', 'B', 'C'])).toBe('A, B and C'));
});

describe('formatNaira', () => {
  it('formats kobo as Naira', () => {
    const result = formatNaira(150000);
    expect(result).toMatch(/1[,.]?500/);
    expect(result).toContain('₦');
  });
  it('throws on non-integer', () => {
    expect(() => formatNaira(1.5)).toThrow('integer');
  });
});

describe('formatDate', () => {
  it('returns a readable date string', () => {
    const result = formatDate('2026-04-15T10:00:00Z');
    expect(result).toMatch(/April|Apr/i);
    expect(result).toMatch(/2026/);
  });
});

describe('renderTemplate', () => {
  it('interpolates params', () => {
    expect(renderTemplate('Hello {{name}}!', { name: 'Ada' })).toBe('Hello Ada!');
  });
  it('throws in strict mode when token unresolved', () => {
    expect(() => renderTemplate('Hello {{name}}!', {})).toThrow('unresolved tokens');
  });
  it('leaves token in place in non-strict mode', () => {
    expect(renderTemplate('Hello {{name}}!', {}, false)).toBe('Hello {{name}}!');
  });
});
