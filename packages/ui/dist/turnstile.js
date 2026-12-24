'use client';
import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CAPTCHA_CHECKING_MESSAGE, CAPTCHA_WAITING_MESSAGE, createCaptchaGate } from './captcha-gate';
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
    const message = useSyncExternalStore(gate.subscribe, gate.message, gate.message);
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
                // The flexible widget is at least 300px wide; narrow phones need the compact one.
                size: holder.current.clientWidth < 300 ? 'compact' : 'flexible',
                'refresh-expired': 'manual',
                callback: (token) => gate.setToken(token),
                'expired-callback': () => gate.expire(),
                'timeout-callback': () => gate.expire(),
                'before-interactive-callback': () => gate.interaction(true),
                'after-interactive-callback': () => gate.interaction(false),
                'unsupported-callback': () => gate.fail(),
                'error-callback': () => {
                    gate.fail();
                    return true;
                },
            });
            gate.onReset(() => {
                if (widgetId)
                    api()?.reset(widgetId);
            });
            gate.onFocus(() => holder.current?.focus());
        })
            .catch(() => {
            if (!cancelled)
                gate.fail();
        });
        return () => {
            cancelled = true;
            gate.detach();
            if (widgetId)
                api()?.remove(widgetId);
        };
    }, [gate, siteKey]);
    // Neutral lines take the card's own text colour; the light auth card stays light in dark mode.
    const calm = message === CAPTCHA_CHECKING_MESSAGE || message === CAPTCHA_WAITING_MESSAGE;
    return (_jsxs("div", { className: "space-y-2", children: [_jsx("div", { ref: holder, "data-testid": "turnstile", role: "group", "aria-label": "Human verification check", tabIndex: -1, className: "flex w-full justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500" }), _jsx("p", { role: "status", "aria-live": "polite", className: !message
                    ? 'sr-only'
                    : calm
                        ? 'text-sm opacity-70'
                        : 'rounded-2xl border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger', children: message })] }));
}
/** `run` wraps the auth call; `widget` goes in the form. Both do nothing extra when the site key is not set. */
export function useTurnstile(siteKey) {
    const key = siteKey?.trim() ?? '';
    const [gate] = useState(() => createCaptchaGate({ enabled: Boolean(key) }));
    return { run: gate.run, widget: key ? _jsx(TurnstileWidget, { siteKey: key, gate: gate }) : null };
}
//# sourceMappingURL=turnstile.js.map