'use client';

import { useState } from 'react';
import { cn } from '@askalert/ui';

export type AvatarKind = 'user' | 'assistant' | 'team';

type AvatarSize = 'sm' | 'md' | 'lg' | 'xl';

const SIZE: Record<AvatarSize, string> = {
  sm: 'size-8 text-[10px]',
  md: 'size-10 text-xs',
  lg: 'size-11 text-xs',
  xl: 'size-20 text-xl',
};

const ROUNDED: Record<AvatarSize, string> = {
  sm: 'rounded-full',
  md: 'rounded-xl',
  lg: 'rounded-2xl',
  xl: 'rounded-3xl',
};

/** Deterministic brand-colour background for initials avatars. */
const BG_VARIANTS = [
  'bg-navy-950 text-orange-400',
  'bg-orange-500/90 text-navy-900',
  'bg-navy-800 text-orange-300',
];

function pickBg(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return BG_VARIANTS[Math.abs(hash) % BG_VARIANTS.length]!;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]!.charAt(0)}${parts[1]!.charAt(0)}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

/** Default icon path for the AskAlert Assistant avatar. Overridable by admin setting. */
export const DEFAULT_ASSISTANT_ICON = '/icons/icon-maskable-512.png';

export interface AvatarProps {
  /** Display name used for initials and colour hashing. */
  name: string;
  /** 'assistant' = AskAlert concierge mark; 'team' = AskAlert team mark; 'user' = initials. */
  kind?: AvatarKind;
  /** Approved CDN photo URL. Shown instead of initials for user kind, or overrides default icon for assistant/team. */
  photoUrl?: string | null;
  size?: AvatarSize;
  className?: string;
}

/** Assistant/team avatar: uses the AskAlert maskable icon (or admin override). */
function AssistantAvatar({
  kind,
  photoUrl,
  sizeClass,
  roundedClass,
  className,
}: {
  kind: 'assistant' | 'team';
  photoUrl?: string | null;
  sizeClass: string;
  roundedClass: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const src = photoUrl || DEFAULT_ASSISTANT_ICON;
  const label = kind === 'assistant' ? 'AskAlert Assistant' : 'AskAlert Team';

  if (failed) {
    return (
      <div
        className={cn(
          'flex shrink-0 items-center justify-center bg-navy-950 text-xs font-extrabold text-orange-400',
          sizeClass,
          roundedClass,
          className,
        )}
        aria-label={label}
      >
        AA
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={label}
      className={cn('shrink-0 bg-navy-950 object-cover', sizeClass, roundedClass, className)}
      onError={() => setFailed(true)}
    />
  );
}

export function Avatar({ name, kind = 'user', photoUrl, size = 'md', className }: AvatarProps) {
  const sizeClass = SIZE[size];
  const roundedClass = ROUNDED[size];

  if (kind === 'assistant' || kind === 'team') {
    return (
      <AssistantAvatar
        kind={kind}
        photoUrl={photoUrl}
        sizeClass={sizeClass}
        roundedClass={roundedClass}
        className={className}
      />
    );
  }

  if (photoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={photoUrl}
        alt={name}
        className={cn('shrink-0 object-cover', sizeClass, roundedClass, className)}
      />
    );
  }

  const bgClass = pickBg(name);
  const initials = getInitials(name);

  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center font-extrabold',
        sizeClass,
        roundedClass,
        bgClass,
        className,
      )}
      aria-label={name}
    >
      {initials}
    </div>
  );
}
