'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  onboardingStepHref,
  vendorStatusView,
  type VendorStatusView,
  type VendorStepId,
} from '@askalert/db';
import { Button, cn } from '@askalert/ui';
import { useApprovedSeen } from '../../lib/vendor/approved-seen';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { MISSING_LABEL_CONTEXT } from '../../lib/vendor/verification';

const TONE_CLASS: Record<VendorStatusView['tone'], string> = {
  neutral: 'border-border/60 bg-card',
  waiting: 'border-orange-500/30 bg-orange-500/10',
  action: 'border-orange-500/40 bg-orange-500/10',
  good: 'border-success/30 bg-success/10',
  bad: 'border-danger/30 bg-danger/5',
};

/**
 * What the admin decided, in plain words. It reads the real status from the server.
 * "Fix this" goes to the step that holds the item. The wizard passes its own onFix so it can
 * stay on the page. Anywhere else, the vendor is taken to the wizard at that step.
 */
export function VendorStatusPanel({
  onFix,
  resubmit = 'here',
}: {
  onFix?: (step: VendorStepId) => void;
  /** "here" sends the profile back from this panel. "review_step" points to the wizard's Review step. */
  resubmit?: 'here' | 'review_step';
}) {
  const router = useRouter();
  const { draft, submitOnboarding } = useVendorStore();
  const approved = draft.status === 'approved';
  const { seen, dismiss } = useApprovedSeen(approved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const view = useMemo(
    () =>
      vendorStatusView({
        status: draft.status,
        reviewReason: draft.reviewReason,
        reviewItems: draft.reviewItems,
        tiers: draft.verificationTiers,
        labelContext: MISSING_LABEL_CONTEXT,
      }),
    [draft.status, draft.reviewReason, draft.reviewItems, draft.verificationTiers],
  );

  // The good news is said once. Every other state stays on the screen.
  if (draft.status === 'draft' || (approved && seen !== false)) {
    return null;
  }

  const fix = (step: VendorStepId) => {
    setError(null);
    if (onFix) {
      onFix(step);
      return;
    }
    router.push(onboardingStepHref(step));
  };

  const sendBack = async () => {
    setError(null);
    setBusy(true);
    const result = await submitOnboarding();
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
    }
  };

  return (
    <section
      aria-live="polite"
      aria-label="Your vendor status"
      className={cn('rounded-[1.5rem] border p-5 shadow-sm', TONE_CLASS[view.tone])}
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-xl font-extrabold tracking-tight text-foreground">{view.headline}</h2>
        {approved ? (
          <button type="button" onClick={dismiss} aria-label="Close this message" className="-mr-3 -mt-3 flex size-11 shrink-0 items-center justify-center rounded-full text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
            <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        ) : null}
      </div>
      <p className="mt-2 text-sm text-foreground">{view.body}</p>

      {view.tierLabel ? (
        <p className="mt-2 text-sm font-semibold text-foreground">Your level: {view.tierLabel}</p>
      ) : null}

      {view.message ? (
        <blockquote className="mt-3 rounded-xl bg-card px-4 py-3 text-sm text-foreground">
          <span className="block text-xs font-bold uppercase tracking-wide text-muted-foreground">
            Note from our team
          </span>
          {view.message}
        </blockquote>
      ) : null}

      {view.items.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {view.items.map((item) => (
            <li
              key={item.code}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-card px-4 py-2"
            >
              <span className="text-sm font-semibold text-foreground">{item.label}</span>
              <Button
                variant="secondary"
                className="min-h-11"
                onClick={() => fix(item.step)}
                aria-label={`Fix this: ${item.label}`}
              >
                Fix this
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {view.canResubmit ? (
        <div className="mt-4">
          {resubmit === 'here' ? (
            <Button
              className="min-h-11"
              onClick={() => void sendBack()}
              loading={busy}
              loadingText="Sending"
            >
              {view.canReapply ? 'Apply again' : 'Send back for review'}
            </Button>
          ) : (
            <Button className="min-h-11" onClick={() => fix('review')}>
              Go to review
            </Button>
          )}
        </div>
      ) : null}

      {view.support ? (
        <div className="mt-4">
          <Button href={view.support.href} variant="secondary" className="min-h-11">
            {view.support.label}
          </Button>
        </div>
      ) : null}

      {error ? <p className="mt-3 text-sm font-medium text-danger">{error}</p> : null}
    </section>
  );
}
