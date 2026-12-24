export declare const CAPTCHA_FAILED_MESSAGE = "We could not check you are human. Reload and try again.";
/**
 * Holds the one-time Turnstile token between the widget and the form. With no site key it is switched off and every call goes
 * through without a token. When it is on, nothing is submitted without one.
 */
export declare function createCaptchaGate(options: {
    enabled: boolean;
    waitMs?: number;
}): {
    failed: () => boolean;
    subscribe(listener: (failed: boolean) => void): () => undefined;
    setToken(value: string): void;
    expire(): void;
    fail(): void;
    onReset(fn: () => void): void;
    /** Runs `call` with a fresh token. A token works once, so the widget is reset after every attempt. */
    run<R extends {
        error: string | null;
    }>(call: (captchaToken?: string) => Promise<R>): Promise<R>;
};
export type CaptchaGate = ReturnType<typeof createCaptchaGate>;
//# sourceMappingURL=captcha-gate.d.ts.map