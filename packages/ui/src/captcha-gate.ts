export const CAPTCHA_FAILED_MESSAGE = 'We could not check you are human. Reload and try again.';

/**
 * Holds the one-time Turnstile token between the widget and the form. With no site key it is switched off and every call goes
 * through without a token. When it is on, nothing is submitted without one.
 */
export function createCaptchaGate(options: { enabled: boolean; waitMs?: number }) {
  const waitMs = options.waitMs ?? 30_000;
  let token: string | null = null;
  let failed = false;
  let reset = () => {};
  const waiters = new Set<() => void>();
  const listeners = new Set<(failed: boolean) => void>();
  const wake = () => [...waiters].forEach((waiter) => waiter());
  const setFailed = (value: boolean) => {
    failed = value;
    listeners.forEach((listener) => listener(value));
  };

  const nextToken = () =>
    new Promise<string | null>((resolve) => {
      const current = () => (failed ? null : token);
      if (token || failed) return resolve(current());
      const done = () => {
        clearTimeout(timer);
        waiters.delete(done);
        resolve(current());
      };
      const timer = setTimeout(done, waitMs);
      waiters.add(done);
    });

  return {
    failed: () => failed,
    subscribe(listener: (failed: boolean) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    setToken(value: string) {
      token = value;
      setFailed(false);
      wake();
    },
    expire() {
      token = null;
    },
    fail() {
      token = null;
      setFailed(true);
      wake();
    },
    onReset(fn: () => void) {
      reset = fn;
    },
    /** Runs `call` with a fresh token. A token works once, so the widget is reset after every attempt. */
    async run<R extends { error: string | null }>(call: (captchaToken?: string) => Promise<R>): Promise<R> {
      if (!options.enabled) return call(undefined);
      const value = await nextToken();
      if (!value) {
        // The form shows the message now, so the widget drops its own copy.
        listeners.forEach((listener) => listener(false));
        return { error: CAPTCHA_FAILED_MESSAGE } as R;
      }
      token = null;
      try {
        return await call(value);
      } finally {
        reset();
      }
    },
  };
}

export type CaptchaGate = ReturnType<typeof createCaptchaGate>;
