'use client';

/** Small pieces of the blog that sit on other screens. Each one shows nothing while there is nothing to show. */
import { cn } from '@askalert/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { blogHome, loadMyBlog, type BlogCard, type MyBlog } from '../../lib/app/blog';
import { MenuIcon } from './menu-parts';

type Mode = 'buyer' | 'vendor';
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

export function useMyBlog(): MyBlog | null {
  const [data, setData] = useState<MyBlog | null>(null);
  useEffect(() => {
    let live = true;
    void loadMyBlog().then((next) => live && setData(next));
    return () => {
      live = false;
    };
  }, []);
  return data;
}

export const Dot = () => <span role="img" aria-label="New" className="size-2.5 shrink-0 rounded-full bg-orange-500" />;

function PostRow({ post, mode, line, fresh }: { post: BlogCard; mode: Mode; line: string; fresh: boolean }) {
  return (
    <Link href={blogHome(mode, post.slug)} className={cn('flex min-h-16 items-center gap-3.5 px-4 py-3 transition hover:bg-orange-500/5 focus-visible:ring-inset', FOCUS)}>
      <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-navy-950 text-orange-500"><MenuIcon name="news" size={24} /></span>
      <span className="min-w-0 flex-1"><span className="block text-xs text-muted-foreground">{line}</span><span className="line-clamp-2 break-words text-sm font-extrabold text-foreground">{post.title}</span></span>
      {fresh ? <Dot /> : null}
    </Link>
  );
}

export function FromAskAlertView({ data, mode }: { data: MyBlog; mode: Mode }) {
  if (!data.on || data.posts.length === 0) return null;
  // The newest post, and the one before it only while that is unread too.
  const shown = data.posts.filter((post, i) => i === 0 || post.new);
  return (
    <section aria-label="From AskAlert" className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border/60 bg-card shadow-sm">
      {shown.map((post) => <PostRow key={post.slug} post={post} mode={mode} line={`From AskAlert${post.new ? ' · New' : ` · ${post.minutes} min read`}`} fresh={post.new} />)}
    </section>
  );
}

export function FromAskAlert({ mode }: { mode: Mode }) {
  const data = useMyBlog();
  return data ? <FromAskAlertView data={data} mode={mode} /> : null;
}

/** On the Plug page. The server sends a Plug post only while Plug Track is on. */
export function PlugNews({ mode }: { mode: Mode }) {
  const post = useMyBlog()?.plug;
  if (!post) return null;
  return <section aria-label="Latest Plug news" className="overflow-hidden rounded-[1.5rem] border border-border/60 bg-card"><PostRow post={post} mode={mode} line="Latest Plug news" fresh={false} /></section>;
}
