'use client';

/** The person's own invite code: copy, share, a QR to show, and a new code. */
import { useEffect, useMemo, useState } from 'react';
import { Button, Skeleton } from '@askalert/ui';
import { inviteMessage, inviteUrl, loadMyCode, newCode, waShare, type MyCode } from '../../lib/plug/my-code';
import { groupCode, type SignUpSide } from '../../lib/plug/referral-code';
import { qrPath } from '../../lib/plug/qr';

function InviteQr({ code }: { code: string }) {
  const { path, size } = useMemo(() => qrPath(inviteUrl(code)), [code]);
  // Always dark on light, also in dark mode: many cameras cannot read it the other way round.
  return (
    <div className="aa-light mx-auto w-full max-w-60 rounded-2xl bg-surface p-2">
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code that opens your invite link" shapeRendering="crispEdges" className="w-full text-navy-950">
        <path d={path} fill="currentColor" />
      </svg>
    </div>
  );
}

type ViewProps = {
  code: string;
  notice: string;
  busy: boolean;
  onCopy: (what: 'code' | 'link') => void;
  onShare: () => void;
  onRenew: () => void;
};

export function PlugInviteView({ code, notice, busy, onCopy, onShare, onRenew }: ViewProps) {
  const [open, setOpen] = useState<'qr' | 'renew' | null>(null);
  const toggle = (next: 'qr' | 'renew') => setOpen((now) => (now === next ? null : next));
  return (
    <section aria-labelledby="plug-invite" className="space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-5">
      <h2 id="plug-invite" className="text-sm font-extrabold text-foreground">Your invite code</h2>
      <p className="select-all font-mono text-3xl font-extrabold tracking-widest text-foreground">{groupCode(code)}</p>
      <div className="grid grid-cols-2 gap-2">
        <Button className="min-h-11" onClick={onShare}>Share</Button>
        <Button className="min-h-11" variant="secondary" href={waShare(inviteMessage(code))} target="_blank" rel="noopener noreferrer">WhatsApp</Button>
        <Button className="min-h-11" variant="secondary" onClick={() => onCopy('code')}>Copy code</Button>
        <Button className="min-h-11" variant="secondary" onClick={() => onCopy('link')}>Copy link</Button>
        <Button className="min-h-11" variant="secondary" aria-expanded={open === 'qr'} onClick={() => toggle('qr')}>{open === 'qr' ? 'Hide QR' : 'Show QR'}</Button>
        <Button className="min-h-11" variant="secondary" aria-expanded={open === 'renew'} onClick={() => toggle('renew')}>New code</Button>
      </div>
      {open === 'qr' ? <InviteQr code={code} /> : null}
      {open === 'renew' ? (
        <div className="space-y-2 rounded-2xl border border-border/60 bg-background p-3">
          <p className="text-sm text-foreground">Your old code and link stop working at once. Friends who already joined still count.</p>
          <div className="flex gap-2">
            <Button className="min-h-11 flex-1" loading={busy} loadingText="Making it…" onClick={onRenew}>Get a new code</Button>
            <Button className="min-h-11 flex-1" variant="secondary" onClick={() => setOpen(null)}>Keep this one</Button>
          </div>
        </div>
      ) : null}
      <p role="status" aria-live="polite" className="text-sm text-muted-foreground">{notice}</p>
    </section>
  );
}

export function PlugInvite({ mode }: { mode: SignUpSide }) {
  const [mine, setMine] = useState<MyCode | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void loadMyCode(mode).then(({ data }) => {
      if (!live) return;
      setMine(data);
      setFailed(!data);
    });
    return () => {
      live = false;
    };
  }, [mode]);

  if (failed) return <p role="status" className="rounded-[1.5rem] border border-border/60 bg-card p-5 text-sm text-muted-foreground">We could not load your invite code. Check your connection and open this page again.</p>;
  if (!mine) return <Skeleton className="h-56 w-full" />;
  if (!mine.code) {
    return (
      <section className="space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-5">
        <p className="text-sm text-foreground">Verify your WhatsApp number to get your invite code.</p>
        <Button href="/app/account/" className="min-h-11 w-full">Verify your number</Button>
      </section>
    );
  }
  const code = mine.code;

  const copy = async (what: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(what === 'code' ? code : inviteUrl(code));
      setNotice(what === 'code' ? 'Code copied.' : 'Link copied.');
    } catch {
      setNotice('We could not copy it. Press and hold the code to copy it.');
    }
  };
  const share = async () => {
    if (!navigator.share) return copy('link');
    // Closing the share sheet is not an error.
    await navigator.share({ text: inviteMessage(code) }).catch(() => undefined);
  };
  const renew = async () => {
    setBusy(true);
    const { data, error } = await newCode(mode);
    setBusy(false);
    if (data?.code) setMine(data);
    setNotice(data?.code ? 'You have a new code.' : error?.includes('rate_limited') ? 'You have changed your code too many times today. Try again tomorrow.' : 'We could not change your code. Try again.');
  };
  return <PlugInviteView code={code} notice={notice} busy={busy} onCopy={(what) => void copy(what)} onShare={() => void share()} onRenew={() => void renew()} />;
}
