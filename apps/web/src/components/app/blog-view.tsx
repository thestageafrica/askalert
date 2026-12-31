'use client';

import { renderRich } from '@askalert/core';
import { Button, Skeleton } from '@askalert/ui';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { contentImage } from '../../lib/app/announcements';
import { blogHome, blogOpened, loadPost, loadPosts, type BlogCard, type BlogPost } from '../../lib/app/blog';
import { getSiteUrl } from '../../lib/site';
import { CATEGORY_LOOK, CATEGORY_NAME } from '../../lib/blog/pages';
import { AppHeader } from './app-header';

type Mode = 'buyer' | 'vendor';
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';
const panel = 'rounded-3xl border border-border/60 bg-card p-5 text-sm text-muted-foreground';
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }) : '');

const Pill = ({ category }: { category: BlogCard['category'] }) => <span className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${CATEGORY_LOOK[category]}`}>{CATEGORY_NAME[category]}</span>;
const Cover = ({ post }: { post: BlogCard }) => (post.cover ? <img src={contentImage(post.cover)} alt={post.cover_alt} width={1280} height={720} loading="lazy" decoding="async" className="aspect-video w-full rounded-2xl bg-card-muted object-cover" /> : null);

export function PostGrid({ posts, mode }: { posts: BlogCard[]; mode: Mode }) {
  return (
    <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">{posts.map((post) => (
      <li key={post.slug} className="min-w-0"><Link href={blogHome(mode, post.slug)} className={`group block rounded-2xl ${FOCUS}`}>
        <Cover post={post} /><span className="mt-3 block"><Pill category={post.category} /></span>
        <span className="mt-2 block break-words text-base font-extrabold leading-snug text-foreground group-hover:underline">{post.title}</span>
        <span className="mt-1 block text-xs text-muted-foreground">{post.minutes} min read</span>
      </Link></li>
    ))}</ul>
  );
}

export function PostReader({ post, mode }: { post: BlogPost; mode: Mode }) {
  return (
    <article className="mx-auto max-w-3xl pt-4">
      <Link href={blogHome(mode)} className={`inline-flex min-h-11 items-center text-sm font-bold text-orange-text ${FOCUS}`}>← All posts</Link>
      <p className="mt-1"><Pill category={post.category} /></p>
      <h1 className="mt-3 break-words text-2xl font-extrabold text-foreground lg:text-3xl">{post.title}</h1>
      <p className="mb-5 mt-2 text-sm text-muted-foreground">{[`By ${post.byline || 'AskAlert'}`, when(post.published_at), `${post.minutes} min read`].filter(Boolean).join(' · ')}</p>
      <Cover post={post} />
      {/* Made by the one safe renderer: every character of the text is escaped first. */}
      <div className="rich mt-6 text-base text-foreground" dangerouslySetInnerHTML={{ __html: renderRich(post.body, { mode: 'web', siteUrl: getSiteUrl(), imageUrl: contentImage }) }} />
      {post.related.length ? <section aria-labelledby="read-next" className="mt-10"><h2 id="read-next" className="mb-4 text-lg font-extrabold text-foreground">Read next</h2><PostGrid posts={post.related} mode={mode} /></section> : null}
    </article>
  );
}

export function BlogView({ mode }: { mode: Mode }) {
  const slug = useSearchParams().get('post');
  const [post, setPost] = useState<BlogPost | 'missing' | null | undefined>(undefined);
  const [posts, setPosts] = useState<{ on: boolean; posts: BlogCard[]; more: boolean; page: number } | null | undefined>(undefined);
  const read = useCallback(async (page: number) => {
    const next = await loadPosts(page);
    setPosts((was) => next && { ...next, page, posts: page > 1 && was ? [...was.posts, ...next.posts] : next.posts });
  }, []);
  useEffect(() => {
    void blogOpened();
  }, []);
  useEffect(() => {
    let live = true;
    if (slug) { setPost(undefined); void loadPost(slug).then((found) => live && setPost(found)); window.scrollTo({ top: 0 }); } else void read(1);
    return () => {
      live = false;
    };
  }, [slug, read]);

  const state = slug ? post : posts;
  if (slug && post && post !== 'missing') return <div className="pb-8"><PostReader post={post} mode={mode} /></div>;
  return (
    <div>
      <AppHeader title="Blog and updates" subtitle="News, tips and vendor stories" />
      <div className="mx-auto max-w-5xl space-y-6 pb-8 pt-5">
        {state === undefined ? <div role="status" aria-label="Loading" className="space-y-4"><Skeleton className="h-48 w-full" /><Skeleton className="h-6 w-2/3" /></div> : null}
        {state === null ? <div role="status" className={panel}><p>We could not load this. Check your connection.</p><Button className="mt-3 min-h-11" onClick={() => (slug ? void loadPost(slug).then(setPost) : void read(1))}>Try again</Button></div> : null}
        {slug && post === 'missing' ? <div className={panel}><p>This post is not here any more.</p><Button href={blogHome(mode)} className="mt-3 min-h-11">See all posts</Button></div> : null}
        {!slug && posts ? (posts.posts.length ? <PostGrid posts={posts.posts} mode={mode} /> : <p className={panel}>{posts.on ? 'There are no posts yet.' : 'The blog is not open right now.'}</p>) : null}
        {!slug && posts?.more ? <Button variant="secondary" className="min-h-11" onClick={() => void read(posts.page + 1)}>Older posts</Button> : null}
      </div>
    </div>
  );
}
