import { describe, expect, it, vi } from 'vitest';
import { CAPTCHA_FAILED_MESSAGE, CAPTCHA_SLOW_MESSAGE, createCaptchaGate } from './captcha-gate';

describe('captcha gate', () => {
  it('with no site key, submits at once without a token', async () => {
    const call = vi.fn(async (_token?: string) => ({ error: null }));
    await createCaptchaGate({ enabled: false }).run(call);
    expect(call).toHaveBeenCalledWith(undefined);
  });

  it('when the widget fails, shows the message and does not submit', async () => {
    const gate = createCaptchaGate({ enabled: true });
    const call = vi.fn(async () => ({ error: null }));
    gate.fail();
    expect(await gate.run(call)).toBeNull();
    expect(gate.message()).toBe(CAPTCHA_FAILED_MESSAGE);
    expect(call).not.toHaveBeenCalled();
  });

  it('gives up with the message if no token ever arrives', async () => {
    const call = vi.fn(async () => ({ error: null }));
    const gate = createCaptchaGate({ enabled: true, waitMs: 10 });
    expect(await gate.run(call)).toBeNull();
    expect(gate.message()).toBe(CAPTCHA_SLOW_MESSAGE);
    expect(call).not.toHaveBeenCalled();
  });

  it('waits for the token, uses it once and resets the widget after a failed attempt', async () => {
    const gate = createCaptchaGate({ enabled: true, waitMs: 20 });
    const reset = vi.fn();
    gate.onReset(reset);
    const call = vi.fn(async (_token?: string) => ({ error: 'wrong password' }));
    const running = gate.run(call);
    gate.setToken('t1');
    await running;
    expect(call).toHaveBeenCalledWith('t1');
    expect(reset).toHaveBeenCalledTimes(1);
    expect(await gate.run(call)).toBeNull();
    expect(call).toHaveBeenCalledTimes(1);
  });
});
