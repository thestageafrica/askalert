import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCaptchaGate } from './captcha-gate';
import { TurnstileWidget } from './turnstile';

const COMPLETE = 'Please complete the check above to continue.';
const AGAIN = 'Please complete the check again.';
const CHECKING = 'Checking that you are human...';
const WAITING = 'Checking, one moment...';
const SLOW = 'The check is taking too long. Reload and try again.';
const FAILED = 'We could not check you are human. Reload and try again.';

/** A form as the pages use the gate: the spinner is on only between onStart and the answer. */
function form(enabled = true, answer: { error: string | null } = { error: null }) {
  const gate = createCaptchaGate({ enabled });
  const widget = { focus: vi.fn(), reset: vi.fn() };
  gate.onFocus(widget.focus);
  gate.onReset(widget.reset);
  const client = vi.fn(async (_token?: string) => answer);
  const view = { spinner: false, started: 0 };
  const press = async () => {
    const result = await gate.run(client, () => {
      view.spinner = true;
      view.started += 1;
    });
    view.spinner = false;
    return result;
  };
  return { gate, widget, client, view, press };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('captcha states', () => {
  it('says it is checking while the widget works on its own', () => {
    expect(form().gate.message()).toBe(CHECKING);
  });

  it('press with no token when the person has to act: no call, no spinner, message and focus', async () => {
    const f = form();
    f.gate.interaction(true);
    void f.press();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.client).not.toHaveBeenCalled();
    expect(f.view.started).toBe(0);
    expect(f.gate.message()).toBe(COMPLETE);
    expect(f.widget.focus).toHaveBeenCalled();
  });

  it('press while checking: waits with a line, then submits exactly once', async () => {
    const f = form();
    const first = f.press();
    void f.gate.run(f.client);
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.view.spinner).toBe(true);
    expect(f.gate.message()).toBe(WAITING);
    f.gate.setToken('t1');
    await first;
    expect(f.client).toHaveBeenCalledTimes(1);
    expect(f.client).toHaveBeenCalledWith('t1');
    expect(f.view.spinner).toBe(false);
    expect(f.gate.message()).not.toBe(WAITING);
  });

  it('gives up after 10 seconds, stops the spinner and does not submit later', async () => {
    const f = form();
    void f.press();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(f.view.spinner).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.view.spinner).toBe(false);
    expect(f.gate.message()).toBe(SLOW);
    f.gate.setToken('late');
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.client).not.toHaveBeenCalled();
  });

  it('stops waiting when the widget turns out to need the person', async () => {
    const f = form();
    void f.press();
    await vi.advanceTimersByTimeAsync(500);
    f.gate.interaction(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.view.spinner).toBe(false);
    expect(f.gate.message()).toBe(COMPLETE);
  });

  it('expired by the widget: resets and asks again', async () => {
    const f = form();
    f.gate.setToken('t1');
    f.gate.expire();
    expect(f.widget.reset).toHaveBeenCalledTimes(1);
    expect(f.gate.message()).toBe(AGAIN);
  });

  it('old token found on return: not sent, widget reset, asks again', async () => {
    const f = form();
    f.gate.setToken('t1');
    vi.setSystemTime(Date.now() + 5 * 60_000);
    void f.press();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.client).not.toHaveBeenCalled();
    expect(f.view.spinner).toBe(false);
    expect(f.widget.reset).toHaveBeenCalledTimes(1);
    expect(f.gate.message()).toBe(AGAIN);
  });

  it('after a failed attempt: resets and asks again until a new token arrives', async () => {
    const f = form(true, { error: 'wrong password' });
    f.gate.setToken('t1');
    await f.press();
    expect(f.widget.reset).toHaveBeenCalledTimes(1);
    expect(f.gate.message()).toBe(AGAIN);
    f.gate.setToken('t2');
    expect(f.gate.message()).toBe('');
  });

  it('after a successful attempt: resets without asking again', async () => {
    const f = form();
    f.gate.setToken('t1');
    await f.press();
    expect(f.widget.reset).toHaveBeenCalledTimes(1);
    expect(f.gate.message()).not.toBe(AGAIN);
  });

  it('widget error while waiting: existing message, no spinner, no call', async () => {
    const f = form();
    void f.press();
    f.gate.fail();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.view.spinner).toBe(false);
    expect(f.gate.message()).toBe(FAILED);
    void f.press();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.view.started).toBe(1);
    expect(f.gate.message()).toBe(FAILED);
    expect(f.client).not.toHaveBeenCalled();
  });

  it('with no site key the form submits as before', async () => {
    const f = form(false);
    await f.press();
    expect(f.client).toHaveBeenCalledWith(undefined);
    expect(f.view.spinner).toBe(false);
  });

  it('the widget is labelled, focusable and has a polite live region under it', () => {
    const html = renderToStaticMarkup(<TurnstileWidget siteKey="k" gate={createCaptchaGate({ enabled: true })} />);
    expect(html).toContain('aria-label="Human verification check"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toMatch(/data-testid="turnstile".*role="status" aria-live="polite"[^>]*>Checking that you are human\.\.\./);
  });
});
