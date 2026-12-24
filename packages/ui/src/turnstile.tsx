'use client';

import { useEffect, useRef, useState } from 'react';
import { CAPTCHA_FAILED_MESSAGE, createCaptchaGate, type CaptchaGate } from './captcha-gate';

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

type TurnstileApi = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};

const api = () => (globalThis as unknown as { turnstile?: TurnstileApi }).turnstile;

let loading: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (api()) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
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

export function TurnstileWidget({ siteKey, gate }: { siteKey: string; gate: CaptchaGate }) {
  const holder = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(() => gate.failed());

  useEffect(() => gate.subscribe(setFailed), [gate]);

  useEffect(() => {
    let cancelled = false;
    let widgetId: string | null = null;
    loadScript()
      .then(() => {
        const turnstile = api();
        if (cancelled || !holder.current) return;
        if (!turnstile) return gate.fail();
        widgetId = turnstile.render(holder.current, {
          sitekey: siteKey,
          size: 'flexible',
          callback: (token: string) => gate.setToken(token),
          'expired-callback': () => gate.expire(),
          'error-callback': () => {
            gate.fail();
            return true;
          },
        });
        gate.onReset(() => {
          if (widgetId) api()?.reset(widgetId);
        });
      })
      .catch(() => {
        if (!cancelled) gate.fail();
      });
    return () => {
      cancelled = true;
      gate.onReset(() => {});
      gate.expire();
      if (widgetId) api()?.remove(widgetId);
    };
  }, [gate, siteKey]);

  return (
    <div>
      <div ref={holder} data-testid="turnstile" />
      {failed ? (
        <p role="alert" className="rounded-2xl border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
          {CAPTCHA_FAILED_MESSAGE}
        </p>
      ) : null}
    </div>
  );
}

/** `run` wraps the auth call; `widget` goes in the form. Both do nothing extra when the site key is not set. */
export function useTurnstile(siteKey: string | undefined) {
  const key = siteKey?.trim() ?? '';
  const [gate] = useState(() => createCaptchaGate({ enabled: Boolean(key) }));
  return { run: gate.run, widget: key ? <TurnstileWidget siteKey={key} gate={gate} /> : null };
}
