'use client';

import { Button, Input } from '@askalert/ui';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { lagosTime } from '../lib/audience';
import { BLOG_SITE, CATEGORY, NEW_POST, POST_STATUS, askPosts, deskSchema, postSchema, topSchema, type Post, type PostDesk, type PostStatus } from '../lib/posts';
import { adminBrowserClient } from '../lib/supabase-browser';
import { EmptyState, ErrorState, FilterChips, LoadingRows, Notice, PageHeader, Panel, StatusBadge } from './admin-ui';
import { PostEditor } from './post-editor';
import { SettingsGroup } from './usage-settings-panel';

function WriterSetting({ on, onSaved }: { on: boolean; onSaved: () => void }) {
  const [reason, setReason] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  return (
    <Panel title="Writers" description={on ? 'Writers can publish their own posts without a review.' : 'Writers send posts for review. Only a super admin publishes.'}>
      <div className="space-y-3">
        <Input label="Why?" hint="At least 5 characters." value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} />
        {said ? <Notice tone="danger">{said}</Notice> : null}
        <Button variant="secondary" disabled={reason.trim().length < 5} onClick={async () => { const reply = await askPosts(adminBrowserClient(), 'admin_save_blog_settings', { p_writers_publish: !on, p_reason: reason.trim() }, z.unknown()); setSaid('problem' in reply ? reply.problem : null); if ('data' in reply) { setReason(''); onSaved(); } }}>{on ? 'Ask for a review again' : 'Let writers publish'}</Button>
      </div>
    </Panel>
  );
}

export function PostsView({ data }: { data?: PostDesk }) {
  const [desk, setDesk] = useState<PostDesk | null | undefined>(data);
  const [status, setStatus] = useState<'all' | PostStatus>('all');
  const [post, setPost] = useState<Post | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const load = useCallback(async (before: string | null = null) => {
    const reply = await askPosts(adminBrowserClient(), 'admin_posts', { p_status: status === 'all' ? null : status, p_before: before }, deskSchema);
    setDesk((was) => ('data' in reply ? { ...reply.data, rows: before && was ? [...was.rows, ...reply.data.rows] : reply.data.rows } : null));
    setMore('data' in reply && reply.data.rows.length === 30);
  }, [status]);
  const show = useCallback(async (id: string) => {
    const reply = await askPosts(adminBrowserClient(), 'admin_post_open', { p_id: id }, postSchema);
    if ('data' in reply) { setPost(reply.data); window.scrollTo({ top: 0 }); } else setSaid(reply.problem);
  }, []);
  useEffect(() => { if (!data) void load(); }, [data, load]);
  useEffect(() => { const id = new URLSearchParams(window.location.search).get('id'); if (id) void show(id); }, [show]);
  if (desk === undefined) return <LoadingRows rows={5} />;
  if (desk === null) return <ErrorState message="The posts did not load." onRetry={() => void load()} />;
  if (post) return <PostEditor key={post.id || 'new'} start={post} isSuper={desk.super} writersPublish={desk.writers_publish} limits={desk.limits} onBack={() => { setPost(null); void load(); }} />;
  const total = Object.values(desk.counts).reduce((a, b) => a + b, 0);
  const tabs: PostStatus[] = ['review', 'scheduled', 'draft', 'published', 'archived'];
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Growth" title="Posts" description={desk.super ? 'News, tips and stories for the public blog and the apps.' : 'Your posts. Write a draft, then send it for review.'} actions={<Button onClick={() => setPost(NEW_POST)}>New post</Button>} />
      {!desk.on ? <Notice tone="info">The blog is switched off, so nobody can read published posts yet.</Notice> : null}
      {desk.on && !desk.plug_on ? <Notice tone="info">Plug Track is off, so Plug Track posts are not shown to anyone.</Notice> : null}
      <FilterChips label="Status" value={status} onChange={setStatus} options={[{ value: 'all' as const, label: `All ${total}` }, ...tabs.map((value) => ({ value, label: `${POST_STATUS[value].label} ${desk.counts[value] ?? 0}` }))]} />
      {said ? <Notice tone="danger">{said}</Notice> : null}
      {desk.rows.length === 0 ? <EmptyState title="No posts here" description="" /> : (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60 bg-card">{desk.rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center gap-x-3 px-4 py-2">
            <button type="button" onClick={() => void show(row.id)} className="flex min-h-14 min-w-0 flex-1 basis-60 items-center justify-between gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
              <span className="min-w-0"><b className="block break-words text-sm text-foreground">{row.title}</b><span className="block break-words text-xs text-muted-foreground">{[CATEGORY[row.category], row.byline ? `by ${row.byline}` : null, row.at ? lagosTime(row.at) : null, row.pinned ? 'pinned' : null, row.featured ? 'on the homepage' : null].filter(Boolean).join(' · ')}</span></span>
              <StatusBadge tone={POST_STATUS[row.status].tone}>{POST_STATUS[row.status].label}</StatusBadge>
            </button>
            {row.status === 'published' && desk.super ? <span className="flex gap-2"><Button variant="ghost" href={`/announcements/?link=blog:${row.slug}&title=${encodeURIComponent(row.title)}`}>Announce this post</Button><Button variant="ghost" href={`${BLOG_SITE}${row.slug}/`} target="_blank" rel="noopener noreferrer">Open</Button></span> : null}
          </li>
        ))}</ul>
      )}
      {more ? <Button variant="secondary" onClick={() => void load(desk.rows.at(-1)?.updated_at ?? null)}>Older posts</Button> : null}
      {desk.super ? <><WriterSetting on={desk.writers_publish} onSaved={() => void load()} /><SettingsGroup group="blog" onChanged={() => void load()} /></> : null}
    </div>
  );
}

/** On the dashboard. Nothing while no post has been read. */
export function TopPosts() {
  const [rows, setRows] = useState<z.infer<typeof topSchema>>([]);
  useEffect(() => { void askPosts(adminBrowserClient(), 'admin_top_posts', {}, topSchema).then((reply) => { if ('data' in reply) setRows(reply.data); }); }, []);
  if (rows.length === 0) return null;
  return (
    <Panel title="Most read posts" description="Views in the last 30 days.">
      <ol className="divide-y divide-border/60">{rows.map((row) => <li key={row.slug} className="flex min-h-11 items-center justify-between gap-3 text-sm"><span className="min-w-0 break-words text-foreground">{row.title}</span><b className="tabular-nums text-foreground">{row.views.toLocaleString('en-NG')}</b></li>)}</ol>
    </Panel>
  );
}
