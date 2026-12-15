'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@askalert/ui';
import { useAdminAuth } from '../lib/admin-auth';
import { fetchMyStaffAvatar, removeMyStaffAvatar, saveMyStaffAvatar, squarePhoto } from '../lib/staff-avatar';
import { adminBrowserClient } from '../lib/supabase-browser';

/** Your photo, shown beside your replies to buyers and vendors. Staff photos need no review. */
export function StaffPhotoPanel() {
  const { user } = useAdminAuth();
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const db = adminBrowserClient();
    if (!db) return;
    void fetchMyStaffAvatar(db).then(setPhoto);
  }, []);

  const db = adminBrowserClient();
  if (!db || !user) return null;

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    const square = await squarePhoto(file);
    if (!square) {
      setProblem('Use a JPEG, PNG or WebP picture.');
    } else if (square.size > 500_000) {
      setProblem('That picture is too large. Try a smaller one.');
    } else {
      const url = await saveMyStaffAvatar(db, user.id, square);
      if (url) setPhoto(url);
      else setProblem('The photo could not be saved. Please try again.');
    }
    setBusy(false);
    if (input.current) input.current.value = '';
  };

  return (
    <section aria-labelledby="staff-photo-title" className="rounded-[1.5rem] border border-border/60 bg-card p-5">
      <h2 id="staff-photo-title" className="text-lg font-extrabold">
        Your photo
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">Buyers and vendors see it beside your replies in Dispute/Support.</p>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt="Your photo" className="size-20 rounded-full border border-border object-cover" />
        ) : (
          <span aria-hidden className="flex size-20 items-center justify-center rounded-full bg-navy-950 text-2xl font-extrabold text-orange-400">
            A
          </span>
        )}
        <div className="flex flex-wrap gap-2">
          <input ref={input} id="staff-photo-file" type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
          <Button type="button" className="min-h-11" loading={busy} onClick={() => input.current?.click()}>
            {photo ? 'Change photo' : 'Add photo'}
          </Button>
          {photo ? (
            <Button
              type="button"
              variant="secondary"
              className="min-h-11"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void removeMyStaffAvatar(db).then((ok) => {
                  if (ok) setPhoto(null);
                  else setProblem('The photo could not be removed.');
                  setBusy(false);
                });
              }}
            >
              Remove
            </Button>
          ) : null}
        </div>
      </div>
      {problem ? (
        <p role="alert" className="mt-3 text-sm font-semibold text-danger">
          {problem}
        </p>
      ) : null}
    </section>
  );
}
