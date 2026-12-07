'use client';

import { cn } from '@askalert/ui';

export type AvatarKind = 'user' | 'assistant' | 'team';

type AvatarSize = 'sm' | 'md' | 'lg';

const SIZE: Record<AvatarSize, string> = {
  sm: 'size-8 text-[10px]',
  md: 'size-10 text-xs',
  lg: 'size-11 text-xs',
};

const ROUNDED: Record<AvatarSize, string> = {
  sm: 'rounded-full',
  md: 'rounded-xl',
  lg: 'rounded-2xl',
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

/** AskAlert logo mark used in assistant and team avatars. */
function IconMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={cn('shrink-0', className)}
    >
      <circle cx="12" cy="12" r="10" fill="currentColor" fillOpacity={0.15} />
      <path
        d="M8.5 16 12 8l3.5 8M9.8 13.5h4.4"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="18" cy="7" r="2.5" fill="var(--color-orange-500, #f97316)" />
    </svg>
  );
}

export interface AvatarProps {
  /** Display name used for initials and colour hashing. */
  name: string;
  /** 'assistant' = AskAlert concierge mark; 'team' = AskAlert team mark; 'user' = initials. */
  kind?: AvatarKind;
  /** Approved CDN photo URL. Shown instead of initials when set. */
  photoUrl?: string | null;
  size?: AvatarSize;
  className?: string;
}

export function Avatar({ name, kind = 'user', photoUrl, size = 'md', className }: AvatarProps) {
  const sizeClass = SIZE[size];
  const roundedClass = ROUNDED[size];

  if (kind === 'assistant' || kind === 'team') {
    return (
      <div
        className={cn(
          'flex shrink-0 items-center justify-center bg-navy-950 text-surface',
          sizeClass,
          roundedClass,
          className,
        )}
        aria-label={kind === 'assistant' ? 'AskAlert Assistant' : 'AskAlert Team'}
      >
        <IconMark className="size-5 text-orange-400" />
      </div>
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
