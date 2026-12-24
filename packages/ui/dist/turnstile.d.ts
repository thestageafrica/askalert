import { type CaptchaGate } from './captcha-gate';
export declare function TurnstileWidget({ siteKey, gate }: {
    siteKey: string;
    gate: CaptchaGate;
}): import("react").JSX.Element;
/** `run` wraps the auth call; `widget` goes in the form. Both do nothing extra when the site key is not set. */
export declare function useTurnstile(siteKey: string | undefined): {
    run: <R extends {
        error: string | null;
    }>(call: (captchaToken?: string) => Promise<R>, onStart?: () => void) => Promise<R | null>;
    widget: import("react").JSX.Element | null;
};
//# sourceMappingURL=turnstile.d.ts.map