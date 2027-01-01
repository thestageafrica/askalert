'use client';

/**
 * The newest blog posts on the homepage (up to three, featured first), from /blog/latest.json, made by the blog's Cloudflare
 * function and cached there. Nothing shows while the blog is off or has no posts. On wide screens the first post is large.
 */
import { cn } from '@askalert/ui';
import { CATEGORY_LOOK, CATEGORY_NAME } from '../../lib/blog/pages';
import { useSiteExtras, type Post } from '../../lib/site-extras';
import { ArrowRightIcon, ClockIcon } from '../site/icons';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background';

function Card({ post, big }: { post: Post; big: boolean }) {
  return (
    // The blog is made by a Cloudflare function, not by this app, so these are plain links.
    <a href={`/blog/${post.slug}/`} className={cn('group flex h-full flex-col overflow-hidden rounded-[1.75rem] border border-border/70 bg-card shadow-sm transition hover:-translate-y-1 hover:shadow-[0_24px_50px_-24px_var(--glow-orange-strong)]', FOCUS)}>
      <span className={cn('relative block overflow-hidden', big && 'lg:min-h-80 lg:flex-1')}>
        <img src={post.cover} alt={post.alt} width={1280} height={720} loading="lazy" decoding="async" className={cn('w-full bg-card-muted object-cover transition duration-500 group-hover:scale-[1.03]', big ? 'aspect-video lg:absolute lg:inset-0 lg:aspect-auto lg:h-full' : 'aspect-video')} />
      </span>
      <span className={cn('flex flex-1 flex-col p-5 sm:p-6', big && 'lg:flex-none')}>
        <span className={`inline-flex w-fit rounded-full px-3 py-1 text-xs font-bold ${CATEGORY_LOOK[post.category]}`}>{CATEGORY_NAME[post.category]}</span>
        <h3 className={cn('mt-3 break-words font-extrabold leading-snug tracking-tight text-foreground group-hover:underline group-hover:decoration-orange-500 group-hover:underline-offset-4', big ? 'text-xl sm:text-2xl' : 'text-lg')}>{post.title}</h3>
        <span className="mt-auto flex items-center gap-1.5 pt-4 text-sm text-muted-foreground">
          <ClockIcon size={16} aria-hidden /> {post.minutes} min read
        </span>
      </span>
    </a>
  );
}

export function LatestPostsView({ posts }: { posts: Post[] }) {
  if (posts.length === 0) return null;
  const [first, ...rest] = posts;
  return (
    <section aria-labelledby="latest-posts" className="bg-background py-20 sm:py-28">
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-orange-text">Blog</p>
            <h2 id="latest-posts" className="mt-3 text-balance text-3xl font-extrabold tracking-tight text-foreground sm:text-[2.6rem] sm:leading-[1.1]">Latest from AskAlert</h2>
          </div>
          <a href="/blog/" className={cn('inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border px-5 text-sm font-bold text-foreground transition hover:border-orange-500', FOCUS)}>
            All posts <ArrowRightIcon size={16} />
          </a>
        </div>
        <ul className={cn('mt-10 grid gap-5', rest.length ? 'sm:grid-cols-2 lg:grid-cols-3 lg:grid-rows-2' : 'max-w-3xl')}>
          {first ? <li className={cn('min-w-0', rest.length ? 'sm:col-span-2 lg:row-span-2' : '')}><Card post={first} big /></li> : null}
          {rest.map((post) => (
            <li key={post.slug} className="min-w-0"><Card post={post} big={false} /></li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** Shows nothing until the blog's file is read, and nothing while the blog is off. */
export function LatestPosts() {
  const { posts } = useSiteExtras();
  return <LatestPostsView posts={posts} />;
}
