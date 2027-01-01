'use client';

import { Button, Input } from '@askalert/ui';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { lagosTime } from '../lib/audience';
import { BLOG_SITE, NEW_POST, POST_STATUS, askPosts, deskSchema, nameOf, postSchema, topSchema, type Post, type PostDesk, type PostStatus } from '../lib/posts';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ConfirmDialog, EmptyState, ErrorState, FilterChips, LoadingRows, Notice, PageHeader, Panel, StatusBadge } from './admin-ui';
import { PostCategories } from './post-categories';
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

/** What the chosen posts can have done to them. Deleting for good is a super admin's, and only from Trash. */
function ActionBar({ chosen, trash, isSuper, days, onDone, onClear }: { chosen: string[]; trash: boolean; isSuper: boolean; days: number; onDone: (words: string) => void; onClear: () => void }) {
  const [ask, setAsk] = useState<'trash' | 'purge' | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const n = chosen.length === 1 ? '1 post' : `${chosen.length} posts`;
  const run = async (fn: string, words: string) => {
    setAsk(null);
    setBusy(true);
    const reply = await askPosts(adminBrowserClient(), fn, { p_ids: chosen }, z.number());
    setBusy(false);
    if ('problem' in reply) setSaid(reply.problem);
    else { setSaid(null); onDone(`${reply.data === 1 ? '1 post' : `${reply.data} posts`} ${words}`); }
  };
  if (chosen.length === 0) return null;
  return (
    <div role="region" aria-label="Chosen posts" className="sticky bottom-3 z-10 flex flex-wrap items-center gap-2 rounded-2xl border border-orange-500/50 bg-card p-3 shadow-lg">
      <b className="mr-auto pl-1 text-sm text-foreground" aria-live="polite">{n} chosen</b>
      {said ? <span role="alert" className="text-sm font-semibold text-danger">{said}</span> : null}
      {trash ? <Button variant="secondary" disabled={busy} onClick={() => void run('admin_posts_untrash', 'brought back.')}>Bring back</Button> : <Button variant="secondary" disabled={busy} onClick={() => setAsk('trash')}>Move to Trash</Button>}
      {trash && isSuper ? <Button variant="secondary" disabled={busy} onClick={() => setAsk('purge')}>Delete for good</Button> : null}
      <Button variant="ghost" onClick={onClear}>Clear</Button>
      <ConfirmDialog open={ask !== null} danger title={ask === 'purge' ? `Delete ${n} for good?` : `Move ${n} to Trash?`} description={ask === 'purge' ? 'This cannot be undone. The audit log keeps the title and the address.' : `Readers stop seeing published posts within 5 minutes. They stay in Trash for ${days} days.`} confirmLabel={ask === 'purge' ? 'Delete for good' : 'Move to Trash'}
        onCancel={() => setAsk(null)} onConfirm={() => void (ask === 'purge' ? run('admin_posts_purge', 'deleted for good.') : run('admin_posts_trash', 'moved to Trash.'))} />
    </div>
  );
}

