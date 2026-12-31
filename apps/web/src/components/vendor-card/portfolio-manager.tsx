'use client';

import { countOf } from '@askalert/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { addWorkPhoto, loadMyPhotos, removeWorkPhoto, saveWorkPhotos, type OwnPhoto, type OwnPhotos } from '../../lib/app/vendor-cards';
import { PHOTO_TYPES } from '../../lib/chat/chat-flow';
import { WorkPicture, photoAlt } from './work-photos';

const REASONS: Record<string, string> = {
  contact_details: 'Not accepted: it shows contact details.',
  not_clear: 'Not accepted: it is not clear enough.',
  chat_rules: 'Not accepted: it breaks our rules.',
  unsafe_file: 'Not accepted: the file did not pass the safety check.',
  too_large: 'Not accepted: the photo is too large.',
};
export const photoState = (p: Pick<OwnPhoto, 'status' | 'reason' | 'hidden'>): string =>
  p.status === 'rejected' ? (REASONS[p.reason ?? ''] ?? 'Not accepted.') : p.status !== 'clean' ? 'Being checked. Buyers cannot see it yet.' : p.hidden ? 'Hidden from buyers.' : 'Buyers can see it.';

/** Moves one photo up or down by one place. */
export function movePhoto(list: readonly OwnPhoto[], index: number, step: -1 | 1): OwnPhoto[] {
  const to = index + step;
  if (to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

const field = 'mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

/** The vendor's work photos: add several, write what each shows, order them, choose the cover, hide or delete. */
export function PortfolioManager({ categoryName }: { categoryName: (slug: string) => string }) {
  const [saved, setSaved] = useState<OwnPhotos | null>(null);
  const [list, setList] = useState<OwnPhoto[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ bad: boolean; text: string } | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const res = await loadMyPhotos();
    if (!res.ok) return setMessage({ bad: true, text: res.error });
    setSaved(res.data);
    setList(res.data.images);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (!saved) return message ? <p role="alert" className="text-sm font-semibold text-danger">{message.text}</p> : <div aria-busy="true" aria-label="Loading your work photos" className="h-32 rounded-2xl bg-card-muted motion-safe:animate-pulse" />;
  // Before approval there is nothing to add to.
  if (!saved.approved) return null;

  const dirty = JSON.stringify(list) !== JSON.stringify(saved.images);
  const used = list.filter((p) => p.status !== 'rejected').length;
  const change = (id: string, part: Partial<OwnPhoto>) => setList((now) => now.map((p) => (p.id === id ? { ...p, ...part } : part.cover ? { ...p, cover: false } : p)));

  const add = async (files: File[]) => {
    const taken = files.slice(0, Math.max(0, saved.max - used));
    let first: string | null = files.length > taken.length ? `You can have up to ${countOf(saved.max, 'photo')}, so some were left out.` : null;
    for (const [i, file] of taken.entries()) {
      setBusy(`Sending photo ${i + 1} of ${taken.length}`);
      first = (await addWorkPhoto(file)) ?? first;
    }
    setBusy(null);
    setMessage(first ? { bad: true, text: first } : { bad: false, text: 'Sent. We check each photo before buyers see it.' });
    await load();
  };
  const save = async () => {
    setBusy('Saving');
    const res = await saveWorkPhotos(list);
    setBusy(null);
    setMessage(res.ok ? { bad: false, text: 'Saved.' } : { bad: true, text: res.error });
    if (res.ok) await load();
  };
  const remove = async (id: string) => {
    if (!window.confirm('Delete this photo? This cannot be undone.')) return;
    const res = await removeWorkPhoto(id);
    if (!res.ok) return setMessage({ bad: true, text: res.error });
    setSaved({ ...saved, images: saved.images.filter((p) => p.id !== id) });
    setList((now) => now.filter((p) => p.id !== id));
  };

  return (
    <section aria-labelledby="portfolio-title" className="space-y-4 rounded-[1.75rem] border border-border/60 bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="portfolio-title" className="text-lg font-extrabold text-foreground">Work photos</h2>
          <p className="mt-1 text-sm text-muted-foreground">Show jobs you have done. Buyers look at these before they choose. {used} of {saved.max} used.</p>
        </div>
        <Button type="button" disabled={busy !== null || used >= saved.max} onClick={() => picker.current?.click()}>Add photos</Button>
        <input ref={picker} type="file" multiple accept={PHOTO_TYPES.join(',')} className="sr-only" tabIndex={-1} aria-label="Choose work photos" onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) void add(files);
        }} />
      </div>
      <p className="text-xs text-muted-foreground">Use only photos of your own work. Leave out faces, phone numbers and house numbers. Location data is taken out.</p>
      {busy ? <p role="status" className="text-sm font-semibold text-foreground">{busy}…</p> : null}
      {message ? <p role={message.bad ? 'alert' : 'status'} className={cn('text-sm font-semibold', message.bad ? 'text-danger' : 'text-foreground')}>{message.text}</p> : null}
      {list.length === 0 ? <p className="rounded-2xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">No work photos yet. Three good ones are a strong start.</p> : null}
      <ol className="space-y-3">
        {list.map((p, i) => (
          <li key={p.id} className="flex flex-col gap-3 rounded-2xl border border-border/60 p-3 sm:flex-row">
            <WorkPicture path={p.thumb} alt={photoAlt(p, i + 1)} className="aspect-square w-full shrink-0 rounded-xl sm:size-32" />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-xs font-semibold text-muted-foreground">{p.cover ? 'Cover photo. ' : ''}{photoState(p)}</p>
              {p.status !== 'rejected' ? (
                <>
                  <label className="block text-sm font-semibold text-foreground">What it shows<input className={field} maxLength={120} value={p.caption} onChange={(e) => change(p.id, { caption: e.target.value })} placeholder="New kitchen sink in Lekki Phase 1" /></label>
                  <label className="block text-sm font-semibold text-foreground">Description, shown when a buyer opens the photo<input className={field} maxLength={120} value={p.alt} onChange={(e) => change(p.id, { alt: e.target.value })} /></label>
                  <label className="block text-sm font-semibold text-foreground">Category
                    <select className={field} value={p.category ?? ''} onChange={(e) => change(p.id, { category: e.target.value || null })}>
                      <option value="">No category</option>
                      {saved.categories.map((slug) => <option key={slug} value={slug}>{categoryName(slug)}</option>)}
                    </select>
                  </label>
                </>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="ghost" disabled={i === 0} aria-label={`Move photo ${i + 1} up`} onClick={() => setList(movePhoto(list, i, -1))}>Up</Button>
                <Button type="button" variant="ghost" disabled={i === list.length - 1} aria-label={`Move photo ${i + 1} down`} onClick={() => setList(movePhoto(list, i, 1))}>Down</Button>
                {!p.cover && p.status !== 'rejected' ? <Button type="button" variant="ghost" onClick={() => change(p.id, { cover: true })}>Make cover</Button> : null}
                {p.status !== 'rejected' ? <Button type="button" variant="ghost" onClick={() => change(p.id, { hidden: !p.hidden })}>{p.hidden ? 'Show' : 'Hide'}</Button> : null}
                <Button type="button" variant="ghost" onClick={() => void remove(p.id)}>Delete</Button>
              </div>
            </div>
          </li>
        ))}
      </ol>
      {dirty ? (
        <div className="sticky bottom-20 flex gap-2 rounded-2xl border border-orange-500/50 bg-card p-3 shadow-lg lg:bottom-4">
          <Button type="button" className="flex-1" loading={busy === 'Saving'} onClick={() => void save()}>Save changes</Button>
          <Button type="button" variant="ghost" onClick={() => setList(saved.images)}>Undo</Button>
        </div>
      ) : null}
    </section>
  );
}
