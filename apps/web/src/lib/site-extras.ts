'use client';

/**
 * What the public site shows beyond its own pages: the blog and Ivy Club Import and Export. Those pages are made by Cloudflare
 * functions, each behind a switch a super admin turns on; the two small files below say what is on and hold a few items for the
 * homepage. Read once per visit and shared by the menu, the footer and the homepage sections. While a file cannot be read,
 * that item counts as off: no link is shown that could lead nowhere.
 */
import { useEffect, useState } from 'react';
import { z } from 'zod';

const path = z.string().regex(/^\/(?!\/)/);
export const homeClubSchema = z.object({
  import: z.object({ page: z.boolean(), items: z.array(z.object({ href: path, name: z.string(), picture: path.nullable(), price: z.string(), line: z.string(), percent: z.number(), closes: z.string() })) }),
  export: z.object({ page: z.boolean(), open: z.boolean(), items: z.array(z.object({ href: path, name: z.string(), picture: path.nullable() })) }),
});
export type HomeClub = z.infer<typeof homeClubSchema>;

const postSchema = z.object({ slug: z.string().regex(/^[a-z0-9-]+$/), title: z.string(), category: z.enum(['news', 'tips', 'vendor_stories', 'plug']), minutes: z.number(), cover: z.string().url(), alt: z.string() });
export type Post = z.infer<typeof postSchema>;
// An older blog function sends no `on`: then the blog counts as on when it has posts.
const latestSchema = z.object({ on: z.boolean().optional(), posts: z.array(postSchema) });

export type SiteExtras = { blog: boolean; posts: Post[]; club: HomeClub | null };
const OFF: SiteExtras = { blog: false, posts: [], club: null };

const read = <T,>(url: string, schema: z.ZodType<T>): Promise<T | null> =>
  fetch(url)
    .then((res) => (res.ok ? res.json() : null))
    .then((raw: unknown) => {
      const parsed = schema.safeParse(raw);
      return parsed.success ? parsed.data : null;
    })
    .catch(() => null);

let once: Promise<SiteExtras> | null = null;
function loadExtras(): Promise<SiteExtras> {
  once ??= Promise.all([read('/blog/latest.json', latestSchema), read('/export/home.json', homeClubSchema)]).then(([latest, club]) => ({
    blog: latest ? (latest.on ?? latest.posts.length > 0) : false,
    posts: latest?.posts ?? [],
    club,
  }));
  return once;
}

/** Off until the files are read, then what they say. */
export function useSiteExtras(): SiteExtras {
  const [extras, setExtras] = useState<SiteExtras>(OFF);
  useEffect(() => {
    let live = true;
    void loadExtras().then((value) => {
      if (live) setExtras(value);
    });
    return () => {
      live = false;
    };
  }, []);
  return extras;
}

/** The menu links these switches add, in menu order. */
export function extraLinks(extras: SiteExtras): Array<{ href: string; label: string }> {
  const links: Array<{ href: string; label: string }> = [];
  if (extras.club?.import.page) links.push({ href: '/import/', label: 'Import' });
  if (extras.club?.export.page) links.push({ href: '/export/', label: 'Export' });
  if (extras.blog) links.push({ href: '/blog/', label: 'Blog' });
  return links;
}
