export declare const CAPTCHA_FAILED_MESSAGE = "We could not check you are human. Reload and try again.";
export declare const CAPTCHA_COMPLETE_MESSAGE = "Please complete the check above to continue.";
export declare const CAPTCHA_AGAIN_MESSAGE = "Please complete the check again.";
export declare const CAPTCHA_CHECKING_MESSAGE = "Checking that you are human...";
export declare const CAPTCHA_WAITING_MESSAGE = "Checking, one moment...";
export declare const CAPTCHA_SLOW_MESSAGE = "The check is taking too long. Reload and try again.";
/**
 * Holds the one-time Turnstile token between the widget and the form, and the one line the widget shows about it. With no
 * site key it is switched off and every call goes through without a token. When it is on, nothing is submitted without one.
 */
export declare function createCaptchaGate(options: {
    enabled: boolean;
    waitMs?: number;
}): {
    message: () => string;
    subscribe(listener: () => void): () => undefined;
    onReset(fn: () => void): void;
    onFocus(fn: () => void): void;
    setToken(value: string): void;
    /** The widget does, or no longer does, need the person to do something. */
    interaction(needed: boolean): void;
    expire(): void;
    fail(): void;
    /** The widget left the page. */
    detach(): void;
    /**
     * Runs `call` with a fresh token. Returns null when nothing was submitted; the widget then says why. `onStart` is where
     * the form turns its spinner on: only once a call is certain or being waited for. A token works once.
     */
    run<R extends {
        error: string | null;
    }>(call: (captchaToken?: string) => Promise<R>, onStart?: () => void): Promise<R | null>;
};
export type CaptchaGate = ReturnType<typeof createCaptchaGate>;
//# sourceMappingURL=captcha-gate.d.ts.map