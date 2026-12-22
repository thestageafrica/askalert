'use client';

import { useEffect, useState } from 'react';
import { Button, Sheet } from '@askalert/ui';
import {
  getPushPermissionState,
  pushStateLabel,
  subscribeToPush,
  type PushPermissionState,
} from '../../lib/app/push-client';
import {
  isPushPromptSnoozed,
  PUSH_PROMPT_DISMISSED_KEY,
  PUSH_PROMPT_PENDING_KEY,
  pushPromptView,
} from '../../lib/app/push-prompt-rules';

const FIRST_REQUEST_EVENT = 'askalert:first-request-created';

/**
 * Called right after a request is created. The next step is a full page load (static export), which would throw away
 * anything open on this page, so the wish to ask is kept for the next page, which shows the prompt and keeps it.
 */
export function notifyFirstRequestCreated() {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.sessionStorage.setItem(PUSH_PROMPT_PENDING_KEY, '1');
  } catch {
    // Storage can be off; the event below still covers a soft navigation.
  }
  window.dispatchEvent(new CustomEvent(FIRST_REQUEST_EVENT));
}

export function PushPrompt() {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<PushPermissionState>('default');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const maybeOpen = () => {
      const current = getPushPermissionState();
      setState(current);
      const snoozed = isPushPromptSnoozed(
        window.localStorage.getItem(PUSH_PROMPT_DISMISSED_KEY) ?? window.localStorage.getItem('askalert.pushPromptDismissed'),
        Date.now(),
      );
      if (pushPromptView(current, snoozed) === 'hidden') {
        window.sessionStorage.removeItem(PUSH_PROMPT_PENDING_KEY);
        return;
      }
      setOpen(true);
    };

    // The page that follows a new request loads fresh: pick up the flag the previous page left.
    if (window.sessionStorage.getItem(PUSH_PROMPT_PENDING_KEY) === '1') {
      maybeOpen();
    }
    // Only after the user creates a request, never on first load.
    window.addEventListener(FIRST_REQUEST_EVENT, maybeOpen);
    return () => window.removeEventListener(FIRST_REQUEST_EVENT, maybeOpen);
  }, []);

  const close = () => {
    window.sessionStorage.removeItem(PUSH_PROMPT_PENDING_KEY);
    setOpen(false);
  };

  const notNow = () => {
    window.localStorage.setItem(PUSH_PROMPT_DISMISSED_KEY, String(Date.now()));
    close();
  };

  // Permission is asked only here, from a real tap.
  const enable = async () => {
    setBusy(true);
    setError(null);
    const result = await subscribeToPush();
    setBusy(false);
    if (result.ok) {
      setState('enabled');
      close();
      return;
    }
    setState(result.state);
    if (result.error) setError(result.error);
  };

  const blocked = state === 'blocked';

  return (
    // The sheet stays until the buyer chooses: a tap outside it or Escape does not close it.
    <Sheet open={open} onOpenChange={() => undefined} title="Turn on notifications?">
      <p className="text-sm text-muted-foreground">
        Get a gentle ping when quotes are ready. A notification may show the business name of a vendor
        who sent you an offer. It never shows prices or contact details.
      </p>
      {state === 'ios_needs_homescreen' ? (
        <p className="mt-3 text-sm font-medium text-navy-950">
          On iPhone, add AskAlert to your Home Screen, open it from that icon, then enable
          notifications.
        </p>
      ) : null}
      {blocked ? (
        <p className="mt-3 text-sm font-medium text-navy-950">
          Notifications are blocked for AskAlert. Open your browser&apos;s site settings, allow
          notifications for this site, then come back.
        </p>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">Status: {pushStateLabel(state)}</p>
      )}
      {error ? (
        <p className="mt-2 text-xs text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-5 flex flex-col gap-2">
        {!blocked && state !== 'ios_needs_homescreen' && state !== 'unsupported' ? (
          <Button type="button" className="min-h-11 w-full" disabled={busy} onClick={() => void enable()}>
            {busy ? 'Enabling…' : 'Turn on notifications'}
          </Button>
        ) : null}
        <Button type="button" variant="secondary" className="min-h-11 w-full" onClick={notNow}>
          {blocked ? 'Got it' : 'Not now'}
        </Button>
      </div>
    </Sheet>
  );
}
