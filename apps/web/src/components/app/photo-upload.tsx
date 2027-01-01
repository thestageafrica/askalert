'use client';

/**
 * PhotoUpload — profile photo picker with client-side crop, WebP re-encode,
 * EXIF strip, and signed-URL upload (Prompt 109).
 *
 * No PII is logged. File names are never stored or transmitted.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@askalert/ui';
import {
  avatarRejectionReason,
  completeAvatarUpload,
  formatUploadCountdown,
  getAvatarStatus,
  getAvatarUploadQuota,
  requestAvatarUpload,
  uploadAvatarToSignedUrl,
  type AvatarStatus,
} from '../../lib/app/avatar-remote';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { appLimit, useAppLimit } from '../../lib/app/app-limits';
import { MenuIcon } from './menu-parts';

const OUTPUT_SIZE = 512;       // square output px
const POLL_MS = 2500;
const MAX_POLLS = 24;          // ~60 s before giving up

type UploadPhase =
  | 'idle'
  | 'picking'
  | 'encoding'
  | 'uploading'
  | 'waiting'
  | 'approved'
  | 'needs_review'
  | 'rejected'
  | 'error';

export interface PhotoUploadProps {
  mode: 'buyer' | 'vendor';
  currentUrl?: string | null;
  onApproved?: (url: string) => void;
  className?: string;
  /** 'badge': a small photo with a camera badge, and `children` beside it. */
  look?: 'stacked' | 'badge';
  children?: ReactNode;
}

/** Crop an image file to a square and re-encode as WebP at OUTPUT_SIZE px.
 *  Strips EXIF by drawing to canvas (canvas never preserves EXIF). */
