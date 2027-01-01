'use client';

import { Button } from '@askalert/ui';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useAdminAuth } from '../lib/admin-auth';
import { photoProblem, removeMyStaffAvatar, saveMyStaffAvatar, squarePhoto } from '../lib/staff-avatar';
import { cropSquare } from '../lib/staff-profile';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ConfirmDialog, Notice, Panel } from './admin-ui';
import { StaffAvatar, useStaffFaces } from './staff-avatar';

const BOX = 240;

/** Drag the picture, or zoom, until the face sits in the circle. */
function Cropper({ picture, onSave, onCancel, busy }: { picture: { bitmap: ImageBitmap; url: string }; onSave: (zoom: number, x: number, y: number) => void; onCancel: () => void; busy: boolean }) {
  const [zoom, setZoom] = useState(1);
  const [at, setAt] = useState({ x: 0, y: 0 });
  const from = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const { width, height } = picture.bitmap;
  const { left, top, side } = cropSquare(width, height, zoom, at.x, at.y);
  const scale = BOX / side;
  const clamp = (v: number) => Math.min(1, Math.max(-1, v));
  const move = (event: PointerEvent) => {
    const start = from.current;
    if (!start) return;
    const room = { x: (width - side) * scale, y: (height - side) * scale };
    setAt({ x: room.x ? clamp(start.x - ((event.clientX - start.px) * 2) / room.x) : 0, y: room.y ? clamp(start.y - ((event.clientY - start.py) * 2) / room.y) : 0 });
  };
  const nudge = (x: number, y: number) => setAt((old) => ({ x: clamp(old.x + x), y: clamp(old.y + y) }));
  return (
    <ConfirmDialog open title="Place your photo" description="Drag the picture, or use the arrow keys." confirmLabel="Save photo" busy={busy} onConfirm={() => onSave(zoom, at.x, at.y)} onCancel={onCancel}>
      <div className="space-y-4">
        <div tabIndex={0} role="group" aria-label="Your picture. Arrow keys move it." className="relative mx-auto cursor-grab touch-none overflow-hidden rounded-full border border-border bg-card-muted outline-none focus-visible:ring-2 focus-visible:ring-orange-500 active:cursor-grabbing" style={{ width: BOX, height: BOX }}
          onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); from.current = { px: event.clientX, py: event.clientY, ...at }; }} onPointerMove={move} onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }}
          onKeyDown={(event) => { const step = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] }[event.key]; if (step) { event.preventDefault(); nudge(step[0]!, step[1]!); } }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a picture from this device */}
          <img src={picture.url} alt="" draggable={false} className="pointer-events-none absolute max-w-none" style={{ width: width * scale, height: height * scale, left: -left * scale, top: -top * scale }} />
        </div>
        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">Zoom<input type="range" min={100} max={300} value={zoom * 100} className="min-h-11 w-full accent-orange-500" onChange={(event) => setZoom(Number(event.target.value) / 100)} /></label>
      </div>
    </ConfirmDialog>
  );
}

/** Your photo, shown beside your replies to buyers and vendors and in the admin app. Staff photos need no review. */
export function StaffPhotoPanel() {
  const { user } = useAdminAuth();
  const { find, reload } = useStaffFaces();
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  const [picture, setPicture] = useState<{ bitmap: ImageBitmap; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const db = adminBrowserClient();
  const me = find(user?.id);
  const shown = photo === undefined ? me?.photo ?? null : photo;
  useEffect(() => () => { if (picture) URL.revokeObjectURL(picture.url); }, [picture]);
  if (!db || !user) return null;

  const pick = async (file: File | undefined) => {
    if (input.current) input.current.value = '';
    if (!file) return;
    const wrong = photoProblem(file);
    const bitmap = wrong ? null : await createImageBitmap(file).catch(() => null);
    setProblem(wrong ?? (bitmap ? null : 'That picture could not be opened. Try another.'));
    if (bitmap) setPicture({ bitmap, url: URL.createObjectURL(file) });
  };
  const save = async (zoom: number, x: number, y: number) => {
    if (!picture) return;
    setBusy(true);
    const square = await squarePhoto(picture.bitmap, zoom, x, y);
    const url = square ? await saveMyStaffAvatar(db, user.id, square) : null;
    setBusy(false);
    setPicture(null);
    if (!url) return setProblem(square ? 'The photo could not be saved. Please try again.' : 'This browser cannot prepare the photo. Try Chrome or Edge.');
    setPhoto(url);
    reload();
  };
  return (
    <Panel title="Your photo" description="Buyers and vendors see it beside your replies in Dispute/Support, and staff see it in Admin.">
      <div className="flex flex-wrap items-center gap-4">
        <StaffAvatar name={me?.name || user.email || 'Staff'} seed={user.id} photo={shown} size="xl" />
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <input ref={input} id="staff-photo-file" type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-hidden onChange={(event) => void pick(event.target.files?.[0])} />
            <Button type="button" onClick={() => input.current?.click()}>{shown ? 'Change photo' : 'Add photo'}</Button>
            {shown ? <Button type="button" variant="secondary" disabled={busy} onClick={() => { setBusy(true); void removeMyStaffAvatar(db).then((ok) => { setBusy(false); if (ok) { setPhoto(null); reload(); } else setProblem('The photo could not be removed.'); }); }}>Remove</Button> : null}
          </div>
          <p className="text-xs text-muted-foreground">JPEG, PNG or WebP, up to 5 MB.</p>
        </div>
      </div>
      {problem ? <div className="mt-3"><Notice tone="danger">{problem}</Notice></div> : null}
      {picture ? <Cropper picture={picture} busy={busy} onCancel={() => setPicture(null)} onSave={(zoom, x, y) => void save(zoom, x, y)} /> : null}
    </Panel>
  );
}
