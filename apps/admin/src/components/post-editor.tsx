'use client';

import { countOf, readingMinutes, renderRich } from '@askalert/core';
import { Button, Input, Select, cn } from '@askalert/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { lagosTime } from '../lib/audience';
import { contentUrl, uploadContent } from '../lib/content-media';
import { BLOG_SITE, POST_STATUS, askPosts, copySchema, linkSchema, postProblem, savedSchema, slugOf, stepsFor, type Post, type PostDesk } from '../lib/posts';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ConfirmDialog, Notice, PageHeader, Panel, StatusBadge } from './admin-ui';
import { RichEditor } from './rich-editor';

const STEP: Record<string, { label: string; ask: string; why?: boolean }> = {
  submit: { label: 'Send for review', ask: 'Send it for review? You cannot change it until it comes back.' }, publish: { label: 'Publish', ask: 'Publish it now?' }, schedule: { label: 'Schedule', ask: 'Publish it at this time?' }, back: { label: 'Back to draft', ask: 'Send it back to draft?' },
  unpublish: { label: 'Unpublish', ask: 'Take this post down? It can stay on the public site for up to 5 minutes.', why: true }, archive: { label: 'Archive', ask: 'Archive this post?', why: true }, restore: { label: 'Bring back as a draft', ask: 'Bring it back as a draft?' },
};
const area = 'w-full rounded-xl border border-border bg-surface p-3 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 dark:bg-navy-900';

function PictureField({ label, path, hint, jpeg = false, onChange }: { label: string; path: string; hint: string; jpeg?: boolean; onChange: (path: string) => void }) {
  const [said, setSaid] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold text-foreground">{label}</p>
      {path ? <img src={contentUrl(path)} alt="" className="aspect-video w-full max-w-sm rounded-2xl bg-surface-subtle object-cover" /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border px-4 text-sm font-semibold text-foreground focus-within:ring-2 focus-within:ring-orange-500">{path ? 'Change the picture' : 'Choose a picture'}
          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            const client = adminBrowserClient();
            if (!file || !client) return;
            setSaid('Adding…');
            const reply = await uploadContent(client, 'blog', file, 200 * 1024, jpeg ? 'image/jpeg' : 'image/webp');
            setSaid('problem' in reply ? reply.problem : null);
            if ('path' in reply) onChange(reply.path);
          }} /></label>
        {path ? <Button variant="ghost" onClick={() => onChange('')}>Remove</Button> : null}
      </div>
      <p role={said ? 'status' : undefined} className="text-xs text-muted-foreground">{said ?? hint}</p>
    </div>
  );
}

const Check = ({ label, on, set }: { label: string; on: boolean; set: (on: boolean) => void }) => <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-foreground"><input type="checkbox" className="size-5 accent-orange-500" checked={on} onChange={(event) => set(event.target.checked)} />{label}</label>;

export const searchLook = (title: string, description: string, path: string) => (
  <div aria-label="How it may look on Google" className="rounded-2xl border border-border/60 bg-card p-4">
    <p className="truncate text-xs text-muted-foreground">{BLOG_SITE.replace(/^https:\/\/|\/blog\/$/g, '')} › {path}</p>
    <p className="mt-1 line-clamp-1 break-words text-lg font-semibold text-foreground">{title.length > 60 ? `${title.slice(0, 58)}…` : title}</p>
    <p className="mt-0.5 line-clamp-2 break-words text-sm text-muted-foreground">{description.length > 158 ? `${description.slice(0, 156)}…` : description}</p>
  </div>
);