async function encodeSquareWebP(file: File): Promise<Blob | null> {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const size = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - size) / 2;
      const sy = (img.naturalHeight - size) / 2;
      const canvas = document.createElement('canvas');
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.drawImage(img, sx, sy, size, size, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      canvas.toBlob(
        (blob) => resolve(blob),
        'image/webp',
        0.88,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

export function PhotoUpload({ mode, currentUrl, onApproved, className, look = 'stacked', children }: PhotoUploadProps) {
  const maxKb = useAppLimit('profile_photo_kb');
  const fileRef = useRef<HTMLInputElement>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [phase, setPhase] = useState<UploadPhase>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [avatarId, setAvatarId] = useState<string | null>(null);
  const [pollCount, setPollCount] = useState(0);
  const [nextAllowedAt, setNextAllowedAt] = useState<string | null>(null);
  const [countdownLabel, setCountdownLabel] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (pollRef.current) clearTimeout(pollRef.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const quota = await getAvatarUploadQuota(mode);
      if (cancelled || !quota.ok) return;
      if (quota.quota.next_allowed_at) {
        setNextAllowedAt(quota.quota.next_allowed_at);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode]);

  useEffect(() => {
    if (!nextAllowedAt) {
      setCountdownLabel(null);
      return;
    }
    const tick = () => {
      const remainingMs = Date.parse(nextAllowedAt) - Date.now();
      if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
        setCountdownLabel(null);
        setNextAllowedAt(null);
        setNotice(null);
        setPhase('idle');
        return;
      }
      setCountdownLabel(formatUploadCountdown(nextAllowedAt));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [nextAllowedAt]);

  const startPolling = (id: string, count = 0) => {
    if (count >= MAX_POLLS) {
      setPhase('error');
      setNotice('Processing is taking longer than expected. Check back in a few minutes.');
      return;
    }
    pollRef.current = setTimeout(async () => {
      // A hidden tab waits without asking, and without using up its tries.
      if (document.visibilityState === 'hidden') return startPolling(id, count);
      const result = await getAvatarStatus(id);
      if (!result.ok) {
        setPhase('error');
        setNotice('Could not check photo status. Please refresh.');
        return;
      }
      const { row } = result;
      if (row.status === 'approved') {
        setPhase('approved');
        setNotice('Your photo is live.');
        if (row.approved_url && onApproved) {
          onApproved(row.approved_url);
        }
        return;
      }
      if (row.status === 'rejected') {
        setPhase('rejected');
        setNotice(avatarRejectionReason(row.reason_code));
        return;
      }
      if (row.status === 'needs_review') {
        setPhase('needs_review');
        setNotice("Your photo is under review. We'll notify you when it's approved (usually within 24 hours).");
        return;
      }
      // Still pending — poll again.
      setPollCount(count + 1);
      startPolling(id, count + 1);
    }, POLL_MS);
  };

  const onFileChange = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setNotice('Please choose an image file (JPEG, PNG, or WebP).');
      return;
    }

    setPhase('encoding');
    setNotice(null);

    const blob = await encodeSquareWebP(file);
    if (!blob) {
      setPhase('error');
      setNotice('Could not process that image. Please try another.');
      return;
    }
    if (blob.size > (appLimit('profile_photo_kb') ?? Infinity) * 1024) {
      setPhase('error');
      setNotice('Photo is too large after compression. Please try a simpler image.');
      return;
    }

    // Show preview immediately (before upload).
    const preview = URL.createObjectURL(blob);
    setPreviewUrl(preview);

    setPhase('uploading');
    const uploadReq = await requestAvatarUpload(mode);
    if (!uploadReq.ok) {
      setPhase('error');
      setNotice(uploadReq.error);
      if (uploadReq.nextAllowedAt) setNextAllowedAt(uploadReq.nextAllowedAt);
      return;
    }

    const { avatar_id, storage_path, signed_url, token } = uploadReq.data;
    setAvatarId(avatar_id);

    const uploadResult = await uploadAvatarToSignedUrl(storage_path, token, blob, signed_url);
    if (!uploadResult.ok) {
      setPhase('error');
      setNotice(uploadResult.error);
      return;
    }

    const completeResult = await completeAvatarUpload(avatar_id);
    if (!completeResult.ok) {
      setPhase('error');
      setNotice(completeResult.error);
      return;
    }

    setPhase('waiting');
    setNotice('Processing your photo…');
    setPollCount(0);
    startPolling(avatar_id, 0);
  };

  if (!webSupabaseEnabled()) {
    return look === 'badge' ? <div className="space-y-1">{children}</div> : null;
  }

  const displayUrl = previewUrl ?? currentUrl;
  const busy = phase === 'encoding' || phase === 'uploading' || phase === 'waiting';

  return (
    <div className={className}>
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => void onFileChange(e.target.files?.[0])}
      />

      {look === 'badge' ? (
        <div className="flex items-start gap-3">
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} aria-label={displayUrl ? 'Change photo' : 'Add photo'} aria-busy={busy}
            className="relative size-[60px] shrink-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 disabled:opacity-70">
            {displayUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={displayUrl} alt="Profile photo" className="size-[60px] rounded-2xl object-cover" />
            ) : <span className="flex size-[60px] items-center justify-center rounded-2xl bg-navy-950 text-orange-400"><MenuIcon name="person" size={28} /></span>}
            <span aria-hidden className="absolute -bottom-1 -right-1 flex size-6 items-center justify-center rounded-full border-2 border-card bg-orange-500 text-navy-900"><MenuIcon name="camera" size={13} /></span>
          </button>
          <div className="min-w-0 flex-1 space-y-1">{children}</div>
        </div>
      ) : (
      <div className="flex flex-col items-center gap-3">
        {/* Avatar preview */}
        <button
          type="button"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
          className="group relative shrink-0 focus-visible:outline-none"
          aria-label="Change photo"
        >
          {displayUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={displayUrl}
              alt="Profile photo"
              className="size-24 rounded-3xl object-cover ring-2 ring-border group-hover:ring-orange-500/50"
            />
          ) : (
            <div className="flex size-24 items-center justify-center rounded-3xl bg-navy-950 text-2xl font-extrabold text-orange-400 ring-2 ring-border group-hover:ring-orange-500/50">
              +
            </div>
          )}
          <span className="absolute inset-0 flex items-end justify-center rounded-3xl bg-gradient-to-t from-navy-950/60 to-transparent pb-1.5 opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
            <span className="rounded-full bg-navy-950/80 px-2 py-0.5 text-[10px] font-bold text-surface">
              {busy ? '…' : 'Change'}
            </span>
          </span>
        </button>

        <Button
          type="button"
          variant="secondary"
          className="min-h-10 text-xs"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
        >
          {busy ? 'Processing…' : displayUrl ? 'Change photo' : 'Add photo'}
        </Button>
      </div>
      )}

      {notice ? (
        <p
          role="status"
          className={
            phase === 'approved'
              ? 'mt-2 text-xs font-semibold text-green-700 dark:text-green-400'
              : phase === 'rejected' || phase === 'error'
                ? 'mt-2 text-xs font-semibold text-danger'
                : 'mt-2 text-xs text-muted-foreground'
          }
        >
          {notice}
        </p>
      ) : null}

      {countdownLabel ? (
        <p role="status" className="mt-1 text-xs font-semibold text-foreground">
          Next upload available in {countdownLabel}.
        </p>
      ) : null}

      <p className="mt-1.5 text-[11px] text-muted-foreground">
        Square image{maxKb === null ? '' : ` · max ${maxKb} KB`} · JPEG, PNG or WebP. No text, logos or contact details.
      </p>
    </div>
  );
}
