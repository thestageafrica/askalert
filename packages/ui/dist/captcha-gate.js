export const CAPTCHA_FAILED_MESSAGE = 'We could not check you are human. Reload and try again.';
export const CAPTCHA_COMPLETE_MESSAGE = 'Please complete the check above to continue.';
export const CAPTCHA_AGAIN_MESSAGE = 'Please complete the check again.';
export const CAPTCHA_CHECKING_MESSAGE = 'Checking that you are human...';
export const CAPTCHA_WAITING_MESSAGE = 'Checking, one moment...';
export const CAPTCHA_SLOW_MESSAGE = 'The check is taking too long. Reload and try again.';
/** Turnstile tokens last 300 seconds. Older than this is treated as expired, in case the widget's own timer slept. */
const TOKEN_MAX_AGE_MS = 290_000;
/**
 * Holds the one-time Turnstile token between the widget and the form, and the one line the widget shows about it. With no
 * site key it is switched off and every call goes through without a token. When it is on, nothing is submitted without one.
 */
export function createCaptchaGate(options) {
    const waitMs = options.waitMs ?? 10_000;
    let token = null;
    let issuedAt = 0;
    let failed = false;
    let interactive = false;
    let waiting = false;
    let running = false;
    let notice = null;
    let reset = () => { };
    let focus = () => { };
    let settle = null;
    const listeners = new Set();
    const changed = () => listeners.forEach((listener) => listener());
    const message = () => {
        if (!options.enabled)
            return '';
        if (failed)
            return CAPTCHA_FAILED_MESSAGE;
        if (waiting)
            return CAPTCHA_WAITING_MESSAGE;
        if (notice === 'slow')
            return CAPTCHA_SLOW_MESSAGE;
        if (notice === 'complete')
            return CAPTCHA_COMPLETE_MESSAGE;
        if (notice === 'again')
            return CAPTCHA_AGAIN_MESSAGE;
        return token || interactive ? '' : CAPTCHA_CHECKING_MESSAGE;
    };
    /** Drops the token and asks the widget for a new one. State first: a reset may answer at once. */
    const renew = (say) => {
        token = null;
        interactive = false;
        notice = say;
        changed();
        reset();
    };
    const waitForToken = () => new Promise((resolve) => {
        const done = (outcome) => {
            clearTimeout(timer);
            settle = null;
            resolve(outcome);
        };
        const timer = setTimeout(() => done('slow'), waitMs);
        settle = done;
    });
    return {
        message,
        subscribe(listener) {
            listeners.add(listener);
            return () => void listeners.delete(listener);
        },
        onReset(fn) {
            reset = fn;
        },
        onFocus(fn) {
            focus = fn;
        },
        setToken(value) {
            token = value;
            issuedAt = Date.now();
            failed = false;
            interactive = false;
            notice = null;
            settle?.('token');
            changed();
        },
        /** The widget does, or no longer does, need the person to do something. */
        interaction(needed) {
            interactive = needed;
            if (needed && settle)
                settle('interactive');
            changed();
        },
        expire() {
            renew('again');
        },
        fail() {
            token = null;
            failed = true;
            settle?.('failed');
            changed();
        },
        /** The widget left the page. */
        detach() {
            settle?.('gone');
            token = null;
            failed = false;
            interactive = false;
            notice = null;
            reset = () => { };
            focus = () => { };
            changed();
        },
        /**
         * Runs `call` with a fresh token. Returns null when nothing was submitted; the widget then says why. `onStart` is where
         * the form turns its spinner on: only once a call is certain or being waited for. A token works once.
         */
        async run(call, onStart) {
            if (!options.enabled) {
                onStart?.();
                return call(undefined);
            }
            if (running)
                return null;
            if (failed) {
                focus();
                return null;
            }
            if (token && Date.now() - issuedAt > TOKEN_MAX_AGE_MS) {
                renew('again');
                focus();
                return null;
            }
            if (!token && interactive) {
                notice = 'complete';
                changed();
                focus();
                return null;
            }
            running = true;
            try {
                onStart?.();
                if (!token) {
                    waiting = true;
                    notice = null;
                    changed();
                    const outcome = await waitForToken();
                    waiting = false;
                    if (outcome !== 'token') {
                        notice = outcome === 'slow' ? 'slow' : outcome === 'interactive' ? 'complete' : null;
                        changed();
                        if (outcome === 'interactive' || outcome === 'failed')
                            focus();
                        return null;
                    }
                }
                const value = token;
                token = null;
                let result = null;
                try {
                    result = await call(value);
                    return result;
                }
                finally {
                    renew(result && !result.error ? null : 'again');
                }
            }
            finally {
                running = false;
            }
        },
    };
}
//# sourceMappingURL=captcha-gate.js.map