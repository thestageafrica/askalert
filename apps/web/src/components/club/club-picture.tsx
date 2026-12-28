'use client';

import { useEffect, useState } from 'react';
import { cn } from '@askalert/ui';
import type { ClubImage } from '../../lib/app/club';
import { clubImageUrl } from '../../lib/app/club-media';

/** One club picture. Until it loads, or when there is none, a plain panel keeps its place so nothing jumps. */
export function ClubPicture({ image, alt, full = false, className }: { image: ClubImage | null | undefined; alt?: string; full?: boolean; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const path = full ? (image?.path ?? image?.thumb) : image?.thumb;
  useEffect(() => {
    let live = true;
    setUrl(null);
    void clubImageUrl(path).then((found) => live && setUrl(found));
    return () => {
      live = false;
    };
  }, [path]);
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={alt ?? image?.alt ?? ''} loading="lazy" draggable={false} className={cn('object-cover', className)} />;
  }
  return (
    <div className={cn('flex items-center justify-center bg-gradient-to-br from-navy-900 to-navy-700 text-orange-400', image && 'motion-safe:animate-pulse', className)}
      role={image ? 'img' : undefined} aria-label={image ? (alt ?? image.alt) || undefined : undefined} aria-hidden={image ? undefined : true}>
      <svg viewBox="0 0 24 24" className="size-8" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
        <path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5v-9Z" /><path d="m3 7.5 9 4.5 9-4.5M12 12v9" />
      </svg>
    </div>
  );
}
