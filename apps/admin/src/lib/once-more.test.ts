import { describe, expect, it, vi } from 'vitest';
import { onceMore } from './once-more';

describe('onceMore', () => {
  it('asks once when it works, twice at most when it does not', async () => {
    const good = vi.fn(async () => ({ error: null, data: 1 }));
    expect((await onceMore(good, 1)).data).toBe(1);
    expect(good).toHaveBeenCalledTimes(1);
    const bad = vi.fn(async () => ({ error: 'no' }));
    expect((await onceMore(bad, 1)).error).toBe('no');
    expect(bad).toHaveBeenCalledTimes(2);
    const later = vi.fn().mockResolvedValueOnce({ error: 'no' }).mockResolvedValueOnce({ error: null });
    expect((await onceMore(later, 1)).error).toBeNull();
  });
});
