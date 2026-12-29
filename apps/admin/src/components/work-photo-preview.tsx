'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@askalert/ui';
import { mediaUrl, openOriginal } from '../lib/chat-photos';

const BUCKET = 'vendor-portfolio';
/** Kept in the audit log with the staff member's ID. A work photo is made for buyers to see, so nobody has to type a reason to check it. */
const REASON = 'Checking a work photo before buyers can see it';

/** A vendor's work photo at a size a person can check, and the full photo with one click. */
export function WorkPhotoPreview({ id, thumb }: { id: string; thumb: string | null }) {
  const [small, setSmall] = useState<string | null>(null);
  const [full, setFull] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  const loadFull = useCallback(async () => {
    const found = await openOriginal(id, REASON);
    if ('url' in found) {
      setFull(found.url);
      setProblem(null);
      return found.url;
    }
    setProblem(found.problem);
    return null;
  }, [id]);

  useEffect(() => {
    let live = true;
    void (async () => {
      const url = thumb ? await mediaUrl(thumb, BUCKET) : null;
      if (!live) return;
      if (url) setSmall(url);
      else await loadFull();
    })();
    return () => {
      live = false;
    };
  }, [thumb, loadFull]);

  const open = async () => {
    setOpening(true);
    // A link works for five minutes, so a new one is made each time.
    const url = await loadFull();
    setOpening(false);
    if (url) dialog.current?.showModal();
  };
  const shown = small ?? full;

  return (
    <div className="w-full space-y-2 sm:w-72">
      <button type="button" onClick={() => void open()} aria-label="Open the full photo" aria-busy={opening}
        className="block w-full overflow-hidden rounded-xl border border-border bg-card-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
        {shown ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={shown} alt="Work photo waiting for a check" className="h-60 w-full object-contain" onError={() => { if (small) { setSmall(null); void loadFull(); } else setProblem('The photo could not be shown.'); }} />
        ) : (
          <span className={`flex h-60 items-center justify-center px-4 text-center text-sm font-semibold text-muted-foreground${problem ? '' : ' motion-safe:animate-pulse'}`}>{problem ? 'No preview' : 'Loading the photo'}</span>
        )}
      </button>
      {problem ? <p role="alert" className="text-xs font-semibold text-danger">{problem}</p> : null}
      <Button type="button" variant="secondary" className="min-h-11 w-full" loading={opening} onClick={() => void open()}>View full photo</Button>
      <dialog ref={dialog} aria-label="Full work photo" className="m-auto max-h-[95dvh] w-[min(95vw,75rem)] rounded-2xl bg-navy-950 p-3 text-surface backdrop:bg-navy-950/80">
        <form method="dialog" className="mb-2 flex justify-end"><Button type="submit" variant="secondary" className="min-h-11">Close</Button></form>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {full ? <img src={full} alt="Work photo, full size" className="mx-auto max-h-[80dvh] w-full object-contain" /> : null}
      </dialog>
    </div>
  );
}
