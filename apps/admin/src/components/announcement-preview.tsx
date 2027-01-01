'use client';

import { AnnouncementPopup } from '@askalert/ui';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { adminRpc } from '../lib/admin-rpc';
import { popupType, type Draft, type Kind } from '../lib/announcements';
import { contentUrl } from '../lib/content-media';
import { adminBrowserClient } from '../lib/supabase-browser';

const coverSchema = z.object({ cover: z.string(), cover_alt: z.string() });

/** The cover of the post a link opens, so the preview shows what people will see. */
function usePostCover(link: string, wanted: boolean): { image: string; alt: string } | null {
  const slug = wanted && link.startsWith('blog:') ? link.slice(5) : '';
  const [found, setFound] = useState<{ slug: string; image: string; alt: string } | null>(null);
  useEffect(() => {
    const client = adminBrowserClient();
    if (!slug || !client) return;
    let live = true;
    void adminRpc(client, 'blog_post', { p_slug: slug }).then(({ data }) => {
      const post = coverSchema.safeParse(data);
      if (live && post.success && post.data.cover) setFound({ slug, image: post.data.cover, alt: post.data.cover_alt });
    });
    return () => { live = false; };
  }, [slug]);
  return found && found.slug === slug ? found : null;
}

/** How each kind looks to the person. Nothing here can be tapped. */
export function AnnouncementPreview({ draft, kind }: { draft: Draft; kind: Kind }) {
  const cover = usePostCover(draft.link, kind === 'popup' && !draft.image_path);
  const picture = draft.image_path ?? cover?.image ?? null;
  const title = draft.title || 'Your title';
  const body = draft.body || 'Your message';
  const button = draft.link ? draft.button || 'Open' : '';
  if (kind === 'popup') {
    return (
      <div className="rounded-3xl bg-navy-950/40 p-4 dark:bg-navy-950">
        <div className="mx-auto max-w-sm">
          <AnnouncementPopup
            type={popupType(draft)}
            image={picture ? contentUrl(picture) : null}
            alt={draft.image_path ? draft.image_alt : (cover?.alt ?? '')}
            title={title}
            body={body}
            close={<span aria-hidden className="flex size-11 items-center justify-center rounded-full bg-navy-950/80 text-xl text-surface">×</span>}
            actions={<>{button ? <span className="flex min-h-12 items-center justify-center rounded-full bg-orange-500 text-base font-bold text-navy-900">{button}</span> : null}<span className="mt-1 flex min-h-11 items-center justify-center text-sm font-semibold text-foreground">{button ? 'Not now' : 'Close'}</span></>}
          />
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
