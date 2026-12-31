import { describe, expect, it } from 'vitest';
import { readRefusal } from './paused-events';

describe('a refusal by the server', () => {
  it('names the day a paused feature opens again', () => {
    const text = JSON.stringify({ code: '42501', message: 'feature_paused', details: JSON.stringify({ feature: 'chat', until: '2027-01-14T09:00:00Z' }) });
    expect(readRefusal(text)).toEqual({ stopped: false, notice: 'This feature is paused on your account until 14 January 2027.' });
  });
  it('works when an edge function passes on only the reason', () => {
    expect(readRefusal('{"code":"feature_paused"}')).toEqual({ stopped: false, notice: 'This feature is paused on your account.' });
    expect(readRefusal('feature_paused')).toEqual({ stopped: false, notice: 'This feature is paused on your account.' });
  });
  it('knows a stopped account, and leaves every other refusal alone', () => {
    expect(readRefusal('{"message":"account_paused"}')).toEqual({ stopped: true });
    expect(readRefusal('{"message":"plan_limit_reached"}')).toBeNull();
  });
});
