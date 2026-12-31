'use client';

/** The person's own invite code: share, copy, a QR to show, and a new code. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Sheet, Skeleton, useToast } from '@askalert/ui';
import { inviteMessage, inviteUrl, loadMyCode, newCode, waShare } from '../../lib/plug/my-code';
import { groupCode, type SignUpSide } from '../../lib/plug/referral-code';
import { qrPath } from '../../lib/plug/qr';

const card = 'rounded-[1.5rem] border border-border/60 bg-card p-5';
type Panel = 'share' | 'qr' | 'renew' | null;
export type Invite = {
  state: 'loading' | 'failed' | 'verify' | 'ready';
  code: string;
  message: string;
  panel: Panel;
  busy: boolean;
  setPanel: (panel: Panel) => void;
  copy: (what: 'code' | 'link') => void;
  share: () => void;
  renew: () => void;
};

/** One code for the whole page, so that the invite card, the friends card and the sheets always show the same one. */
export function useInvite(mode: SignUpSide, shareText: string | null): Invite {
  const { toast } = useToast();
  const [state, setState] = useState<Invite['state']>('loading');
  const [code, setCode] = useState('');
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);
  const wanted = shareText !== null;

  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void loadMyCode(mode).then(({ data }) => {
      if (!live) return;
      setCode(data?.code ?? '');
      setState(!data ? 'failed' : data.code ? 'ready' : 'verify');
    });
    return () => {
      live = false;
    };
  }, [mode, wanted]);

  const message = inviteMessage(shareText ?? '', code);
  const copy = useCallback(async (what: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(what === 'code' ? code : inviteUrl(code));
      toast({ title: 'Copied', tone: 'success', durationMs: 1500 });
    } catch {
      toast({ title: 'We could not copy it', description: 'Use Invite friends to send it instead.', tone: 'warning' });
    }
  }, [code, toast]);
  const share = async () => {
    if (!navigator.share) return setPanel('share');
    try {
      await navigator.share({ text: message });
    } catch (error) {
      // Closing the phone's own share sheet is not a fault. Anything else opens ours.
      if (!(error instanceof DOMException && error.name === 'AbortError')) setPanel('share');
    }
  };
  const renew = async () => {
    setBusy(true);
    const { data, error } = await newCode(mode);
    setBusy(false);
    setPanel(null);
    if (data?.code) setCode(data.code);
    toast(data?.code ? { title: 'You have a new code', tone: 'success' }
      : { title: error?.includes('rate_limited') ? 'You have changed your code too many times today. Try again tomorrow.' : 'We could not change your code. Try again.', tone: 'warning' });
  };
  return { state, code, message, panel, busy, setPanel, copy: (what) => void copy(what), share: () => void share(), renew: () => void renew() };
}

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

const icon = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;
const ShareIcon = () => <svg {...icon} className="size-5"><path d="M14 5l7 6-7 6v-4c-5 0-8 1.5-11 6 .5-6 4-10 11-10.5V5Z" /></svg>;
const ChatIcon = () => <svg {...icon} className="size-4"><path d="M3.5 20.5 5 16a8.5 8.5 0 1 1 3.2 3.1l-4.7 1.4ZM9 9.5c0 3 2.5 5.5 5.5 5.5" /></svg>;
const LinkIcon = () => <svg {...icon} className="size-4"><path d="M10 14a4 4 0 0 0 6 .4l2.6-2.6a4 4 0 0 0-5.7-5.7L11.7 7.3M14 10a4 4 0 0 0-6-.4l-2.6 2.6a4 4 0 0 0 5.7 5.7l1.2-1.2" /></svg>;
const quiet = 'inline-flex min-h-11 items-center px-2 text-sm font-bold text-orange-text underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 rounded-lg';

