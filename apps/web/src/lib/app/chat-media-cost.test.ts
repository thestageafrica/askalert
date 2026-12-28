import { describe, expect, it } from 'vitest';
import { mediaCostLine } from './chat-media-cost';

const cost = { units: 3, extra_cost_minor: 0, affordable: true };

describe('what the message box says a photo costs', () => {
  it('says how many messages, from the number the server gives', () => {
    expect(mediaCostLine(cost, 1)).toBe('This uses 3 of your messages.');
    expect(mediaCostLine({ ...cost, units: 4 }, 2)).toBe('This uses 8 of your messages.');
  });
  it('names the credit once the allowance is used up', () => {
    expect(mediaCostLine({ ...cost, extra_cost_minor: 1500 }, 1)).toMatch(/^This uses 3 of your messages\. You are past your allowance, so it costs ₦\s?15\.00 from your credit\.$/);
  });
  it('says so when there is not enough', () => {
    expect(mediaCostLine({ ...cost, affordable: false }, 1)).toBe('A photo uses 3 of your messages and you do not have enough left.');
  });
});
