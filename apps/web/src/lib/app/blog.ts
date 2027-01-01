/** "From AskAlert" in the apps. The first answer is kept for the visit, so opening a screen again asks nothing. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { authClient } from '../auth/supabase-auth';

const card = z.object({ slug: z.string(), title: z.string(), excerpt: z.string(), category: z.string(), category_name: z.string().optional(), cover: z.string(), cover_alt: z.string(), minutes: z.number(), published_at: z.string().nullable() });
export type BlogCard = z.infer<typeof card>;
const mine = z.object({ on: z.boolean(), posts: z.array(card.extend({ new: z.boolean() })), unread: z.boolean(), plug: card.nullable() });
export type MyBlog = z.infer<typeof mine>;
const full = card.extend({ body: z.string(), byline: z.string(), related: z.array(card) });
export type BlogPost = z.infer<typeof full>;
const kinds = z.array(z.object({ slug: z.string(), name: z.string() }));
export type BlogKind = z.infer<typeof kinds>[number];
const list = z.object({ on: z.boolean(), posts: z.array(card), total: z.number(), categories: kinds });
export type PostList = { on: boolean; posts: BlogCard[]; more: boolean; total: number; categories: BlogKind[] };

const FRESH_MS = 15 * 60 * 1000;
const NONE: MyBlog = { on: false, posts: [], unread: false, plug: null };
let kept: { at: number; data: Promise<MyBlog> } | null = null;

const remote = () => authClient() as unknown as SupabaseClient | null;
async function ask<T>(fn: string, args: Record<string, unknown>, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<T | null> {
  const reply = await remote()?.rpc(fn, args).then((r) => r, () => null);
  const parsed = schema.safeParse(reply?.data);
  return parsed.success ? parsed.data : null;
}

export const blogHome = (mode: 'buyer' | 'vendor', slug?: string): string => `/${mode === 'vendor' ? 'vendor' : 'app'}/blog/${slug ? `?post=${encodeURIComponent(slug)}` : ''}`;

export function loadMyBlog(): Promise<MyBlog> {
  if (!kept || Date.now() - kept.at > FRESH_MS) kept = { at: Date.now(), data: ask('my_blog', {}, mine).then((data) => { if (!data) kept = null; return data ?? NONE; }) };
  return kept.data;
}

/** The posts page was opened: the dot goes, here and on the person's other devices. */
export async function blogOpened(): Promise<void> {
  const now = await loadMyBlog();
  if (!now.unread) return;
  kept = { at: Date.now(), data: Promise.resolve({ ...now, unread: false, posts: now.posts.map((post) => ({ ...post, new: false })) }) };
  await remote()?.rpc('my_blog_seen').then(() => undefined, () => undefined);
}

/** Up to 12 posts, and whether there are more. */
export async function loadPosts(page: number, category: string | null = null, query = ''): Promise<PostList | null> {
  const found = await ask('blog_list', { p_category: category, p_page: page, p_query: query.trim() || null }, list);
  return found && { ...found, posts: found.posts.slice(0, 12), more: found.posts.length > 12 };
}

export async function loadPost(slug: string): Promise<BlogPost | 'missing' | null> {
  const found = await ask('blog_post', { p_slug: slug }, full.nullable().transform((post) => post ?? ('missing' as const)));
  if (found && found !== 'missing') void remote()?.rpc('blog_view', { p_slug: slug }).then(() => undefined, () => undefined);
  return found;
}