export function PostEditor({ start, categories, isSuper, writersPublish, limits, onBack }: { start: Post; categories: PostDesk['categories']; isSuper: boolean; writersPublish: boolean; limits: PostDesk['limits']; onBack: () => void }) {
  const [post, setPost] = useState(start);
  const [tags, setTags] = useState(start.tags.join(', '));
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [said, setSaid] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);
  const [view, setView] = useState<'write' | 'preview'>('write');
  const [step, setStep] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [time, setTime] = useState('');
  const [moveOk, setMoveOk] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const saving = useRef<Promise<Post | null> | null>(null);
  const latest = useRef({ post, tags });
  latest.current = { post, tags };
  const edits = useRef(0);
  const change = (more: Partial<Post>) => { edits.current += 1; setPost((was) => ({ ...was, ...more })); setDirty(true); };

  const save = useCallback(async (auto: boolean): Promise<Post | null> => {
    // One save at a time: each one needs the number the one before it gave back.
    while (saving.current) await saving.current;
    const work = (async () => {
      const { post: now, tags: list } = latest.current;
      const at = edits.current;
      const reply = await askPosts(adminBrowserClient(), 'admin_post_save', { p_id: now.id || null, p: { ...now, tags: list.split(',').map((t) => t.trim()).filter(Boolean) }, p_auto: auto && now.id !== '' }, savedSchema);
      if ('problem' in reply) { setSaid({ tone: 'danger', text: reply.problem }); return null; }
      const next = { ...latest.current.post, ...reply.data };
      setPost((was) => ({ ...was, ...reply.data, slug: was.slug && at !== edits.current ? was.slug : reply.data.slug }));
      latest.current = { ...latest.current, post: next };
      setSaved(new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
      if (at === edits.current) setDirty(false);
      setSaid(null);
      return next;
    })();
    saving.current = work;
    const done = await work;
    saving.current = null;
    return done;
  }, []);
  // A post that is out, or has a time, changes only when someone presses Save.
  const auto = post.can_edit && ['draft', 'review'].includes(post.status);
  useEffect(() => {
    if (!dirty || !auto || post.title.trim() === '') return;
    const timer = window.setTimeout(() => void save(true), limits.autosave_seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [dirty, auto, post, tags, save, limits.autosave_seconds]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const act = async () => {
    if (!step) return;
    const now = dirty ? await save(false) : post;
    const what = step;
    setStep(null);
    if (!now) return;
    const reply = await askPosts(adminBrowserClient(), 'admin_post_status', { p_id: now.id, p_action: what, p_reason: reason.trim(), p_at: what === 'schedule' && time ? new Date(`${time}:00+01:00`).toISOString() : null }, savedSchema);
    if ('problem' in reply) return setSaid({ tone: 'danger', text: reply.problem });
    onBack();
  };
  const steps = post.id ? stepsFor(post, isSuper, writersPublish) : [];
  const badge = POST_STATUS[post.status];
  const locked = !post.can_edit;
  return (
    <div className="space-y-4">
      <Button variant="ghost" onClick={async () => { if (dirty && !(await save(!post.id ? false : auto))) return; onBack(); }}>← All posts</Button>
      <PageHeader eyebrow="Posts" title={post.id ? post.title || 'Untitled' : 'New post'} description={[dirty ? 'Not saved yet' : saved ? `Saved at ${saved}` : null, `${readingMinutes(post.body)} min read`].filter(Boolean).join(' · ')} actions={<StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>} />
      {said ? <Notice tone={said.tone}>{said.text}</Notice> : null}
      {locked ? <Notice tone="info">You can read this post, not change it.{post.status === 'review' ? ' Send it back to draft first.' : ''}</Notice> : null}
      <fieldset disabled={locked} className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="min-w-0 space-y-4">
          <Panel title="Text">
            <div className="space-y-4">
              <Input label="Title" value={post.title} maxLength={120} onChange={(event) => change({ title: event.target.value })} />
              <label className="block space-y-1 text-sm font-semibold text-foreground">Summary<textarea rows={2} maxLength={300} value={post.excerpt} onChange={(event) => change({ excerpt: event.target.value })} className={cn(area, 'font-normal')} /></label>
              <div role="group" aria-label="View" className="flex gap-2 xl:hidden">{(['write', 'preview'] as const).map((side) => <button key={side} type="button" aria-pressed={view === side} onClick={() => setView(side)} className={cn('min-h-11 rounded-full border px-4 text-sm font-semibold text-foreground', view === side ? 'border-orange-500 bg-orange-500/15' : 'border-border')}>{side === 'write' ? 'Write' : 'Preview'}</button>)}</div>
              <div className="grid min-w-0 gap-4 xl:grid-cols-2">
                <div className={cn('min-w-0', view === 'preview' && 'hidden xl:block')}><RichEditor label="Post" kind="blog" maxBytes={200 * 1024} rows={22} maxLength={60000} value={post.body} onChange={(body) => change({ body })} /></div>
                <div aria-label="Preview" className={cn('rich min-w-0 break-words rounded-2xl border border-border/60 bg-card p-4 text-foreground', view === 'write' && 'hidden xl:block')} dangerouslySetInnerHTML={{ __html: renderRich(post.body, { mode: 'web', siteUrl: 'https://www.askalert.com', imageUrl: contentUrl }) || '<p>The preview shows here.</p>' }} />
              </div>
            </div>
          </Panel>
          <Panel title="Search and sharing" description="Leave these empty to use the title and the summary.">
            <div className="space-y-4">
              {searchLook(`${post.seo_title || post.title || 'The title'} | AskAlert`, post.seo_description || post.excerpt || 'The summary shows here.', `blog › ${post.slug || slugOf(post.title) || 'address'}`)}
              <Input label="Search title" value={post.seo_title} maxLength={70} hint={`${post.seo_title.length} of 70. Google shows about 60, with “| AskAlert” at the end.`} onChange={(event) => change({ seo_title: event.target.value })} />
              <Input label="Search description" value={post.seo_description} maxLength={170} hint={`${post.seo_description.length} of 170. 70 to 155 reads best.`} onChange={(event) => change({ seo_description: event.target.value })} />
              <Input label="Address" value={post.slug} maxLength={80} disabled={post.published_at !== null && !moveOk} placeholder={slugOf(post.title)} hint={post.published_at && !moveOk ? 'People may have shared this address.' : `askalert.com/blog/${post.slug || slugOf(post.title)}/`} onChange={(event) => change({ slug: event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} />
              {post.published_at && isSuper && !moveOk ? <Button variant="ghost" onClick={() => setMoveOk(true)}>Change the address</Button> : null}
              {moveOk && post.slug !== start.slug ? <Notice tone="warning">The post moves to the new address when you save. Old links still open it, and search engines take some days to follow.</Notice> : null}
              <Input label="Canonical address" value={post.canonical} maxLength={250} placeholder="https://" hint="Only when this post was first published on another site. Otherwise leave it empty." onChange={(event) => change({ canonical: event.target.value.trim() })} />
              <Check label="Keep this post out of Google and Bing" on={post.noindex} set={(noindex) => change({ noindex })} />
              <PictureField label="Share picture" path={post.share_image} jpeg hint="For WhatsApp and Facebook. Empty uses the cover." onChange={(share_image) => change({ share_image })} />
            </div>
          </Panel>
        </div>
        <div className="min-w-0 space-y-4">
          <Panel title="Details">
            <div className="space-y-4">
              <PictureField label="Cover picture" path={post.cover} hint="A wide picture, 16 by 9. It is made small for you." onChange={(cover) => change({ cover })} />
              <Input label="What the cover shows" value={post.cover_alt} maxLength={200} onChange={(event) => change({ cover_alt: event.target.value })} />
              <Select label="Category" value={post.category} options={categories.map((c) => ({ value: c.slug, label: c.name }))} onChange={(event) => change({ category: event.target.value })} />
              <Input label="Tags" value={tags} hint="With commas, up to 8." maxLength={260} onChange={(event) => { edits.current += 1; setTags(event.target.value); setDirty(true); }} />
              <Input label="By" value={post.byline} maxLength={60} onChange={(event) => change({ byline: event.target.value })} />
              {isSuper ? <><Check label="Pin to the top of the blog" on={post.pinned} set={(pinned) => change({ pinned })} /><Check label="Show first on the homepage" on={post.featured} set={(featured) => change({ featured })} /></> : null}
            </div>
          </Panel>
        </div>
      </fieldset>
      <Panel title="What next">
        <div className="space-y-3">
          {post.id && post.problem ? <p className="text-sm text-muted-foreground">Before it can go out: {postProblem(post.problem)}</p> : null}
          <div className="flex flex-wrap gap-2">
            {locked ? null : <Button variant="secondary" disabled={!dirty || !post.title.trim()} onClick={() => void save(false)}>Save</Button>}
            {steps.map((what) => <Button key={what} variant={what === 'publish' || what === 'submit' ? 'primary' : 'secondary'} disabled={what === 'schedule' && !time} onClick={() => { setReason(''); setStep(what); }}>{STEP[what]!.label}</Button>)}
            {post.id ? <Button variant="ghost" onClick={async () => { const reply = await askPosts(adminBrowserClient(), 'admin_post_preview', { p_id: post.id }, linkSchema); if ('problem' in reply) setSaid({ tone: 'danger', text: reply.problem }); else setLink(`${BLOG_SITE}preview/?k=${reply.data.key}`); }}>Make a preview link</Button> : null}
          </div>
          {steps.includes('schedule') ? <Input label="Publish at, Lagos time" type="datetime-local" value={time} hint="It goes out within 5 minutes of this time." onChange={(event) => setTime(event.target.value)} /> : null}
          {link ? <div className="space-y-2"><Input label="Preview link" readOnly value={link} hint={`Anyone with the link can read the draft for ${countOf(limits.preview_days, 'day')}. A new link ends this one.`} onFocus={(event) => event.target.select()} onChange={() => undefined} /><Button variant="secondary" onClick={() => void navigator.clipboard.writeText(link).then(() => setSaid({ tone: 'success', text: 'The link is copied.' }), () => undefined)}>Copy link</Button></div> : null}
        </div>
      </Panel>
      {post.revisions.length ? (
        <Panel title="Older copies" description={`The last ${limits.revisions}. Bringing one back changes the text here, and saving keeps today’s text as a copy.`}>
          <ul className="divide-y divide-border/60">{post.revisions.map((row) => (
            <li key={row.id} className="flex items-center justify-between gap-2 py-1 text-sm"><span className="min-w-0 break-words text-foreground">{row.title}<span className="block text-xs text-muted-foreground">{lagosTime(row.at)}{row.by ? ` · ${row.by}` : ''}</span></span>
              {locked ? null : <Button variant="ghost" onClick={async () => { const reply = await askPosts(adminBrowserClient(), 'admin_post_revision', { p_id: row.id }, copySchema); if ('problem' in reply) setSaid({ tone: 'danger', text: reply.problem }); else { change(reply.data); window.scrollTo({ top: 0 }); } }}>Use this</Button>}</li>
          ))}</ul>
        </Panel>
      ) : null}
      <ConfirmDialog open={step !== null} title={step ? STEP[step]!.ask : ''} description={post.title} confirmLabel={step ? STEP[step]!.label : ''} danger={step === 'unpublish' || step === 'archive'} disabled={step !== null && Boolean(STEP[step]!.why) && post.status === 'published' && reason.trim().length < 5} onCancel={() => setStep(null)} onConfirm={() => void act()}>
        {step && STEP[step]!.why && post.status === 'published' ? <Input label="Why?" hint="At least 5 characters." value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} /> : null}
      </ConfirmDialog>
    </div>
  );
}