export function PlugInviteView({ invite, done = false }: { invite: Invite; done?: boolean }) {
  const { code, message, panel, setPanel } = invite;
  const close = (open: boolean) => { if (!open) setPanel(null); };
  const WhatsApp = () => <Button className="min-h-11" variant="secondary" href={waShare(message)} target="_blank" rel="noopener noreferrer"><ChatIcon />WhatsApp</Button>;
  return (
    <section aria-labelledby="plug-invite" className={card}>
      <h2 id="plug-invite" className="text-base font-extrabold text-foreground">Invite a friend</h2>
      <p className="mt-0.5 text-sm text-muted-foreground">{done ? 'You have reached every reward. Friends can still join with your code.' : 'You earn credit when a friend joins and uses AskAlert.'}</p>
      <button type="button" aria-label={`Copy your code, ${code.split('').join(' ')}`} onClick={() => invite.copy('code')} className="mt-3 flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border border-dashed border-muted-foreground/50 px-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
        <span className="font-mono text-2xl font-bold tracking-widest text-foreground">{groupCode(code)}</span>
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border text-foreground"><svg {...icon} className="size-5"><rect x="9" y="9" width="11" height="11" rx="2.5" /><path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" /></svg></span>
      </button>
      <Button className="mt-3 min-h-12 w-full" onClick={invite.share}><ShareIcon />Invite friends</Button>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <WhatsApp />
        <Button className="min-h-11" variant="secondary" onClick={() => invite.copy('link')}><LinkIcon />Copy link</Button>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2">
        <button type="button" aria-haspopup="dialog" className={quiet} onClick={() => setPanel('qr')}>Show QR</button>
        <button type="button" aria-haspopup="dialog" className={quiet} onClick={() => setPanel('renew')}>Get a new code</button>
      </div>
      <Sheet open={panel === 'share'} onOpenChange={close} title="Invite friends">
        <div className="space-y-3">
          <p className="break-words rounded-2xl bg-card-muted p-3 text-sm text-foreground">{message}</p>
          <div className="grid gap-2">
            <WhatsApp />
            <Button className="min-h-11" variant="secondary" onClick={() => invite.copy('link')}>Copy link</Button>
            <Button className="min-h-11" variant="secondary" onClick={() => invite.copy('code')}>Copy code</Button>
          </div>
        </div>
      </Sheet>
      <Sheet open={panel === 'qr'} onOpenChange={close} title="Your QR code">
        <div className="space-y-3 text-center">
          <InviteQr code={code} />
          <p className="font-mono text-2xl font-bold tracking-widest text-foreground">{groupCode(code)}</p>
          <p className="text-sm text-muted-foreground">Your friend points their camera at it to open your invite link.</p>
        </div>
      </Sheet>
      <Sheet open={panel === 'renew'} onOpenChange={close} title="Get a new code?">
        <div className="space-y-4">
          <p className="text-sm text-foreground">Your old code, your old link and your old QR stop working at once. Friends who already joined still count.</p>
          <div className="grid gap-2">
            <Button className="min-h-11" loading={invite.busy} loadingText="Making it…" onClick={invite.renew}>Get a new code</Button>
            <Button className="min-h-11" variant="secondary" disabled={invite.busy} onClick={() => setPanel(null)}>Keep this one</Button>
          </div>
        </div>
      </Sheet>
    </section>
  );
}

export function PlugInvite({ invite, done }: { invite: Invite; done: boolean }) {
  if (invite.state === 'ready') return <PlugInviteView invite={invite} done={done} />;
  if (invite.state === 'loading') return <Skeleton className="h-64 w-full" />;
  if (invite.state === 'failed') return <p role="status" className={`${card} text-sm text-muted-foreground`}>We could not load your invite code. Check your connection and open this page again.</p>;
  return (
    <section className={`${card} space-y-3`}>
      <p className="text-sm text-foreground">Verify your WhatsApp number to get your invite code.</p>
      <Button href="/app/account/" className="min-h-11 w-full">Verify your number</Button>
    </section>
  );
}
