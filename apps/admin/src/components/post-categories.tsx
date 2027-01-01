'use client';

/** Posts, Categories: add, rename, put in order and delete. Deleting one that has posts asks where they go. */
import { Button, Input, Select } from '@askalert/ui';
import { useState } from 'react';
import { z } from 'zod';
import { askPosts, type PostDesk } from '../lib/posts';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ConfirmDialog, Notice, Panel } from './admin-ui';

type Category = PostDesk['categories'][number];

export function PostCategories({ categories, onChanged }: { categories: Category[]; onChanged: () => void }) {
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ slug: string; name: string } | null>(null);
  const [going, setGoing] = useState<Category | null>(null);
  const [to, setTo] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (args: Record<string, unknown>) => {
    setBusy(true);
    const reply = await askPosts(adminBrowserClient(), 'admin_blog_category', args, z.unknown());
    setBusy(false);
    setSaid('problem' in reply ? reply.problem : null);
    if ('problem' in reply) return false;
    onChanged();
    return true;
  };
  const move = (at: number, by: 1 | -1) => {
    const order = categories.map((c) => c.slug);
    [order[at], order[at + by]] = [order[at + by]!, order[at]!];
    void run({ p_action: 'order', p_order: order });
  };
  return (
    <Panel title="Categories" description="The tabs on the public blog and in the apps, in this order. A tab shows once it has a published post.">
      <div className="space-y-4">
        {said ? <Notice tone="danger">{said}</Notice> : null}
        <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60">
          {categories.map((c, i) => (
            <li key={c.slug} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
              {editing?.slug === c.slug ? (
                <form className="flex min-w-0 flex-1 basis-60 flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void run({ p_action: 'rename', p_slug: c.slug, p_name: editing.name }).then((ok) => { if (ok) setEditing(null); }); }}>
                  <div className="min-w-0 flex-1"><Input label="Name" value={editing.name} maxLength={40} autoFocus onChange={(event) => setEditing({ slug: c.slug, name: event.target.value })} /></div>
                  <Button type="submit" disabled={busy || editing.name.trim().length < 2}>Save</Button><Button type="button" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                </form>
              ) : (
                <>
                  <span className="min-w-0 flex-1 basis-40"><b className="block break-words text-sm text-foreground">{c.name}</b><span className="block text-xs text-muted-foreground">{c.posts === 1 ? '1 post' : `${c.posts} posts`}</span></span>
                  <span className="flex flex-wrap gap-1">
                    <Button variant="ghost" aria-label={`Move ${c.name} up`} disabled={busy || i === 0} onClick={() => move(i, -1)}>↑</Button>
                    <Button variant="ghost" aria-label={`Move ${c.name} down`} disabled={busy || i === categories.length - 1} onClick={() => move(i, 1)}>↓</Button>
                    <Button variant="ghost" onClick={() => setEditing({ slug: c.slug, name: c.name })}>Rename</Button>
                    {c.slug === 'plug' ? null : <Button variant="ghost" onClick={() => { setTo(''); setGoing(c); }}>Delete</Button>}
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void run({ p_action: 'add', p_name: name }).then((ok) => { if (ok) setName(''); }); }}>
          <div className="min-w-0 flex-1 basis-60"><Input label="New category" value={name} maxLength={40} onChange={(event) => setName(event.target.value)} /></div>
          <Button type="submit" variant="secondary" disabled={busy || name.trim().length < 2}>Add</Button>
        </form>
      </div>
      <ConfirmDialog open={going !== null} title={`Delete “${going?.name ?? ''}”?`} description={going?.posts ? 'Its posts stay on the blog in the category you choose.' : 'It has no posts.'} confirmLabel="Delete the category" danger disabled={busy || (Boolean(going?.posts) && !to)} onCancel={() => setGoing(null)} onConfirm={() => { const slug = going?.slug; setGoing(null); void run({ p_action: 'delete', p_slug: slug, p_to: to || null }); }}>
        {going?.posts ? <Select label="Move its posts to" value={to} options={[{ value: '', label: 'Choose a category' }, ...categories.filter((c) => c.slug !== going.slug).map((c) => ({ value: c.slug, label: c.name }))]} onChange={(event) => setTo(event.target.value)} /> : null}
      </ConfirmDialog>
    </Panel>
  );
}
