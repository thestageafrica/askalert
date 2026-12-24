'use client';
import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { CAPTCHA_FAILED_MESSAGE, createCaptchaGate } from './captcha-gate';
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const api = () => globalThis.turnstile;
let loading = null;
function loadScript() {
    if (api())
        return Promise.resolve();
    loading ??= new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = SCRIPT_URL;
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => {
            loading = null;
            script.remove();
            reject(new Error('turnstile_load_failed'));
        };
        document.head.appendChild(script);
    });
    return loading;
}
export function TurnstileWidget({ siteKey, gate }) {
    const holder = useRef(null);
    const [failed, setFailed] = useState(() => gate.failed());
    useEffect(() => gate.subscribe(setFailed), [gate]);
    useEffect(() => {
        let cancelled = false;
        let widgetId = null;
        loadScript()
            .then(() => {
            const turnstile = api();
            if (cancelled || !holder.current)
                return;
            if (!turnstile)
                return gate.fail();
            widgetId = turnstile.render(holder.current, {
                sitekey: siteKey,
                size: 'flexible',
                callback: (token) => gate.setToken(token),
                'expired-callback': () => gate.expire(),
                'error-callback': () => {
                    gate.fail();
                    return true;
                },
            });
            gate.onReset(() => {
                if (widgetId)
                    api()?.reset(widgetId);
            });
        })
            .catch(() => {
            if (!cancelled)
                gate.fail();
        });
        return () => {
            cancelled = true;
            gate.onReset(() => { });
            gate.expire();
            if (widgetId)
                api()?.remove(widgetId);
        };
    }, [gate, siteKey]);
    return (_jsxs("div", { children: [_jsx("div", { ref: holder, "data-testid": "turnstile" }), failed ? (_jsx("p", { role: "alert", className: "rounded-2xl border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger", children: CAPTCHA_FAILED_MESSAGE })) : null] }));
}
/** `run` wraps the auth call; `widget` goes in the form. Both do nothing extra when the site key is not set. */
export function useTurnstile(siteKey) {
    const key = siteKey?.trim() ?? '';
    const [gate] = useState(() => createCaptchaGate({ enabled: Boolean(key) }));
    return { run: gate.run, widget: key ? _jsx(TurnstileWidget, { siteKey: key, gate: gate }) : null };
}
//# sourceMappingURL=turnstile.js.map