export function PostsView({ data }: { data?: PostDesk }) {
  const [desk, setDesk] = useState<PostDesk | null | undefined>(data);
  const [status, setStatus] = useState<'all' | 'categories' | PostStatus>('all');
  const [chosen, setChosen] = useState<string[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const [post, setPost] = useState<Post | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const load = useCallback(async (before: string | null = null) => {
    const reply = await askPosts(adminBrowserClient(), 'admin_posts', { p_status: status === 'all' || status === 'categories' ? null : status, p_before: before }, deskSchema);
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
  if (post) return <PostEditor key={post.id || 'new'} start={post} categories={desk.categories} isSuper={desk.super} writersPublish={desk.writers_publish} limits={desk.limits} onBack={() => { setPost(null); void load(); }} />;
  const trash = status === 'trashed';
  const total = Object.entries(desk.counts).reduce((sum, [key, n]) => (key === 'trashed' ? sum : sum + n), 0);
  const canChoose = desk.rows.filter((row) => row.can_delete || trash).map((row) => row.id);
  const all = canChoose.length > 0 && canChoose.every((id) => chosen.includes(id));
  const tabs: PostStatus[] = ['review', 'scheduled', 'draft', 'published', 'archived', 'trashed'];
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Growth" title="Posts" description={desk.super ? 'News, tips and stories for the public blog and the apps.' : 'Your posts. Write a draft, then send it for review.'} actions={<Button onClick={() => setPost(NEW_POST)}>New post</Button>} />
      {!desk.on ? <Notice tone="info">The blog is switched off, so nobody can read published posts yet.</Notice> : null}
      {desk.on && !desk.plug_on ? <Notice tone="info">Plug Track is off, so Plug Track posts are not shown to anyone.</Notice> : null}
      <FilterChips label="Status" value={status} onChange={(next) => { setChosen([]); setDone(null); setStatus(next); }} options={[{ value: 'all' as const, label: `All ${total}` }, ...tabs.map((value) => ({ value, label: `${value === 'trashed' ? 'Trash' : POST_STATUS[value].label} ${desk.counts[value] ?? 0}` })), ...(desk.super ? [{ value: 'categories' as const, label: `Categories ${desk.categories.length}` }] : [])]} />
      {done ? <Notice tone="success">{done}</Notice> : null}
      {trash && desk.rows.length ? <Notice tone="info">Posts here are deleted for good after {desk.trash_days} days.</Notice> : null}
      {said ? <Notice tone="danger">{said}</Notice> : null}
      {status === 'categories' ? <PostCategories categories={desk.categories} onChanged={() => void load()} /> : desk.rows.length === 0 ? <EmptyState title={trash ? 'Trash is empty' : 'No posts here'} description="" /> : (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60 bg-card">
          {canChoose.length ? <li className="bg-card-muted px-4"><label className="flex min-h-11 w-fit cursor-pointer items-center gap-3 text-xs font-bold text-muted-foreground"><input type="checkbox" className="size-5 accent-orange-500" checked={all} onChange={() => setChosen(all ? [] : canChoose)} />Choose all on this list</label></li> : null}
          {desk.rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center gap-x-3 px-4 py-2">
            {canChoose.includes(row.id) ? <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center"><span className="sr-only">Choose {row.title}</span><input type="checkbox" className="size-5 accent-orange-500" checked={chosen.includes(row.id)} onChange={(event) => setChosen((was) => (event.target.checked ? [...was, row.id] : was.filter((id) => id !== row.id)))} /></label> : null}
            <button type="button" onClick={() => void show(row.id)} className="flex min-h-14 min-w-0 flex-1 basis-60 items-center justify-between gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
              <span className="min-w-0"><b className="block break-words text-sm text-foreground">{row.title}</b><span className="block break-words text-xs text-muted-foreground">{[nameOf(desk, row.category), row.byline ? `by ${row.byline}` : null, row.trashed_at ? `in Trash since ${lagosTime(row.trashed_at)}` : row.at ? lagosTime(row.at) : null, row.pinned ? 'pinned' : null, row.featured ? 'on the homepage' : null].filter(Boolean).join(' · ')}</span></span>
              <StatusBadge tone={POST_STATUS[row.status].tone}>{POST_STATUS[row.status].label}</StatusBadge>
            </button>
            {row.status === 'published' && desk.super ? <span className="flex gap-2"><Button variant="ghost" href={`/announcements/?link=blog:${row.slug}&title=${encodeURIComponent(row.title)}`}>Announce this post</Button><Button variant="ghost" href={`${BLOG_SITE}${row.slug}/`} target="_blank" rel="noopener noreferrer">Open</Button></span> : null}
          </li>
        ))}</ul>
      )}
      {status === 'categories' ? null : <ActionBar chosen={chosen} trash={trash} isSuper={desk.super} days={desk.trash_days} onClear={() => setChosen([])} onDone={(words) => { setChosen([]); setDone(words); void load(); }} />}
      {more && status !== 'categories' ? <Button variant="secondary" onClick={() => void load(desk.rows.at(-1)?.updated_at ?? null)}>Older posts</Button> : null}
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
