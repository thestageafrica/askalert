'use client';

/** Small Plug Track pieces that sit on other screens. Each one shows nothing unless the server says so. */
import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { hideBanner, loadBanner, plugHome, progressText, requirement, takeInviteCard, type Banner, type TrackStep } from '../../lib/plug/track';
import type { SignUpSide } from '../../lib/plug/referral-code';

export function PlugBar({ step }: { step: Pick<TrackStep, 'needs' | 'need' | 'have' | 'step'> }) {
  return (
    <div className="space-y-1">
      <div role="progressbar" aria-valuemin={0} aria-valuemax={step.need} aria-valuenow={step.have} aria-valuetext={progressText(step)} aria-label={`Step ${step.step}`} className="h-2 overflow-hidden rounded-full bg-border/70">
        <div className="h-full rounded-full bg-orange-500" style={{ width: `${(step.have / step.need) * 100}%` }} />
      </div>
      <p className="text-xs font-semibold text-muted-foreground">{progressText(step)}</p>
    </div>
  );
}

export function PlugBannerView({ banner, mode, onHide }: { banner: Banner; mode: SignUpSide; onHide: () => void }) {
  return (
    <section aria-labelledby="plug-banner" className="space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="plug-banner" className="text-sm font-extrabold text-foreground">Your Plug Track: step {banner.step} of {banner.total}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{requirement(banner)}</p>
        </div>
        <button type="button" aria-label="Hide Plug Track for 7 days" onClick={onHide} className="-mr-2 -mt-2 flex size-11 shrink-0 items-center justify-center rounded-full text-xl text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
          <span aria-hidden>×</span>
        </button>
      </div>
      <PlugBar step={banner} />
      <Button href={plugHome(mode)} className="min-h-11 w-full sm:w-auto">Open</Button>
    </section>
  );
}

export function PlugBanner({ mode }: { mode: SignUpSide }) {
  const [banner, setBanner] = useState<Banner | null>(null);
  useEffect(() => {
    let live = true;
    void loadBanner(mode).then((next) => live && setBanner(next));
    return () => {
      live = false;
    };
  }, [mode]);
  if (!banner) return null;
  return <PlugBannerView banner={banner} mode={mode} onHide={() => { setBanner(null); void hideBanner(); }} />;
}

/** Once after the first finished job, once after a rating. `ready` turns true when that has happened on this screen. */
export function InviteFriendCard({ moment, ready }: { moment: 'job' | 'rating'; ready: boolean }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!ready) return;
    void takeInviteCard(moment).then((yes) => yes && setShow(true));
  }, [moment, ready]);
  if (!show) return null;
  return (
    <section aria-labelledby={`invite-${moment}`} className="space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-4">
      <h2 id={`invite-${moment}`} className="text-sm font-extrabold text-foreground">Invite a friend</h2>
      <p className="text-sm text-muted-foreground">Know someone who needs a job done? Send them your invite.</p>
      <div className="flex gap-2">
        <Button href={plugHome('buyer')} className="min-h-11 flex-1">Get my invite</Button>
        <Button variant="secondary" className="min-h-11 flex-1" onClick={() => setShow(false)}>Not now</Button>
      </div>
    </section>
  );
}
