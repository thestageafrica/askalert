export const CAPTCHA_FAILED_MESSAGE = 'We could not check you are human. Reload and try again.';
/**
 * Holds the one-time Turnstile token between the widget and the form. With no site key it is switched off and every call goes
 * through without a token. When it is on, nothing is submitted without one.
 */
export function createCaptchaGate(options) {
    const waitMs = options.waitMs ?? 30_000;
    let token = null;
    let failed = false;
    let reset = () => { };
    const waiters = new Set();
    const listeners = new Set();
    const wake = () => [...waiters].forEach((waiter) => waiter());
    const setFailed = (value) => {
        failed = value;
        listeners.forEach((listener) => listener(value));
    };
    const nextToken = () => new Promise((resolve) => {
        const current = () => (failed ? null : token);
        if (token || failed)
            return resolve(current());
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
        subscribe(listener) {
            listeners.add(listener);
            return () => void listeners.delete(listener);
        },
        setToken(value) {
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
        onReset(fn) {
            reset = fn;
        },
        /** Runs `call` with a fresh token. A token works once, so the widget is reset after every attempt. */
        async run(call) {
            if (!options.enabled)
                return call(undefined);
            const value = await nextToken();
            if (!value) {
                // The form shows the message now, so the widget drops its own copy.
                listeners.forEach((listener) => listener(false));
                return { error: CAPTCHA_FAILED_MESSAGE };
            }
            token = null;
            try {
                return await call(value);
            }
            finally {
                reset();
            }
        },
    };
}
//# sourceMappingURL=captcha-gate.js.map