'use client';

import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { CATEGORY_LOOK, CATEGORY_NAME } from '../../lib/blog/pages';

const schema = z.object({ posts: z.array(z.object({ slug: z.string().regex(/^[a-z0-9-]+$/), title: z.string(), category: z.enum(['news', 'tips', 'vendor_stories', 'plug']), minutes: z.number(), cover: z.string().url(), alt: z.string() })) });
type Post = z.infer<typeof schema>['posts'][number];
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

export function LatestPostsView({ posts }: { posts: Post[] }) {
  if (posts.length === 0) return null;
  return (
    <section aria-labelledby="latest-posts" className="py-12 lg:py-16">
      <div className="flex items-end justify-between gap-3">
        <h2 id="latest-posts" className="text-2xl font-extrabold text-foreground lg:text-3xl">Latest from AskAlert</h2>
        {/* The blog is made by a Cloudflare function, not by this app, so these are plain links. */}
        <a href="/blog/" className={`inline-flex min-h-11 shrink-0 items-center text-sm font-bold text-orange-text ${FOCUS}`}>All posts</a>
      </div>
      <ul className="mt-6 grid grid-cols-1 gap-8 sm:grid-cols-3 sm:gap-5">{posts.map((post) => (
        <li key={post.slug} className="min-w-0"><a href={`/blog/${post.slug}/`} className={`group block rounded-3xl ${FOCUS}`}>
          <img src={post.cover} alt={post.alt} width={1280} height={720} loading="lazy" decoding="async" className="aspect-video w-full rounded-3xl bg-card-muted object-cover" />
          <span className={`mt-3 inline-flex rounded-full px-3 py-1 text-xs font-bold ${CATEGORY_LOOK[post.category]}`}>{CATEGORY_NAME[post.category]}</span>
          <h3 className="mt-2 break-words text-lg font-extrabold leading-snug text-foreground group-hover:underline">{post.title}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{post.minutes} min read</p>
        </a></li>
      ))}</ul>
    </section>
  );
}

/** Asked for only when a visitor scrolls near it, and answered from Cloudflare's cache. Shows nothing while the blog is off. */
export function LatestPosts() {
  const place = useRef<HTMLDivElement>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  useEffect(() => {
    if (!place.current) return;
    const watch = new IntersectionObserver((seen) => {
      if (!seen.some((entry) => entry.isIntersecting)) return;
      watch.disconnect();
      void fetch('/blog/latest.json').then((res) => (res.ok ? res.json() : null)).then((data: unknown) => { const read = schema.safeParse(data); if (read.success) setPosts(read.data.posts); }).catch(() => undefined);
    }, { rootMargin: '1200px' });
    watch.observe(place.current);
    return () => watch.disconnect();
  }, []);
  return <div ref={place} className="min-h-px"><LatestPostsView posts={posts} /></div>;
}
