'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { clubError, moved, type ClubImage } from '../lib/club';
import { clubImageUrl, IMAGE_TYPES, uploadClubImage } from '../lib/club-media';
import { clubAdminCall } from './club-admin-shared';
import { useUnsaved } from './club-form';
import { Gate } from './gate';
import { Notice } from './admin-ui';

export function AdminClubPicture({ image, className, full = false }: { image: ClubImage | null | undefined; className?: string; full?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const path = full ? (image?.path ?? image?.thumb) : image?.thumb;
  useEffect(() => {
    let live = true;
    void clubImageUrl(path).then((found) => live && setUrl(found));
    return () => {
      live = false;
    };
  }, [path]);
  return url
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={url} alt={image?.alt ?? ''} draggable={false} className={cn('object-cover', className)} />
    : <span aria-hidden className={cn('block bg-gradient-to-br from-navy-900 to-navy-700', className)} />;
}

/** Pictures of a request, review or claim. Each opens on its own page, and one still waiting can be decided. */
export function PictureRow({ images, onChange }: { images: ClubImage[]; onChange: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const open = async (path: string | null) => {
    const url = await clubImageUrl(path);
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  };
  if (images.length === 0) return null;
  return (
    <>
      <ul className="flex flex-wrap gap-3">
        {images.map((image, i) => (
          <li key={image.id} className="w-28 space-y-1 text-xs">
            <button type="button" className="block size-28 overflow-hidden rounded-xl border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500" onClick={() => void open(image.path)} disabled={!image.path} aria-label={`Open picture ${i + 1} in a new tab`}><AdminClubPicture image={image} className="size-full" /></button>
            <PictureStatus image={image} />
            <Decide image={image} onProblem={setProblem} onChange={onChange} />
          </li>
        ))}
      </ul>
      {problem ? <Notice tone="warning">{problem}</Notice> : null}
    </>
  );
}

const STATUS: Record<string, string> = { clean: 'Shown', scanning: 'Being scanned', not_scanned: 'Not scanned', review: 'Needs a decision', rejected: 'Refused' };
function PictureStatus({ image }: { image: ClubImage }) {
  return <p className="font-semibold">{STATUS[image.status] ?? 'Waiting'}</p>;
}
function Decide({ image, onProblem, onChange }: { image: ClubImage; onProblem: (text: string | null) => void; onChange: () => void }) {
  const decide = async (decision: string) => {
    const res = await clubAdminCall('admin_club_image_decide', { p_image: image.id, p_decision: decision });
    onProblem(res.error ? clubError(res.error) : null);
    onChange();
  };
  if (image.status !== 'review' && image.status !== 'not_scanned') return null;
  return (
    <Gate rpc="admin_club_image_decide">
      <span className="flex flex-wrap">
        {image.status === 'review' ? (
          <><Button type="button" variant="ghost" className="px-2" onClick={() => void decide('approve')}>Approve</Button><Button type="button" variant="ghost" className="px-2" onClick={() => void decide('refuse')}>Refuse</Button></>
        ) : <Button type="button" variant="ghost" className="px-2" onClick={() => void decide('rescan')}>Scan now</Button>}
      </span>
    </Gate>
  );
}

/** Pictures of a product or shipment: add several, drag or use the arrows to order, choose the cover, describe, replace, delete. */
export function ImageManager({ kind, owner, images, onChange }: { kind: 'product' | 'batch'; owner: string; images: ClubImage[]; onChange: () => Promise<void> }) {
  const [list, setList] = useState(images);
  const [sending, setSending] = useState<{ name: string; percent: number }[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [dragged, setDragged] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const replacing = useRef<ClubImage | null>(null);
  const swap = useRef<HTMLInputElement>(null);
  useEffect(() => setList(images), [images]);
  const key = (all: ClubImage[]) => JSON.stringify(all.map((i) => [i.id, i.alt, i.cover]));
  const dirty = key(list) !== key(images);
  useUnsaved(dirty);

  const arrange = async (next: ClubImage[]) => clubAdminCall('admin_arrange_club_images', { p_kind: kind, p_owner: owner, p_images: next.map((i) => ({ id: i.id, alt: i.alt, cover: i.cover })) });
  const add = async (files: File[]) => {
    const wrong: string[] = [];
    setProblems([]);
    for (const [i, file] of files.entries()) {
      setSending([{ name: `Picture ${i + 1} of ${files.length}`, percent: 0 }]);
      const problem = await uploadClubImage(kind, owner, file, (percent) => setSending([{ name: `Picture ${i + 1} of ${files.length}`, percent }]));
      if (problem) wrong.push(`Picture ${i + 1}: ${problem}`);
    }
    setSending([]);
    setProblems(wrong);
    return wrong.length < files.length;
  };
  const save = async () => {
    setBusy(true);
    const res = await arrange(list);
    setBusy(false);
    if (res.error) setProblems([clubError(res.error)]);
    else await onChange();
  };
  const remove = async (image: ClubImage) => {
    const res = await clubAdminCall('club_image_remove', { p_image: image.id });
    if (res.error) setProblems([clubError(res.error)]);
    else await onChange();
  };
  /** The new picture is sent first, so a failed upload loses nothing. It then needs its place and words set again. */
  const replace = async (file: File) => {
    const old = replacing.current;
    replacing.current = null;
    if (old && (await add([file]))) await remove(old);
  };

  return (
    <div className="space-y-4">
      <Gate rpc="admin_arrange_club_images">
        <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-border p-4 text-center text-sm font-semibold transition hover:border-orange-500 focus-within:ring-2 focus-within:ring-orange-500"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            const files = [...event.dataTransfer.files];
            if (files.length) void add(files).then(onChange);
          }}>
          Add pictures: choose them or drop them here
          <span className="text-xs font-normal text-muted-foreground">JPEG, PNG or WebP. Each is scanned, drawn again at 1600 px and given a small version before members see it.</span>
          <input type="file" multiple accept={IMAGE_TYPES} className="sr-only" onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = '';
            if (files.length) void add(files).then(onChange);
          }} />
        </label>
        <input ref={swap} type="file" accept={IMAGE_TYPES} className="sr-only" tabIndex={-1} aria-label="Choose the new picture" onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void replace(file).then(onChange);
        }} />
      </Gate>
      {sending.map((s) => (
        <div key={s.name} className="space-y-1 text-sm"><p>{s.name}: {s.percent}%</p><div role="progressbar" aria-label={s.name} aria-valuenow={s.percent} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-border"><div className="h-full bg-orange-500" style={{ width: `${s.percent}%` }} /></div></div>
      ))}
      {problems.length ? <Notice tone="danger">{problems.join(' ')}</Notice> : null}
      <ol className="space-y-2">
        {list.map((image, i) => (
          <li key={image.id} draggable onDragStart={() => setDragged(i)} onDragEnd={() => setDragged(null)}
            onDragOver={(event) => { if (dragged !== null) event.preventDefault(); }}
            onDrop={(event) => { if (dragged === null) return; event.preventDefault(); setList(moved(list, dragged, i)); setDragged(null); }}
            className={cn('flex flex-wrap items-center gap-3 rounded-2xl border p-3 sm:flex-nowrap', dragged === i ? 'border-orange-500 opacity-60' : 'border-border')}>
            <div className="flex flex-col">
              <button type="button" className="flex size-11 items-center justify-center rounded-lg text-lg hover:bg-card-muted disabled:opacity-30" disabled={i === 0} onClick={() => setList(moved(list, i, i - 1))} aria-label={`Move picture ${i + 1} up`}><span aria-hidden>↑</span></button>
              <button type="button" className="flex size-11 items-center justify-center rounded-lg text-lg hover:bg-card-muted disabled:opacity-30" disabled={i === list.length - 1} onClick={() => setList(moved(list, i, i + 1))} aria-label={`Move picture ${i + 1} down`}><span aria-hidden>↓</span></button>
            </div>
            <AdminClubPicture image={image} className="size-20 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1 space-y-1">
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">What the picture shows (read out to people who cannot see it)
                <input className="min-h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm text-navy-900 dark:bg-navy-900 dark:text-surface" maxLength={200} value={image.alt} onChange={(event) => setList(list.map((x) => (x.id === image.id ? { ...x, alt: event.target.value } : x)))} />
              </label>
              <div className="flex flex-wrap items-center gap-x-4 text-xs"><PictureStatus image={image} /><Decide image={image} onProblem={(text) => setProblems(text ? [text] : [])} onChange={() => void onChange()} />
                <label className="flex min-h-11 items-center gap-2 text-sm"><input type="radio" name={`cover-${owner}`} className="size-5 accent-orange-500" checked={image.cover} onChange={() => setList(list.map((x) => ({ ...x, cover: x.id === image.id })))} />Cover</label>
                {!image.alt.trim() ? <span className="font-semibold">Needs a description</span> : null}
              </div>
            </div>
            <Gate rpc="admin_arrange_club_images">
              <div className="flex gap-1">
                <Button type="button" variant="ghost" onClick={() => { replacing.current = image; swap.current?.click(); }}>Replace</Button>
                <Button type="button" variant="ghost" onClick={() => { if (window.confirm(`Delete picture ${i + 1}?`)) void remove(image); }}>Delete</Button>
              </div>
            </Gate>
          </li>
        ))}
      </ol>
      {dirty ? <div className="flex flex-wrap gap-2"><Gate rpc="admin_arrange_club_images"><Button type="button" loading={busy} onClick={() => void save()}>Save order and descriptions</Button></Gate><Button type="button" variant="ghost" onClick={() => setList(images)}>Undo</Button></div> : null}
    </div>
  );
}
