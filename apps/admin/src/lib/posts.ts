/** Admin, Posts: what the server answers and the words staff read. */
import { z } from 'zod';
import { publicSite } from '@askalert/core';
import type { AskAlertSupabase } from '@askalert/db';
import { adminRpc } from './admin-rpc';

const category = z.string();
const status = z.enum(['draft', 'review', 'scheduled', 'published', 'archived', 'trashed']);
export type PostStatus = z.infer<typeof status>;
export const POST_STATUS: Record<PostStatus, { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' }> = {
  draft: { label: 'Draft', tone: 'neutral' }, review: { label: 'In review', tone: 'warning' }, scheduled: { label: 'Scheduled', tone: 'info' }, published: { label: 'Published', tone: 'success' }, archived: { label: 'Archived', tone: 'neutral' }, trashed: { label: 'In Trash', tone: 'neutral' },
};
/** The public address. The preview link opens there too. */
export const BLOG_SITE = `${publicSite(process.env.NEXT_PUBLIC_SITE_URL)}/blog/`;

export const deskSchema = z.object({
  on: z.boolean(), plug_on: z.boolean(), super: z.boolean(), writers_publish: z.boolean(), limits: z.object({ autosave_seconds: z.number(), preview_days: z.number(), revisions: z.number() }), counts: z.record(z.coerce.number()), trash_days: z.number(),
  categories: z.array(z.object({ slug: z.string(), name: z.string(), posts: z.number() })),
  rows: z.array(z.object({ id: z.string(), slug: z.string(), title: z.string(), category, byline: z.string(), status, featured: z.boolean(), pinned: z.boolean(), updated_at: z.string(), at: z.string().nullable(), can_delete: z.boolean(), trashed_at: z.string().nullable() })),
});
export type PostDesk = z.infer<typeof deskSchema>;
export const postSchema = z.object({
  id: z.string(), slug: z.string(), title: z.string(), excerpt: z.string(), body: z.string(), category, tags: z.array(z.string()), cover: z.string(), cover_alt: z.string(), share_image: z.string(), byline: z.string(), seo_title: z.string(), seo_description: z.string(), canonical: z.string(), noindex: z.boolean(),
  featured: z.boolean(), pinned: z.boolean(), status, publish_at: z.string().nullable(), published_at: z.string().nullable(), version: z.number(), can_edit: z.boolean(), problem: z.string().nullable(), revisions: z.array(z.object({ id: z.string(), title: z.string(), at: z.string(), by: z.string().nullable() })),
});
export type Post = z.infer<typeof postSchema>;
export const NEW_POST: Post = { id: '', slug: '', title: '', excerpt: '', body: '', category: 'news', tags: [], cover: '', cover_alt: '', share_image: '', byline: '', seo_title: '', seo_description: '', canonical: '', noindex: false, featured: false, pinned: false, status: 'draft', publish_at: null, published_at: null, version: 0, can_edit: true, problem: null, revisions: [] };
export const savedSchema = z.object({ id: z.string(), slug: z.string(), version: z.number(), status, problem: z.string().nullable() });
export const copySchema = z.object({ title: z.string(), excerpt: z.string(), body: z.string() });
export const linkSchema = z.object({ key: z.string().regex(/^[0-9a-f]{64}$/), expires_at: z.string() });
export const topSchema = z.array(z.object({ title: z.string(), slug: z.string(), views: z.number() }));

const PROBLEMS: Record<string, string> = {
  title_short: 'Write a title of at least 5 characters.', excerpt_short: 'Write a short summary of at least 20 characters.', body_short: 'Write at least 100 characters.', cover_needed: 'Add a cover picture.', cover_alt_needed: 'Say what the cover picture shows.', picture_alt_needed: 'Say what each picture shows.', byline_needed: 'Add the writer’s name.',
  word_not_allowed: 'The text has a word that our wording rules do not allow. Say it another way.', image_not_ours: 'Add pictures with the picture button.', link_invalid: 'One link is not allowed. Use a full https:// address, or a page such as /app/plan/.', text_long: 'One of the boxes has too much text.', slug_taken: 'Another post has this address. Change it.', category_invalid: 'Choose a category.',
  post_changed: 'Someone else changed this post. Copy your text, then open the post again.', post_locked: 'This post cannot be changed now. Ask for it to go back to draft.', post_unknown: 'This post is not here, or it is not yours.', step_not_possible: 'That is not possible now. Open the post again.', time_invalid: 'Choose a time at least 5 minutes from now.', note_required: 'Say why in at least 5 characters.',
  canonical_invalid: 'The canonical address must start with https://.', posts_invalid: 'Choose between 1 and 100 posts.', not_in_trash: 'Move the post to Trash first.', category_taken: 'There is a category with this name already.', category_name_invalid: 'Use 2 to 40 letters or numbers for the name.', category_in_use: 'This category has posts. Choose where they go.', category_needed: 'Plug Track stays: its posts hide while Plug is off.', too_many_categories: 'There is room for 20 categories.',
  too_many_drafts: 'That is a lot of new posts in an hour. Finish one first.', not_authorised: 'Your role cannot do this.', second_step_required: 'Your sign-in needs its second step again.',
};
export const postProblem = (code: string): string => PROBLEMS[code] ?? 'Something in the post is not right yet.';
export async function askPosts<T>(client: AskAlertSupabase | null, fn: string, args: Record<string, unknown>, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<{ data: T } | { problem: string }> {
  if (!client) return { problem: 'You are not signed in.' };
  const { data, error } = await adminRpc(client, fn, args);
  if (error) return { problem: PROBLEMS[Object.keys(PROBLEMS).find((code) => error.message.includes(code)) ?? ''] ?? 'It did not work. Check your connection and try again.' };
  const parsed = schema.safeParse(data);
  return parsed.success ? { data: parsed.data } : { problem: 'The answer could not be read. Refresh the page.' };
}

export const nameOf = (desk: Pick<PostDesk, 'categories'>, slug: string): string => desk.categories.find((c) => c.slug === slug)?.name ?? slug;
export const slugOf = (title: string): string => title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').slice(0, 70).replace(/^-+|-+$/g, '');
/** What the buttons under a post may do for this person. The server decides again. */
export function stepsFor(post: Pick<Post, 'status' | 'published_at'>, isSuper: boolean, writersPublish: boolean): string[] {
  const out = isSuper || writersPublish;
  if (post.status === 'draft') return [...(isSuper ? [] : ['submit']), ...(out ? ['publish', 'schedule'] : []), 'archive'];
  if (post.status === 'review') return [...(out ? ['publish', 'schedule'] : []), 'back', 'archive'];
  if (post.status === 'scheduled') return isSuper ? ['publish', 'schedule', 'back'] : [];
  if (post.status === 'published') return isSuper ? ['unpublish', 'archive'] : [];
  if (post.status === 'trashed') return [];
  return isSuper || !post.published_at ? ['restore'] : [];
}
