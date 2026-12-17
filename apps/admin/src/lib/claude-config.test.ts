import { describe, expect, it } from 'vitest';
import { usesTemperature } from './claude-config';

describe('temperature field in the admin Agent screen', () => {
  it('is hidden for generation 5 and later models, and shown for older ones', () => {
    for (const m of ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2', 'claude-mythos-5-2', 'claude-haiku-6-0', 'claude-sonnet-10-1']) {
      expect(usesTemperature(m), m).toBe(false);
    }
    for (const m of ['claude-haiku-4-5', 'claude-sonnet-4-6', 'claude-3-7-sonnet']) expect(usesTemperature(m), m).toBe(true);
  });
});
