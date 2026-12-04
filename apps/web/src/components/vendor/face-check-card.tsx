'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { identityCheckDone } from '@askalert/db';
import { Button, cn } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import {
  extractIdentityErrorCode,
  identityMessageFor,
  identityMessageForError,
  identityMessageForStatus,
  identityReplySchema,
  identityStatusAfter,
  IDENTITY_CHECK_FUNCTION,
  IDENTITY_CONSENT_VERSION,
  IDENTITY_RETURN_PARAM,
  returnedFromLiveness,
  type IdentityAction,
  type IdentityMessage,
} from '../../lib/vendor/identity-check';

const TONE_CLASS: Record<IdentityMessage['tone'], string> = {
  good: 'border-orange-500/30 bg-orange-500/10 text-foreground',
  wait: 'border-border/70 bg-card text-foreground',
  retry: 'border-danger/30 bg-danger/5 text-danger',
  info: 'border-border/70 bg-card text-muted-foreground',
};

type FaceCheckCardProps = {
  /** The face check result the server holds for this vendor. */
  status: string;
  /** Called with the new status after each reply, so the wizard can show it at once. */
  onStatusChange: (status: string) => void;
};

async function isCameraPermissionBlocked(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) return false;
  try {
    const res = await navigator.permissions.query({ name: 'camera' as PermissionName });
    return res.state === 'denied';
  } catch {
    return false;
  }
}

/**
 * Face check, done before the vendor submits. Start sends them to BytID's hosted camera page
 * after collecting consent. When they come back, the check runs once. It is billed per face
 * match, so it never runs twice.
 */
export function FaceCheckCard({ status, onStatusChange }: FaceCheckCardProps) {
  const client = authClient();
  const [busy, setBusy] = useState<IdentityAction | null>(null);
  const [latest, setLatest] = useState<IdentityMessage | null>(null);
  const [consented, setConsented] = useState(false);
  const returnHandled = useRef(false);

  // A reply from this visit wins. Otherwise show what the server already holds, such as after a reload.
  const message = latest ?? identityMessageForStatus(status);

  const statusRef = useRef(status);
  statusRef.current = status;

  const run = useCallback(
    async (action: IdentityAction) => {
      if (!client) return;
      if (action === 'start' && (await isCameraPermissionBlocked())) {
        setLatest(identityMessageForError('camera_blocked', 'start'));
        return;
      }

      setBusy(action);
      setLatest(null);

      const payload =
        action === 'start'
          ? { action: 'start' as const, consentVersion: IDENTITY_CONSENT_VERSION }
          : { action: 'check' as const };

      const { data, error } = await client.functions.invoke(IDENTITY_CHECK_FUNCTION, {
        body: payload,
      });

      if (error) {
        const code = await extractIdentityErrorCode(error, data);
        setBusy(null);
        setLatest(identityMessageForError(code, action));
        return;
      }

      const parsed = identityReplySchema.safeParse(data);
      if (!parsed.success) {
        const code = await extractIdentityErrorCode(null, data);
        setBusy(null);
        setLatest(identityMessageForError(code, action));
        return;
      }

      if (parsed.data.result === 'started' && parsed.data.url) {
        // Leaves the site for the hosted camera page. BytID sends them back here.
        window.location.assign(parsed.data.url);
        return;
      }

      setBusy(null);
      setLatest(identityMessageFor(parsed.data.result, action));
      onStatusChange(identityStatusAfter(parsed.data.result, statusRef.current));
    },
    [client, onStatusChange],
  );

  useEffect(() => {
    if (!client || returnHandled.current) return;
    if (!returnedFromLiveness(window.location.search)) return;
    returnHandled.current = true;

    // Remove the return marker so a refresh does not run the check again.
    const url = new URL(window.location.href);
    url.searchParams.delete(IDENTITY_RETURN_PARAM);
    window.history.replaceState(null, '', url.toString());

    void run('check');
  }, [client, run]);

  if (!client) return null;

  const busyNow = busy !== null;
  // No message yet means the vendor can start. After a result, only the next step is offered.
  const nextAction: IdentityAction | null = message ? message.next : 'start';
  const done = identityCheckDone(status);
  const needsConsent = !done && nextAction === 'start';

  return (
    <section
      aria-labelledby="face-check-title"
      className="mb-5 rounded-2xl border border-border/60 bg-card/80 p-4 shadow-sm"
    >
      <h3 id="face-check-title" className="text-sm font-extrabold tracking-tight text-foreground">
        Face check
      </h3>
      {done ? null : (
        <p className="mt-1 text-sm text-muted-foreground">
          You need to finish this before you can submit. We run a 20-second live camera check to
          match your face to the ID number you gave.
        </p>
      )}

      {needsConsent ? (
        <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border/60 bg-background/60 p-3 text-xs leading-relaxed text-muted-foreground">
          <input
            type="checkbox"
            className="mt-0.5 size-5 shrink-0"
            checked={consented}
            disabled={busyNow}
            onChange={(event) => setConsented(event.target.checked)}
          />
          <span>
            <span className="block font-semibold text-foreground">
              I agree to the live face check
            </span>
            <span>
              Your live camera image and ID number are sent securely to our verification partner,
              BytID, only to confirm your identity. AskAlert stores only the verification result
              and safe scores, never the camera video. Partner records are cleared within 30 days.
            </span>
          </span>
        </label>
      ) : null}

      {message ? (
        <div
          role="status"
          className={cn(
            'mt-3 rounded-xl border px-3 py-2 text-sm font-medium',
            TONE_CLASS[message.tone],
          )}
        >
          <p>{message.text}</p>
          {message.showSupport ? (
            <p className="mt-1.5 text-xs text-muted-foreground">
              Need help? Email{' '}
              <a
                href="mailto:support@askalert.com"
                className="font-semibold text-foreground underline underline-offset-2"
              >
                support@askalert.com
              </a>{' '}
              and our team can verify your ID by hand.
            </p>
          ) : null}
        </div>
      ) : null}

      {nextAction ? (
        <div className="mt-3">
          <Button
            className="min-h-11 w-full"
            disabled={busyNow || (needsConsent && !consented)}
            onClick={() => void run(nextAction)}
          >
            {busy === 'check'
              ? 'Checking…'
              : busy === 'start'
                ? 'Opening camera check…'
                : nextAction === 'check'
                  ? 'Check again'
                  : message
                    ? 'Start face check again'
                    : 'Start face check'}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
