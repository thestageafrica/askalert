'use client';

import { useEffect, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import {
  confirmAutopilot,
  controlAutopilot,
  estimateAutopilotCost,
  getAutopilotStatus,
  type AutopilotStatus,
} from '../../lib/app/conversation-remote';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { useAutopilotEnabled } from '../../lib/app/use-autopilot-enabled';

export function AutopilotControls({
  requestId,
  vendorProfileId,
  className,
}: {
  requestId: string;
  vendorProfileId?: string;
  className?: string;
}) {
  const [status, setStatus] = useState<AutopilotStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [estimateLine, setEstimateLine] = useState<string | null>(null);
  const autopilotOn = useAutopilotEnabled();

  const refresh = async () => {
    if (!webSupabaseEnabled() || !requestId) return;
    const next = await getAutopilotStatus(requestId);
    if ('error' in next) return;
    setStatus(next);
  };

  useEffect(() => {
    void refresh();
  }, [requestId]);

  if (!webSupabaseEnabled()) {
    return null;
  }
  // Off for everyone: hide it, unless a mission already exists, so the buyer can still pause or stop it.
  if (autopilotOn !== true && !status?.control_state) {
    return null;
  }

  const state = status?.control_state;
  const active = status?.active === true;

  return (
    <section
      className={cn(
        'rounded-[1.25rem] border border-border/70 bg-card p-3 shadow-sm',
        className,
      )}
      aria-label="Autopilot controls"
    >
      <p className="text-[10px] font-bold uppercase tracking-wide text-orange-text">
        Autopilot
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {active
          ? 'AskAlert is negotiating within your ceiling. You approve the final deal.'
          : state
            ? `Status: ${state.replaceAll('_', ' ')}`
            : 'Turn on Autopilot to negotiate for you — after you confirm the credit cost.'}
      </p>
      {estimateLine ? (
        <p className="mt-2 text-xs font-medium text-foreground">{estimateLine}</p>
      ) : null}
      {notice ? (
        <p className="mt-2 text-xs font-medium text-navy-950">{notice}</p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {!active && state !== 'AUTOPILOT_ACTIVE' ? (
          <>
            <Button
              type="button"
              variant="secondary"
              className="min-h-11 text-xs"
              loading={busy}
              onClick={() => {
                setBusy(true);
                void estimateAutopilotCost(requestId).then((result) => {
                  setBusy(false);
                  if ('error' in result) {
                    setNotice(result.error);
                    return;
                  }
                  setEstimateLine(result.message);
                });
              }}
            >
              Estimate cost
            </Button>
            <Button
              type="button"
              className="min-h-11 text-xs"
              loading={busy}
              onClick={() => {
                setBusy(true);
                void confirmAutopilot({ requestId, confirm: true }).then((result) => {
                  setBusy(false);
                  if (!result.ok) {
                    setNotice(result.error ?? 'Could not start');
                    return;
                  }
                  setNotice(result.message ?? 'Autopilot is on.');
                  void refresh();
                });
              }}
            >
              Confirm Autopilot
            </Button>
          </>
        ) : null}
        {active ? (
          <>
            <Button
              type="button"
              variant="secondary"
              className="min-h-11 text-xs"
              loading={busy}
              onClick={() => {
                setBusy(true);
                void controlAutopilot({ requestId, action: 'pause' }).then((result) => {
                  setBusy(false);
                  setNotice(result.ok ? 'Paused.' : result.error ?? 'Failed');
                  void refresh();
                });
              }}
            >
              Pause
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="min-h-11 text-xs"
              loading={busy}
              onClick={() => {
                setBusy(true);
                void controlAutopilot({
                  requestId,
                  action: vendorProfileId ? 'take_over_vendor' : 'take_over_all',
                  vendorProfileId,
                }).then((result) => {
                  setBusy(false);
                  setNotice(
                    result.ok
                      ? result.summary ?? result.vendorLine ?? 'You are in control.'
                      : result.error ?? 'Failed',
                  );
                  void refresh();
                });
              }}
            >
              Take over
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11 text-xs"
              loading={busy}
              onClick={() => {
                setBusy(true);
                void controlAutopilot({ requestId, action: 'stop' }).then((result) => {
                  setBusy(false);
                  setNotice(result.ok ? 'Stopped.' : result.error ?? 'Failed');
                  void refresh();
                });
              }}
            >
              Stop
            </Button>
          </>
        ) : null}
        {state === 'PAUSED' || state === 'BUYER_CONTROLLED' ? (
          <>
            {state === 'PAUSED' ? (
              <Button
                type="button"
                className="min-h-11 text-xs"
                loading={busy}
                onClick={() => {
                  setBusy(true);
                  void controlAutopilot({ requestId, action: 'resume' }).then((result) => {
                    setBusy(false);
                    setNotice(result.ok ? 'Resumed.' : result.error ?? 'Failed');
                    void refresh();
                  });
                }}
              >
                Resume
              </Button>
            ) : null}
            <Button
              type="button"
              className="min-h-11 text-xs"
              loading={busy}
              onClick={() => {
                setBusy(true);
                void controlAutopilot({
                  requestId,
                  action: 'hand_back',
                  vendorProfileId,
                }).then((result) => {
                  setBusy(false);
                  setNotice(result.ok ? 'Handed back to Autopilot.' : result.error ?? 'Failed');
                  void refresh();
                });
              }}
            >
              Hand back
            </Button>
          </>
        ) : null}
      </div>
    </section>
  );
}
