import { describe, expect, it } from 'vitest';
import { eventLine, securityProblem } from './security';
import { colourOf, cropSquare, initialsOf } from './staff-profile';

describe('staff pictures', () => {
  it('makes two letters from a name or an email', () => {
    expect([initialsOf('Ngozi Ade'), initialsOf('joy.bello@askalert.test'), initialsOf('Ada'), initialsOf('')]).toEqual(['NA', 'JB', 'AD', '?']);
  });
  it('keeps the same colour for the same person', () => {
    expect(colourOf('abc', 6)).toBe(colourOf('abc', 6));
    expect(new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((seed) => colourOf(seed, 6))).size).toBeGreaterThan(3);
  });
  it('cuts a square that never leaves the picture', () => {
    expect(cropSquare(800, 400, 1, 0, 0)).toEqual({ left: 200, top: 0, side: 400 });
    expect(cropSquare(800, 400, 2, -1, 1)).toEqual({ left: 0, top: 200, side: 200 });
    const far = cropSquare(800, 400, 9, 5, 5);
    expect([far.left + far.side, far.top + far.side]).toEqual([800, 400]);
  });
});

describe('security words', () => {
  it('says what it knows and never prints an unknown field', () => {
    expect(eventLine({ times: 3, details: { count: 8, minutes: 30, secret: 'x' } })).toBe('8 in 30 minutes · Seen 3 times');
    expect(eventLine({ times: 1, details: { action: 'feature_switch_changed', key: 'blog_enabled', enabled: true } })).toBe('blog enabled on');
    expect(eventLine({ times: 1, details: { change: 'delete', role: 'super', status: 'active' } })).toContain('Taken away');
  });
  it('explains a refusal', () => expect(securityProblem('not_yourself')).toMatch(/lock you out/));
});
