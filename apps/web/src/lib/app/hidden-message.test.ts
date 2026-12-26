import { describe, expect, it } from 'vitest';
import { ownMessageWasHidden } from './hidden-message';

describe('when "wrongly hidden" is offered', () => {
  it('only for your own hidden or held message', () => {
    expect(ownMessageWasHidden({ from: 'buyer', filtered: true }, 'buyer')).toBe(true);
    expect(ownMessageWasHidden({ from: 'vendor', notice: 'Being checked' }, 'vendor')).toBe(true);
    expect(ownMessageWasHidden({ from: 'buyer' }, 'buyer')).toBe(false);
    expect(ownMessageWasHidden({ from: 'vendor', filtered: true }, 'buyer')).toBe(false);
    expect(ownMessageWasHidden({ from: 'system', filtered: true }, 'buyer')).toBe(false);
  });
});
