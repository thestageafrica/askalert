'use client';

import Link from 'next/link';
import { useState, type ComponentProps } from 'react';

/**
 * The link for the public pages. Next loads and runs the code of every page whose link is on the screen, which keeps a phone busy
 * just when somebody wants to scroll. This one waits until a finger, the mouse or the keyboard reaches the link.
 */
export default function SiteLink({ onPointerEnter, onTouchStart, onFocus, ...rest }: Omit<ComponentProps<typeof Link>, 'prefetch'>) {
  const [near, setNear] = useState(false);
  return (
    <Link
      {...rest}
      prefetch={near ? null : false}
      onPointerEnter={(event) => { setNear(true); onPointerEnter?.(event); }}
      onTouchStart={(event) => { setNear(true); onTouchStart?.(event); }}
      onFocus={(event) => { setNear(true); onFocus?.(event); }}
    />
  );
}
