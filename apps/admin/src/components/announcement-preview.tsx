import { contentUrl } from '../lib/content-media';
import type { Draft, Kind } from '../lib/announcements';

function Glyph({ offer }: { offer: boolean }) {
  return (
    <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={offer ? 'M3 8h18v4H3zM5 12v9h14v-9M12 8v13M12 8S10.5 3 7.8 3A2.5 2.5 0 0 0 7.5 8H12Zm0 0s1.5-5 4.2-5A2.5 2.5 0 0 1 16.5 8H12Z' : 'M3 10v4a1 1 0 0 0 1 1h3l9 5V4L7 9H4a1 1 0 0 0-1 1Zm16-1.5a5 5 0 0 1 0 7'} />
    </svg>
  );
}

/** How each kind looks to the person. Nothing here can be tapped. */
export function AnnouncementPreview({ draft, kind }: { draft: Draft; kind: Kind }) {
  const title = draft.title || 'Your title';
  const body = draft.body || 'Your message';
  const button = draft.link ? draft.button || 'Open' : '';
  if (kind === 'popup') {
    return (
      <div className="rounded-3xl bg-navy-950/40 p-4 dark:bg-navy-950">
        <div className="mx-auto max-w-sm overflow-hidden rounded-[1.5rem] bg-card">
          <div className="relative flex min-h-36 items-center justify-center bg-navy-950 text-orange-500">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {draft.image_path ? <img src={contentUrl(draft.image_path)} alt={draft.image_alt} className="max-h-52 w-full object-cover" /> : <Glyph offer={draft.category === 'offer'} />}
            <span aria-hidden className="absolute right-2 top-2 flex size-11 items-center justify-center rounded-full bg-navy-950/70 text-xl text-white">×</span>
          </div>
          <div className="space-y-2 p-5">
            <p className="break-words text-lg font-extrabold text-foreground">{title}</p>
            <p className="whitespace-pre-line break-words text-sm text-muted-foreground">{body}</p>
            {button ? <span className="flex min-h-12 items-center justify-center rounded-2xl bg-orange-500 text-base font-bold text-navy-900">{button}</span> : null}
            <span className="flex min-h-11 items-center justify-center text-sm font-semibold text-muted-foreground">{button ? 'Not now' : 'Close'}</span>
          </div>
        </div>
      </div>
    );
  }
  if (kind === 'banner') {
    return (
      <div className="flex items-start gap-2 rounded-2xl border border-orange-500/30 bg-orange-500/10 p-3 text-sm">
        <div className="min-w-0 flex-1"><p className="break-words font-bold text-foreground">{title}</p><p className="break-words text-xs text-muted-foreground">{body}</p>{button ? <span className="mt-1 inline-block font-bold text-orange-text underline">{button}</span> : null}</div>
        <span aria-hidden className="px-2 text-xl text-muted-foreground">×</span>
      </div>
    );
  }
  if (kind === 'bell') return <div className="rounded-2xl border border-border bg-card p-3 text-sm"><p className="break-words font-bold text-foreground">{title}</p><p className="break-words text-muted-foreground">{body}</p><p className="mt-1 text-xs text-muted-foreground">Just now</p></div>;
  return (
    <div className="max-w-sm whitespace-pre-line break-words rounded-2xl rounded-tl-none border border-border bg-surface-subtle p-3 text-sm text-foreground">
      <b>{title}</b>{`\n${body}`}{draft.link ? `\n${draft.link.startsWith('https://') ? draft.link : 'https://www.askalert.com/…'}` : ''}{draft.category === 'offer' ? '\n\nReply STOP to stop these messages.' : ''}
    </div>
  );
}
